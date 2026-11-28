import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Layers,
  PanelRightClose,
  PanelRightOpen,
  PictureInPicture2,
  Search,
} from 'lucide-react';
import { audioEngine } from './audio/engine';
import { CenterStage } from './components/CenterStage';
import { MiniWidget } from './components/MiniWidget';
import { RadioDirectory } from './components/RadioDirectory';
import { WinampPlayer } from './components/WinampPlayer';
import type {
  AudioUiPrefs,
  CategoryDef,
  CnFilter,
  CountryItem,
  DirectoryMode,
  DirectoryMeta,
  ReclassifyStatus,
  HealthMap,
  HealthStatus,
  NowPlaying,
  PlaybackStatus,
  SortMode,
  Station,
  ThemeId,
} from './types';
import { pipController } from './utils/pipManager';
import { autoEqPreset, classifyStationKind, DEFAULT_EQ, EQ_PRESETS, normalizeLegacyFavorites, sortStationsList, uk } from './utils/station';

const STORAGE_FAVS = 'winamp_radio_favs_v3';
const STORAGE_HEALTH = 'winamp_radio_health_v3';
const STORAGE_PREFS = 'winamp_radio_prefs_v3';
const STORAGE_EQ_MIGRATED = 'winamp_radio_eq_v22_migrated';

const DEFAULT_PREFS: AudioUiPrefs = {
  volume: 80,
  balance: 0,
  muted: false,
  eq: DEFAULT_EQ,
  theme: 'classic',
  visMode: 'spectrum',
  visFall: 90,
  syncEnabled: true,
  eqOpen: true,
  plOpen: true,
  compactMode: false,
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const isMacDesktop = Boolean(
    typeof window !== 'undefined' &&
      window.desktopEnv?.isElectron &&
      window.desktopEnv?.platform === 'darwin'
  );

  const [prefs, setPrefs] = useState<AudioUiPrefs>(() => {
    const saved = loadJson<Partial<AudioUiPrefs>>(STORAGE_PREFS, {});
    const safeVis =
      saved.visMode === 'spectrum' || saved.visMode === 'osc' || saved.visMode === 'off'
        ? saved.visMode
        : 'spectrum';
    const eq = {
      ...DEFAULT_EQ,
      ...(saved.eq || {}),
      bands: { ...DEFAULT_EQ.bands, ...(saved.eq?.bands || {}) },
    };
    try {
      if (localStorage.getItem(STORAGE_EQ_MIGRATED) !== '1') {
        eq.on = true;
        eq.auto = true;
        localStorage.setItem(STORAGE_EQ_MIGRATED, '1');
      }
    } catch {
      // ignore
    }
    return {
      ...DEFAULT_PREFS,
      ...saved,
      visMode: safeVis,
      visFall: Math.min(200, Math.max(40, Number(saved.visFall) || 90)),
      eq,
    };
  });

  const [favorites, setFavorites] = useState<Station[]>(() =>
    normalizeLegacyFavorites(loadJson<unknown>(STORAGE_FAVS, []))
  );
  const [health, setHealth] = useState<HealthMap>(() => loadJson<HealthMap>(STORAGE_HEALTH, {}));

  const [status, setStatus] = useState<PlaybackStatus>(audioEngine.getStatus());
  const [currentStation, setCurrentStation] = useState<Station | null>(null);
  const [previousStation, setPreviousStation] = useState<Station | null>(null);
  const [tempStation, setTempStation] = useState<Station | null>(null);
  const [selectedPlaylistKey, setSelectedPlaylistKey] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);

  const [alignedRaw, setAlignedRaw] = useState('');
  const [alignedArtist, setAlignedArtist] = useState('');
  const [alignedTitle, setAlignedTitle] = useState('');
  const [trackChangedAtMs, setTrackChangedAtMs] = useState(0);
  const [serverNote, setServerNote] = useState('');
  const [measuredLagMs, setMeasuredLagMs] = useState(0);

  const seenRawRef = useRef('');
  const pendingTitleRef = useRef<{
    raw: string;
    artist: string;
    title: string;
    commitAt: number;
  } | null>(null);

  const [dirMode, setDirMode] = useState<DirectoryMode>(() =>
    normalizeLegacyFavorites(loadJson<unknown>(STORAGE_FAVS, [])).length > 0 ? 'fav' : 'tags'
  );
  const [dirLoading, setDirLoading] = useState(false);
  const [dirError, setDirError] = useState('');
  const [dirMeta, setDirMeta] = useState<DirectoryMeta | null>(null);
  const [reclassStatus, setReclassStatus] = useState<ReclassifyStatus | null>(null);
  const wasReclassRunning = useRef(false);
  const lastDirJsonRef = useRef('');
  const [stations, setStations] = useState<Station[]>([]);
  const [categories, setCategories] = useState<CategoryDef[]>([]);
  const [countries, setCountries] = useState<CountryItem[]>([]);
  const [activeCategory, setActiveCategory] = useState<CategoryDef | null>(null);
  const [activeCountry, setActiveCountry] = useState('');
  const [cnFilter, setCnFilter] = useState<CnFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('hot');
  const [selectedDirKey, setSelectedDirKey] = useState('');

  const musicPoolRef = useRef<Station[] | null>(null);
  const spokenPoolRef = useRef<Record<string, Station[]>>({});
  const recentRandomKeysRef = useRef<string[]>([]);
  const randomBusyRef = useRef(false);

  const [miniOpen, setMiniOpen] = useState(false);
  const [pipActive, setPipActive] = useState(false);
  const [toastMsg, setToastMsg] = useState('');

  const favKeys = useMemo(() => new Set(favorites.map((f) => uk(f))), [favorites]);

  useEffect(() => {
    if (!currentStation || !prefs.eq.auto) return;
    const p = EQ_PRESETS[autoEqPreset(currentStation)];
    if (!p) return;
    setPrefs((prev) => ({
      ...prev,
      eq: { ...prev.eq, preamp: p.preamp, bands: { ...p.bands } },
    }));
  }, [currentStation, prefs.eq.auto]);

  useEffect(() => {
    audioEngine.setVolume(prefs.volume);
    audioEngine.setMuted(prefs.muted);
    audioEngine.setBalance(prefs.balance);
    audioEngine.setEq(prefs.eq);
    audioEngine.setVisFall(prefs.visFall);
  }, [prefs.volume, prefs.muted, prefs.balance, prefs.eq, prefs.visFall]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_PREFS, JSON.stringify(prefs));
      } catch {
        // ignore
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [prefs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_FAVS, JSON.stringify(favorites));
    } catch {
      // ignore
    }
  }, [favorites]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_HEALTH, JSON.stringify(health));
      } catch {
        // ignore
      }
    }, 1000);
    return () => window.clearTimeout(t);
  }, [health]);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMsg(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMsg((cur) => (cur === msg ? '' : cur));
    }, 3200);
  }, []);

  // Subscribe to AudioEngine playback status & elapsed counter (pauses UI ticks when hidden)
  useEffect(() => {
    const unsub = audioEngine.subscribe(() => {
      setStatus(audioEngine.getStatus());
    });
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const st = audioEngine.getStatus();
      if (st === 'PLAYING') {
        const nextSec = Math.floor(audioEngine.getElapsedSeconds());
        setElapsedSec((prev) => (prev === nextSec ? prev : nextSec));
        const nextLag = audioEngine.getBufferedLagMs();
        setMeasuredLagMs((prev) => (Math.abs(prev - nextLag) < 150 ? prev : nextLag));
      } else if (st === 'STOPPED') {
        setElapsedSec((prev) => (prev === 0 ? prev : 0));
      }
    }, 500);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, []);

  const markStationHealth = useCallback((url: string, res: 'good' | 'ok' | 'fail', hardDead = false) => {
    const k = uk(url);
    if (!k) return;
    setHealth((prev) => {
      const existing = prev[k];
      if (res === 'fail') {
        if (existing?.s === 'good') return prev;
        const nextF = hardDead ? 2 : (existing?.f || 0) + 1;
        const nextS: HealthStatus = nextF >= 2 ? 'fail' : existing?.s || 'ok';
        if (existing && existing.s === nextS && existing.f === nextF) return prev;
        return { ...prev, [k]: { s: nextS, f: nextF } };
      }
      if (existing?.s === 'good') return prev;
      if (existing && existing.s === res && existing.f === 0) return prev;
      return { ...prev, [k]: { s: res, f: 0 } };
    });
  }, []);

  const probedOnceRef = useRef(false);
  const initialFavsRef = useRef(favorites);
  initialFavsRef.current = favorites;
  useEffect(() => {
    if (probedOnceRef.current) return;

    const timer = window.setTimeout(async () => {
      if (probedOnceRef.current) return;
      probedOnceRef.current = true;
      const list = initialFavsRef.current;
      if (!list.length) return;
      const BATCH = 8;
      for (let i = 0; i < list.length; i += BATCH) {
        const chunk = list.slice(i, i + BATCH);
        await Promise.all(
          chunk.map(async (f) => {
            try {
              const res = await fetch(`/api/probe-alive?u=${encodeURIComponent(f.url)}&timeout=5000`);
              const j = await res.json();
              if (j?.r?.ok) markStationHealth(f.url, 'ok');
              else markStationHealth(f.url, 'fail', false);
            } catch {
              // ignore transient client errors
            }
          })
        );
      }
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [markStationHealth]);

  const currentStationRef = useRef(currentStation);
  currentStationRef.current = currentStation;
  const syncEnabledRef = useRef(prefs.syncEnabled);
  syncEnabledRef.current = prefs.syncEnabled;

  useEffect(() => {
    const es = new EventSource('/api/events');
    es.onmessage = (ev) => {
      try {
        const now = JSON.parse(ev.data) as NowPlaying;
        const cur = currentStationRef.current;
        if (!cur || !now.url || uk(now.url) !== uk(cur.url)) {
          return;
        }

        if (now.reconnecting || (!now.ok && now.err)) {
          setServerNote(now.err || '正在重连电台流…');
          if (!now.reconnecting && now.err) {
            markStationHealth(now.url, 'fail');
            if (/(HLS|HTTP 404|HTTP 410)/i.test(now.err)) {
              audioEngine.markFatalError();
            }
          }
        } else {
          setServerNote('');
        }

        const raw = (now.raw || '').trim();
        if (now.ok && raw) {
          markStationHealth(now.url, 'good');
          if (raw !== seenRawRef.current) {
            seenRawRef.current = raw;
            const artist = (now.artist || '').trim();
            const title = (now.title || '').trim() || raw;
            const lag = syncEnabledRef.current ? audioEngine.getBufferedLagMs() : 0;
            setMeasuredLagMs(lag);
            pendingTitleRef.current = {
              raw,
              artist,
              title,
              commitAt: Date.now() + lag,
            };
          }
        } else if (now.ok) {
          markStationHealth(now.url, 'ok');
        }
      } catch {
        // ignore parse errors
      }
    };

    const flushTimer = window.setInterval(() => {
      const p = pendingTitleRef.current;
      if (!p) return;
      if (Date.now() >= p.commitAt) {
        pendingTitleRef.current = null;
        setAlignedRaw(p.raw);
        setAlignedArtist(p.artist);
        setAlignedTitle(p.title);
        setTrackChangedAtMs(Date.now());
      }
    }, 150);

    return () => {
      es.close();
      window.clearInterval(flushTimer);
    };
  }, [markStationHealth]);

  const dirReqIdRef = useRef(0);
  const dirAbortRef = useRef<AbortController | null>(null);
  const loadDirectory = useCallback(
    async (m: DirectoryMode, opts?: { cat?: CategoryDef | null; cc?: string; q?: string }) => {
      dirAbortRef.current?.abort();
      const reqId = ++dirReqIdRef.current;

      if (m === 'fav') {
        setDirError('');
        setDirLoading(false);
        return;
      }
      const ac = new AbortController();
      dirAbortRef.current = ac;
      setDirLoading(true);
      setDirError('');

      const qs = new URLSearchParams();
      if (m === 'cn') {
        qs.set('mode', 'cn');
      } else if (m === 'featured') {
        qs.set('mode', 'featured');
      } else if (m === 'tags') {
        if (opts?.cat) {
          qs.set('mode', 'category');
          qs.set('cat', opts.cat.id);
        } else {
          qs.set('mode', 'categories');
        }
      } else if (m === 'countries') {
        if (opts?.cc) {
          qs.set('mode', 'search');
          qs.set('cc', opts.cc);
        } else {
          qs.set('mode', 'countries');
        }
      } else if (m === 'search') {
        qs.set('mode', 'search');
        qs.set('q', opts?.q ?? searchQuery.trim());
      }

      try {
        const res = await fetch(`/api/stations?${qs.toString()}`, { signal: ac.signal });
        const data = await res.json();
        if (reqId !== dirReqIdRef.current) return;
        if (!data.ok && data.error) {
          setDirError(String(data.error).slice(0, 60));
        }
        if (m === 'tags' && !opts?.cat) {
          setCategories(data.items || []);
        } else if (m === 'countries' && !opts?.cc) {
          setCountries(data.items || []);
        } else {
          setStations(data.items || []);
        }
      } catch (err) {
        if (reqId !== dirReqIdRef.current) return;
        if ((err as { name?: string })?.name === 'AbortError') return;
        setDirError('网络请求异常');
      } finally {
        if (reqId === dirReqIdRef.current) {
          setDirLoading(false);
        }
      }
    },
    [searchQuery]
  );

  useEffect(() => {
    loadDirectory(dirMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 拉取本地目录状态：启动拉一次，仅在正在梳理期间轮询，避免空闲时每3秒触发全树重渲染
  const fetchDirectoryStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/directory');
      const d = (await r.json()) as {
        meta?: DirectoryMeta | null;
        reclassify?: ReclassifyStatus | null;
      };
      const sig = JSON.stringify({ meta: d.meta ?? null, reclassify: d.reclassify ?? null });
      if (sig === lastDirJsonRef.current) return;
      lastDirJsonRef.current = sig;
      setDirMeta(d.meta ?? null);
      setReclassStatus(d.reclassify ?? null);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    void fetchDirectoryStatus();
  }, [fetchDirectoryStatus]);

  useEffect(() => {
    if (!reclassStatus?.running) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void fetchDirectoryStatus();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [reclassStatus?.running, fetchDirectoryStatus]);

  const handleReclassify = useCallback(async (reset = false) => {
    try {
      const r = await fetch('/api/reclassify/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset }),
      });
      const d = (await r.json()) as { reclassify?: ReclassifyStatus };
      if (d.reclassify) {
        lastDirJsonRef.current = '';
        setReclassStatus(d.reclassify);
      }
    } catch {
      setDirError('无法启动目录梳理');
    }
  }, []);

  useEffect(() => {
    const running = Boolean(reclassStatus?.running);
    if (wasReclassRunning.current && !running && reclassStatus?.phase === 'done') {
      fetch('/api/stations?mode=categories')
        .then((r) => r.json())
        .then((data) => {
          if (Array.isArray(data?.items)) setCategories(data.items);
        })
        .catch(() => {});
      showToast('全量电台目录已更新');
    }
    wasReclassRunning.current = running;
  }, [reclassStatus, showToast]);

  const playStation = useCallback(
    (s: Station) => {
      const k = uk(s);
      if (!k) return;

      if (currentStationRef.current && uk(currentStationRef.current) !== k) {
        setPreviousStation(currentStationRef.current);
      }

      seenRawRef.current = '';
      pendingTitleRef.current = null;
      setAlignedRaw('');
      setAlignedArtist('');
      setAlignedTitle('');
      setTrackChangedAtMs(Date.now());
      setServerNote('');

      setCurrentStation(s);
      setSelectedDirKey(k);
      setSelectedPlaylistKey(k);

      if (favKeys.has(k)) {
        setTempStation(null);
      } else {
        setTempStation(s);
      }
      audioEngine.playStation(s);
    },
    [favKeys]
  );

  const handleSwitchAbStation = useCallback(() => {
    if (!previousStation) return;
    playStation(previousStation);
  }, [previousStation, playStation]);

  const handleReconnectCurrent = useCallback(() => {
    if (!currentStation) return;
    audioEngine.playStation(currentStation);
    showToast(`正在重连「${currentStation.name}」`);
  }, [currentStation, showToast]);

  const handleTogglePlayPause = useCallback(() => {
    const st = audioEngine.getStatus();
    if (st === 'PLAYING' || st === 'CONNECTING') {
      audioEngine.pause();
    } else if (currentStation) {
      audioEngine.resume();
    } else if (favorites.length > 0) {
      playStation(favorites[0]);
    } else if (stations.length > 0) {
      playStation(stations[0]);
    }
  }, [currentStation, favorites, stations, playStation]);

  const handleStop = useCallback(() => {
    audioEngine.stop();
    pendingTitleRef.current = null;
    seenRawRef.current = '';
    setAlignedRaw('');
    setAlignedArtist('');
    setAlignedTitle('');
    setServerNote('');
  }, []);

  const stepPlaylist = useCallback(
    (dir: -1 | 1) => {
      const pool = [...favorites, ...(tempStation ? [tempStation] : [])];
      if (!pool.length) return;
      const curKey = uk(currentStation);
      const idx = pool.findIndex((s) => uk(s) === curKey);
      const nextIdx = idx < 0 ? 0 : (idx + dir + pool.length) % pool.length;
      playStation(pool[nextIdx]);
    },
    [favorites, tempStation, currentStation, playStation]
  );

  const stepDirectory = useCallback(
    (dir: -1 | 1) => {
      let base = dirMode === 'fav' ? favorites : stations;
      if (dirMode === 'cn' && cnFilter !== 'all') {
        const filtered = base.filter((s) => classifyStationKind(s) === cnFilter);
        if (filtered.length > 0) base = filtered;
      }
      const pool = sortStationsList(base, sortMode, health);
      if (!pool.length) {
        stepPlaylist(dir);
        return;
      }
      const curKey = uk(currentStation);
      const idx = pool.findIndex((s) => uk(s) === curKey);
      const nextIdx = idx < 0 ? 0 : (idx + dir + pool.length) % pool.length;
      playStation(pool[nextIdx]);
    },
    [dirMode, cnFilter, favorites, stations, sortMode, health, currentStation, playStation, stepPlaylist]
  );

  const handleRandomNext = useCallback(async () => {
    if (randomBusyRef.current) return;
    randomBusyRef.current = true;
    audioEngine.unlockContext();
    try {
      const targetKind = currentStation
        ? classifyStationKind(currentStation)
        : activeCategory
          ? activeCategory.kind
          : dirMode === 'cn' && cnFilter !== 'all'
            ? cnFilter
            : 'music';

      const curKey = uk(currentStation);
      const recentSet = new Set(recentRandomKeysRef.current);
      if (curKey) recentSet.add(curKey);

      const map = new Map<string, Station>();
      const addList = (list: Station[]) => {
        for (const s of list) {
          const k = uk(s);
          if (!k || k === curKey) continue;
          if (health[k]?.s === 'fail') continue;
          if (classifyStationKind(s) !== targetKind) continue;
          if (!map.has(k)) map.set(k, s);
        }
      };

      addList(dirMode === 'fav' ? favorites : stations);

      const countFresh = () => {
        let n = 0;
        for (const k of map.keys()) {
          if (!recentSet.has(k)) n += 1;
        }
        return n;
      };

      if (countFresh() < 3) {
        addList(favorites);
      }

      if (targetKind === 'music' && countFresh() < 3) {
        if (!musicPoolRef.current) {
          showToast('正在搜台调频（仅匹配音乐台）…');
          const res = await fetch('/api/stations?mode=music-pool');
          const data = await res.json();
          if (Array.isArray(data.items) && data.items.length > 0) {
            musicPoolRef.current = data.items;
          }
        }
        if (musicPoolRef.current) {
          addList(musicPoolRef.current);
        }
      } else if (targetKind === 'spoken' && countFresh() < 2) {
        const catId = activeCategory?.id === 'story' ? 'story' : 'news';
        if (!spokenPoolRef.current[catId]) {
          showToast('正在搜台调频（有声资讯/评书）…');
          const res = await fetch(`/api/stations?mode=category&cat=${catId}`);
          const data = await res.json();
          if (Array.isArray(data.items) && data.items.length > 0) {
            spokenPoolRef.current[catId] = data.items;
          }
        }
        if (spokenPoolRef.current[catId]) {
          addList(spokenPoolRef.current[catId]);
        }
      }

      const allCandidates = Array.from(map.values());
      if (!allCandidates.length) {
        showToast(targetKind === 'music' ? '暂无其他可用音乐电台' : '暂无其他可用有声电台');
        return;
      }

      const freshCandidates = allCandidates.filter((s) => !recentSet.has(uk(s)));
      const pickPool = freshCandidates.length > 0 ? freshCandidates : allCandidates;

      const weighted: Station[] = [];
      for (const s of pickPool) {
        weighted.push(s);
        if (health[uk(s)]?.s === 'good') weighted.push(s);
      }
      const chosen = weighted[Math.floor(Math.random() * weighted.length)] || pickPool[0];
      const chosenKey = uk(chosen);
      recentRandomKeysRef.current = [
        ...recentRandomKeysRef.current.filter((k) => k !== chosenKey),
        chosenKey,
      ].slice(-12);

      playStation(chosen);
      showToast(
        `${targetKind === 'music' ? '随机音乐台' : '随机有声台'} · 「${chosen.name}」`
      );
    } catch {
      showToast('随机搜台网络异常，请稍后重试');
    } finally {
      randomBusyRef.current = false;
    }
  }, [
    currentStation,
    activeCategory,
    dirMode,
    cnFilter,
    favorites,
    stations,
    health,
    playStation,
    showToast,
  ]);

  const toggleFavorite = useCallback(
    (s: Station) => {
      const k = uk(s);
      if (!k) return;
      if (favKeys.has(k)) {
        setFavorites((prev) => prev.filter((item) => uk(item) !== k));
      } else {
        setFavorites((prev) => [...prev, { ...s }]);
        if (tempStation && uk(tempStation) === k) {
          setTempStation(null);
        }
      }
    },
    [favKeys, tempStation]
  );

  const removePlaylistTrack = useCallback(
    (k: string) => {
      if (tempStation && uk(tempStation) === k) {
        setTempStation(null);
        showToast(`已移除临时电台「${tempStation.name}」`);
      } else {
        const target = favorites.find((item) => uk(item) === k);
        setFavorites((prev) => prev.filter((item) => uk(item) !== k));
        if (target) showToast(`已从收藏移除「${target.name}」`);
      }
      if (selectedPlaylistKey === k) setSelectedPlaylistKey('');
    },
    [tempStation, favorites, selectedPlaylistKey, showToast]
  );

  const movePlaylistTrack = useCallback((k: string, dir: -1 | 1) => {
    setFavorites((prev) => {
      const idx = prev.findIndex((s) => uk(s) === k);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  }, []);

  const handleImportFavorites = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const imported = normalizeLegacyFavorites(parsed);
        if (!imported.length) {
          showToast('未识别到有效电台条目');
          return;
        }
        const existing = new Set(favorites.map((s) => uk(s)));
        const fresh = imported.filter((item) => !existing.has(uk(item)));
        if (fresh.length === 0) {
          showToast('所选电台均已在收藏中');
          return;
        }
        setFavorites((prev) => {
          const seen = new Set(prev.map((s) => uk(s)));
          const merged = [...prev];
          for (const item of fresh) {
            if (!seen.has(uk(item))) {
              merged.push(item);
              seen.add(uk(item));
            }
          }
          return merged;
        });
        showToast(`成功导入 ${fresh.length} 条新电台收藏`);
      } catch {
        showToast('JSON 文件格式无法解析');
      }
    },
    [favorites, showToast]
  );

  const handleExportFavorites = useCallback(() => {
    const blob = new Blob([JSON.stringify(favorites, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `winamp-radio-favorites-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('收藏列表已导出为 JSON');
  }, [favorites, showToast]);

  const submitSearch = useCallback(() => {
    if (prefs.compactMode) {
      setPrefs((p) => ({ ...p, compactMode: false }));
    }
    setDirMode('search');
    loadDirectory('search', { q: searchQuery.trim() });
  }, [prefs.compactMode, searchQuery, loadDirectory]);

  const displayTitle = alignedTitle || alignedRaw || currentStation?.name || '准备就绪';
  const displaySub = alignedArtist || currentStation?.country || '';

  const pipSnapshotRef = useRef({
    status,
    title: displayTitle,
    sub: [displaySub, currentStation?.name].filter(Boolean).join(' · '),
    theme: prefs.theme,
    visMode: prefs.visMode,
  });
  pipSnapshotRef.current = {
    status,
    title: status === 'PLAYING' && alignedRaw ? displayTitle : currentStation?.name || '未在播放',
    sub:
      status === 'PLAYING'
        ? [alignedArtist, currentStation?.name].filter(Boolean).join(' · ') || '正在播放'
        : serverNote || '待机中',
    theme: prefs.theme,
    visMode: prefs.visMode,
  };

  const pipActionsRef = useRef({
    onPrev: () => stepPlaylist(-1),
    onNext: () => stepPlaylist(1),
    onTogglePlayPause: handleTogglePlayPause,
  });
  pipActionsRef.current = {
    onPrev: () => stepPlaylist(-1),
    onNext: () => stepPlaylist(1),
    onTogglePlayPause: handleTogglePlayPause,
  };

  const handleOpenPip = useCallback(async () => {
    const res = await pipController.open({
      getSnapshot: () => pipSnapshotRef.current,
      onPrev: () => pipActionsRef.current.onPrev(),
      onNext: () => pipActionsRef.current.onNext(),
      onTogglePlayPause: () => pipActionsRef.current.onTogglePlayPause(),
      onClosed: () => setPipActive(false),
    });
    if (res.ok) {
      setPipActive(pipController.isActive());
    } else if (res.error) {
      showToast(res.error);
    }
  }, [showToast]);

  const currentIsFav = currentStation ? favKeys.has(uk(currentStation)) : false;

  return (
    <div
      data-theme={prefs.theme === 'classic' ? undefined : prefs.theme}
      className="min-h-screen xl:h-screen w-full flex flex-col bg-[var(--wa-bg-canvas)] text-[var(--wa-text-primary)] overflow-x-hidden overflow-y-auto xl:overflow-hidden"
    >
      {/* Top Bar (natively draggable with macOS traffic-light clearance in Electron) */}
      <header
        className={`wa-titlebar-grad h-11 pr-3.5 flex items-center justify-between gap-4 border-b border-[var(--wa-bevel-dark)] shrink-0 ${
          isMacDesktop ? 'pl-[78px] wa-drag-region' : 'pl-3.5'
        }`}
      >
        <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
          <img
            src="/favicon.png"
            alt="宇宙电台旗舰店"
            className="w-5 h-5 rounded-[4px] shrink-0 object-cover"
          />
          <span className="text-[13px] font-semibold tracking-wide text-[var(--wa-text-primary)]">
            宇宙电台旗舰店
          </span>
          <span className="font-mono-tabular text-[10px] px-1 py-0.2 bg-black/35 border border-white/10 text-[var(--wa-accent)]">
            v2.5
          </span>
        </div>

        <div className="hidden xl:flex items-center gap-2 flex-1 max-w-[440px] wa-no-drag">
          <div className="flex-1 flex items-center wa-bevel-in bg-[var(--wa-bg-recess)] px-2.5 h-7">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitSearch();
              }}
              placeholder="搜全球电台名（支持中文 / English，回车检索）"
              className="w-full bg-transparent text-[12px] text-[var(--wa-lcd-text)] placeholder-[#5a5a66] outline-none"
            />
            <button
              type="button"
              onClick={submitSearch}
              title="搜索电台"
              className="text-[var(--wa-text-secondary)] hover:text-[var(--wa-accent)] pl-2 shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>
          {toastMsg && (
            <span className="text-[11px] text-[var(--wa-accent)] font-medium whitespace-nowrap">
              {toastMsg}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 wa-no-drag">
          {toastMsg && (
            <span className="xl:hidden text-[11px] text-[var(--wa-accent)] font-medium mr-1 truncate max-w-[140px]">
              {toastMsg}
            </span>
          )}
          <select
            value={prefs.theme}
            onChange={(e) => setPrefs((p) => ({ ...p, theme: e.target.value as ThemeId }))}
            aria-label="选择经典皮肤配色"
            className="wa-btn-surface h-7 px-2 text-[11px] text-[var(--wa-text-primary)] bg-[var(--wa-bg-panel)] outline-none cursor-pointer"
          >
            <option value="classic" className="bg-[#1b1b1f]">经典绿</option>
            <option value="amber" className="bg-[#1b1b1f]">琥珀金</option>
            <option value="cobalt" className="bg-[#1b1b1f]">深海蓝</option>
          </select>

          <button
            type="button"
            onClick={() => setMiniOpen((v) => !v)}
            title="应用内迷你曲目挂件"
            className={`wa-btn-surface h-7 px-2 flex items-center gap-1 text-[11px] whitespace-nowrap ${
              miniOpen ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-primary)]'
            }`}
          >
            <Layers className="w-3 h-3" />
            <span className="hidden sm:inline">迷你挂件</span>
          </button>

          <button
            type="button"
            onClick={handleOpenPip}
            title="置顶画中画浮窗"
            className={`wa-btn-surface h-7 px-2 flex items-center gap-1 text-[11px] whitespace-nowrap ${
              pipActive ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-primary)]'
            }`}
          >
            <PictureInPicture2 className="w-3 h-3" />
            <span className="hidden sm:inline">画中画浮窗</span>
          </button>

          <button
            type="button"
            onClick={() => setPrefs((p) => ({ ...p, compactMode: !p.compactMode }))}
            title={prefs.compactMode ? '展开右侧歌词舞台与电台目录' : '收起右半区（纯 Winamp 模式）'}
            className={`wa-btn-surface h-7 px-2 flex items-center gap-1 text-[11px] whitespace-nowrap ${
              !prefs.compactMode ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-primary)]'
            }`}
          >
            {prefs.compactMode ? (
              <PanelRightOpen className="w-3.5 h-3.5" />
            ) : (
              <PanelRightClose className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">{prefs.compactMode ? '展开舞台' : '纯 Winamp'}</span>
          </button>
        </div>
      </header>

      <main
        className={`xl:flex-1 xl:min-h-0 flex flex-col xl:flex-row gap-2.5 p-2.5 ${
          prefs.compactMode ? 'justify-center' : ''
        }`}
      >
        <div className="wa-dot-grid p-1.5 wa-bevel-in bg-[var(--wa-bg-recess)] flex justify-center xl:overflow-y-auto wa-scroll shrink-0">
          <WinampPlayer
            status={status}
            currentStation={currentStation}
            displayTitle={displayTitle}
            displaySub={displaySub}
            statusNote={serverNote}
            elapsedSec={elapsedSec}
            volume={prefs.volume}
            balance={prefs.balance}
            muted={prefs.muted}
            eq={prefs.eq}
            theme={prefs.theme}
            visMode={prefs.visMode}
            visFall={prefs.visFall}
            onVisFallChange={(v) => setPrefs((p) => ({ ...p, visFall: v }))}
            eqOpen={prefs.eqOpen}
            plOpen={prefs.plOpen}
            playlist={favorites}
            tempStation={tempStation}
            selectedUrlKey={selectedPlaylistKey}
            onSelectTrack={(k) => setSelectedPlaylistKey(k)}
            onPlayTrack={playStation}
            onRemoveTrack={removePlaylistTrack}
            onMoveTrack={movePlaylistTrack}
            onPrev={() => stepPlaylist(-1)}
            onNext={() => stepPlaylist(1)}
            onTogglePlayPause={handleTogglePlayPause}
            onStop={handleStop}
            onVolumeChange={(v) => setPrefs((p) => ({ ...p, volume: v, muted: false }))}
            onBalanceChange={(b) => setPrefs((p) => ({ ...p, balance: b }))}
            onToggleMute={() => setPrefs((p) => ({ ...p, muted: !p.muted }))}
            onEqChange={(eq) =>
              setPrefs((p) => {
                const isTune = eq.auto === p.eq.auto && eq.on === p.eq.on;
                return { ...p, eq: isTune ? { ...eq, auto: false } : eq };
              })
            }
            onCycleVisMode={() =>
              setPrefs((p) => ({
                ...p,
                visMode:
                  p.visMode === 'spectrum' ? 'osc' : p.visMode === 'osc' ? 'off' : 'spectrum',
              }))
            }
            onToggleEqOpen={() => setPrefs((p) => ({ ...p, eqOpen: !p.eqOpen }))}
            onTogglePlOpen={() => setPrefs((p) => ({ ...p, plOpen: !p.plOpen }))}
          />
        </div>

        {!prefs.compactMode && (
          <div className="w-full xl:flex-1 xl:min-w-0 xl:min-h-0 flex flex-col lg:flex-row gap-2.5">
            <CenterStage
              currentStation={currentStation}
              previousStation={previousStation}
              status={status}
              alignedArtist={alignedArtist}
              alignedTitle={alignedTitle}
              alignedRaw={alignedRaw}
              trackChangedAtMs={trackChangedAtMs}
              elapsedSec={elapsedSec}
              isFavorite={currentIsFav}
              syncEnabled={prefs.syncEnabled}
              measuredLagMs={measuredLagMs}
              miniOpen={miniOpen}
              pipActive={pipActive}
              onTogglePlayPause={handleTogglePlayPause}
              onPrev={() => stepDirectory(-1)}
              onNext={() => stepDirectory(1)}
              onRandomNext={handleRandomNext}
              onToggleFavorite={toggleFavorite}
              onSwitchAbStation={handleSwitchAbStation}
              onReconnect={handleReconnectCurrent}
              onToggleSync={() => setPrefs((p) => ({ ...p, syncEnabled: !p.syncEnabled }))}
              onToggleMini={() => setMiniOpen((v) => !v)}
              onOpenPip={handleOpenPip}
            />

            <RadioDirectory
              currentStation={currentStation}
              status={status}
              mode={dirMode}
              loading={dirLoading}
              error={dirError}
              stations={stations}
              favorites={favorites}
              categories={categories}
              countries={countries}
              activeCategory={activeCategory}
              activeCountry={activeCountry}
              cnFilter={cnFilter}
              searchQuery={searchQuery}
              sortMode={sortMode}
              selectedStationKey={selectedDirKey}
              playingStationKey={uk(currentStation)}
              health={health}
              favKeys={favKeys}
              dirMeta={dirMeta}
              reclassStatus={reclassStatus}
              onReclassify={handleReclassify}
              onModeChange={(m) => {
                setDirMode(m);
                setActiveCategory(null);
                setActiveCountry('');
                loadDirectory(m);
              }}
              onCnFilterChange={setCnFilter}
              onSearchQueryChange={setSearchQuery}
              onSubmitSearch={submitSearch}
              onSelectCategory={(cat) => {
                setActiveCategory(cat);
                loadDirectory('tags', { cat });
              }}
              onSelectCountry={(cc) => {
                setActiveCountry(cc);
                loadDirectory('countries', { cc });
              }}
              onCycleSort={() =>
                setSortMode((prev) =>
                  prev === 'hot' ? 'name' : prev === 'name' ? 'bitrate' : 'hot'
                )
              }
              onStepStation={stepDirectory}
              onRandomNext={handleRandomNext}
              onSelectStation={(k) => setSelectedDirKey(k)}
              onPlayStation={playStation}
              onToggleFavorite={toggleFavorite}
              onImportFavorites={handleImportFavorites}
              onExportFavorites={handleExportFavorites}
            />
          </div>
        )}
      </main>

      <MiniWidget
        visible={miniOpen}
        pipActive={pipActive}
        status={status}
        currentStation={currentStation}
        displayTitle={displayTitle}
        displaySub={displaySub}
        theme={prefs.theme}
        visMode={prefs.visMode}
        onPrev={() => stepPlaylist(-1)}
        onNext={() => stepPlaylist(1)}
        onTogglePlayPause={handleTogglePlayPause}
        onCloseMini={() => setMiniOpen(false)}
        onOpenPip={handleOpenPip}
      />
    </div>
  );
}
