import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Clock,
  Disc3,
  FileText,
  Layers,
  Minus,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type {
  CoverData,
  ExtrasData,
  LyricsData,
  PlaybackStatus,
  StageViewMode,
  Station,
} from '../types';
import { formatTime, parseLrc, qualityLabel } from '../utils/station';

interface CenterStageProps {
  currentStation: Station | null;
  previousStation: Station | null;
  status: PlaybackStatus;
  alignedArtist: string;
  alignedTitle: string;
  alignedRaw: string;
  trackChangedAtMs: number;
  elapsedSec: number;
  isFavorite: boolean;
  syncEnabled: boolean;
  measuredLagMs: number;
  miniOpen: boolean;
  pipActive: boolean;
  onTogglePlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onRandomNext: () => void;
  onToggleFavorite: (s: Station) => void;
  onSwitchAbStation: () => void;
  onReconnect: () => void;
  onToggleSync: () => void;
  onToggleMini: () => void;
  onOpenPip: () => void;
}

export const CenterStage: React.FC<CenterStageProps> = ({
  currentStation,
  previousStation,
  status,
  alignedArtist,
  alignedTitle,
  alignedRaw,
  trackChangedAtMs,
  elapsedSec,
  isFavorite,
  syncEnabled,
  measuredLagMs,
  miniOpen,
  pipActive,
  onTogglePlayPause,
  onPrev,
  onNext,
  onRandomNext,
  onToggleFavorite,
  onSwitchAbStation,
  onReconnect,
  onToggleSync,
  onToggleMini,
  onOpenPip,
}) => {
  const [viewMode, setViewMode] = useState<StageViewMode>('auto');
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsData, setLyricsData] = useState<LyricsData | null>(null);
  const [coverData, setCoverData] = useState<CoverData | null>(null);
  const [coverLoading, setCoverLoading] = useState(false);
  const [coverImgFailed, setCoverImgFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const [extras, setExtras] = useState<ExtrasData | null>(null);
  const [offsetSec, setOffsetSec] = useState(0);
  const [lyricClockSec, setLyricClockSec] = useState(0);
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : !document.hidden
  );

  const listBoxRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLDivElement | null>>([]);
  const clockAccRef = useRef(0);
  const lastTickRef = useRef(0);

  useEffect(() => {
    const onVis = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    setFaviconFailed(false);
  }, [currentStation?.url, currentStation?.favicon]);

  useEffect(() => {
    setCoverImgFailed(false);
  }, [extras?.cover, coverData?.artworkUrl]);

  useEffect(() => {
    clockAccRef.current = 0;
    lastTickRef.current = Date.now();
    setLyricClockSec(0);
  }, [alignedRaw, currentStation?.url]);

  useEffect(() => {
    if (status === 'STOPPED') {
      clockAccRef.current = 0;
      setLyricClockSec(0);
    }
  }, [status]);

  // Fetch LRCLIB lyrics + Album cover concurrently when buffer-aligned track changes
  useEffect(() => {
    const title = alignedTitle.trim() || alignedRaw.trim();
    const artist = alignedArtist.trim();
    if (!title) {
      setLyricsData(null);
      setCoverData(null);
      setCoverImgFailed(false);
      setLyricsLoading(false);
      setCoverLoading(false);
      return;
    }

    let cancelled = false;
    setLyricsLoading(true);
    setCoverLoading(true);
    setCoverImgFailed(false);
    setOffsetSec(0);

    const qs = new URLSearchParams({ artist, title }).toString();

    fetch(`/api/lyrics?${qs}`)
      .then((r) => r.json())
      .then((res) => {
        if (cancelled) return;
        setLyricsData(res?.ok && res.lyrics ? (res.lyrics as LyricsData) : null);
      })
      .catch(() => {
        if (!cancelled) setLyricsData(null);
      })
      .finally(() => {
        if (!cancelled) setLyricsLoading(false);
      });

    fetch(`/api/cover?${qs}`)
      .then((r) => r.json())
      .then((res) => {
        if (cancelled) return;
        setCoverData(res?.ok && res.cover ? (res.cover as CoverData) : null);
      })
      .catch(() => {
        if (!cancelled) setCoverData(null);
      })
      .finally(() => {
        if (!cancelled) setCoverLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [alignedArtist, alignedTitle, alignedRaw]);

  // Poll Radio Paradise authoritative progress, artwork & next-song info
  useEffect(() => {
    const url = currentStation?.url || '';
    setExtras(null);
    if (!url.includes('radioparadise.com')) {
      return;
    }
    let cancelled = false;
    const loadExtras = () => {
      if (document.hidden) return;
      fetch(`/api/extras?u=${encodeURIComponent(url)}`)
        .then((r) => r.json())
        .then((res) => {
          if (!cancelled && res?.ok && res.extras) {
            setExtras(res.extras as ExtrasData);
          }
        })
        .catch(() => {});
    };
    loadExtras();
    const timer = window.setInterval(loadExtras, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [currentStation?.url]);

  useEffect(() => {
    if (extras?.elapsed !== null && extras?.elapsed !== undefined) {
      clockAccRef.current = extras.elapsed;
      setLyricClockSec(extras.elapsed);
    }
  }, [extras?.elapsed]);

  useEffect(() => {
    if (status !== 'PLAYING') return;
    lastTickRef.current = Date.now();
    const iv = window.setInterval(() => {
      const now = Date.now();
      const dt = Math.max(0, (now - lastTickRef.current) / 1000);
      lastTickRef.current = now;
      clockAccRef.current += dt;
      if (!document.hidden) {
        setLyricClockSec(clockAccRef.current);
      }
    }, 250);
    return () => window.clearInterval(iv);
  }, [status, trackChangedAtMs]);

  const parsedLines = useMemo(() => {
    if (!lyricsData?.synced) return [];
    const lines = parseLrc(lyricsData.synced);
    lineRefs.current.length = lines.length;
    return lines;
  }, [lyricsData?.synced]);

  const effectiveTime = Math.max(0, lyricClockSec + offsetSec);

  const activeLineIndex = useMemo(() => {
    if (!parsedLines.length) return -1;
    let idx = -1;
    for (let i = 0; i < parsedLines.length; i += 1) {
      if (parsedLines[i].time <= effectiveTime) idx = i;
      else break;
    }
    return idx;
  }, [parsedLines, effectiveTime]);

  useEffect(() => {
    if (activeLineIndex < 0) return;
    const box = listBoxRef.current;
    const el = lineRefs.current[activeLineIndex];
    if (!box || !el) return;
    const targetTop = el.offsetTop - box.clientHeight * 0.44;
    box.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  }, [activeLineIndex]);

  const hasLyricsContent = Boolean(
    !lyricsData?.instrumental && (parsedLines.length > 0 || lyricsData?.plain)
  );
  const showingLyrics =
    viewMode === 'lyrics'
      ? true
      : viewMode === 'cover'
        ? false
        : Boolean(alignedRaw && hasLyricsContent);

  const effectiveCoverUrl = useMemo(() => {
    if (coverImgFailed) return '';
    return extras?.cover || coverData?.artworkUrl || '';
  }, [coverImgFailed, extras?.cover, coverData?.artworkUrl]);

  const headlineTitle =
    alignedTitle || alignedRaw || currentStation?.name || '欢迎来到宇宙电台旗舰店';
  const albumLabel = extras?.album || coverData?.album || lyricsData?.album || '';
  const metaParts = [
    alignedArtist || coverData?.artist || '',
    currentStation?.name || '',
    albumLabel,
    currentStation?.codec || '',
    qualityLabel(currentStation?.bitrate || 0),
    currentStation?.country || '',
  ].filter((x) => Boolean(x) && x !== '—');

  const progressRatio =
    extras && extras.duration > 0
      ? Math.min(100, Math.max(0, (effectiveTime / extras.duration) * 100))
      : status === 'PLAYING'
        ? 100
        : 0;

  const vinylPlaying = status === 'PLAYING' && pageVisible;

  return (
    <section className="flex-1 min-w-0 flex flex-col gap-3 min-h-[480px] xl:min-h-0">
      {/* Now-Playing Headline Console */}
      <div className="cr-chassis rounded-2xl px-4 py-3 flex flex-col gap-1 shrink-0">
        <div className="flex items-start justify-between gap-3">
          <h1
            className="font-display text-[18px] md:text-[21px] font-semibold leading-snug text-[var(--cr-text-primary)] truncate"
            style={{ textWrap: 'balance' }}
            title={headlineTitle}
          >
            {headlineTitle}
          </h1>
          <span
            className={`font-mono-tabular text-[11px] font-medium whitespace-nowrap shrink-0 pt-1 ${
              status === 'PLAYING'
                ? 'text-[var(--cr-teal)]'
                : status === 'ERROR'
                  ? 'text-rose-400'
                  : 'text-[var(--cr-amber-bright)]'
            }`}
          >
            {status === 'PLAYING'
              ? '直播收听中'
              : status === 'CONNECTING'
                ? '缓冲连接中…'
                : status === 'RECONNECTING'
                  ? '断流自愈重连…'
                  : status === 'ERROR'
                    ? '信号连接失败'
                    : status === 'PAUSED'
                      ? '已暂停'
                      : '波段待机中'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--cr-text-secondary)]">
          {metaParts.length > 0 ? (
            metaParts.map((part, idx) => (
              <React.Fragment key={`${part}-${idx}`}>
                {idx > 0 && <span aria-hidden="true" className="text-[var(--cr-text-muted)]">·</span>}
                <span className={idx === 0 && alignedArtist ? 'text-[var(--cr-amber-bright)] font-medium' : ''}>
                  {part}
                </span>
              </React.Fragment>
            ))
          ) : (
            <span>双击右侧全球波段列表即可开启调频，自动匹配同步歌词与高清专辑封面</span>
          )}
        </div>
      </div>

      {/* Main Cosmic Orbital Stage */}
      <div
        className="cr-glass-well rounded-2xl relative flex-1 min-h-[350px] xl:min-h-0 flex flex-col overflow-hidden"
        style={{ contain: 'layout paint' }}
      >
        {effectiveCoverUrl && (
          <img
            src={effectiveCoverUrl}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            onError={() => setCoverImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-18 blur-2xl scale-105 transform-gpu pointer-events-none select-none"
          />
        )}

        {/* Cosmic Saturn Orbital Backdrop */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at center, rgba(16, 29, 58, 0.55) 0%, rgba(5, 9, 20, 0.92) 100%)',
          }}
        />
        <svg
          viewBox="0 0 600 400"
          className="absolute inset-0 w-full h-full pointer-events-none opacity-40"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <circle cx="300" cy="200" r="145" fill="none" stroke="rgba(212,180,117,0.12)" strokeWidth="1" />
          <circle cx="300" cy="200" r="205" fill="none" stroke="rgba(46,230,184,0.08)" strokeWidth="1" strokeDasharray="3 6" />
          <circle cx="300" cy="200" r="265" fill="none" stroke="rgba(212,180,117,0.06)" strokeWidth="1" />
        </svg>

        {/* Stage Header Bar */}
        <div className="relative z-10 flex items-center justify-between px-4 pt-3 shrink-0">
          <div className="text-[11px] font-mono-tabular text-[var(--cr-text-secondary)] truncate">
            {showingLyrics
              ? parsedLines.length > 0
                ? 'LRCLIB 同步歌词 · 点击任意行校准时间轴'
                : lyricsData?.plain
                  ? 'LRCLIB 纯文本歌词'
                  : '同步歌词'
              : effectiveCoverUrl
                ? '唱片封面舞台'
                : currentStation
                  ? '星轨黑胶唱盘'
                  : '宇宙电台 · 星海待机'}
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-[#0b1224]/85 p-1 border border-[var(--cr-brass-border)]">
            <button
              type="button"
              onClick={() => setViewMode('auto')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                viewMode === 'auto'
                  ? 'bg-[var(--cr-bg-elevated)] text-[var(--cr-amber-bright)]'
                  : 'text-[var(--cr-text-secondary)] hover:text-white'
              }`}
            >
              自动
            </button>
            <button
              type="button"
              onClick={() => setViewMode('lyrics')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
                viewMode === 'lyrics'
                  ? 'bg-[var(--cr-bg-elevated)] text-[var(--cr-teal)]'
                  : 'text-[var(--cr-text-secondary)] hover:text-white'
              }`}
            >
              <FileText className="w-3 h-3" />
              <span>歌词</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cover')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
                viewMode === 'cover'
                  ? 'bg-[var(--cr-bg-elevated)] text-[var(--cr-amber-bright)]'
                  : 'text-[var(--cr-text-secondary)] hover:text-white'
              }`}
            >
              <Disc3 className="w-3 h-3" />
              <span>唱片</span>
            </button>
          </div>
        </div>

        {/* Stage Content Body */}
        {showingLyrics ? (
          <div
            ref={listBoxRef}
            className="relative z-10 flex-1 min-h-0 overflow-y-auto wa-scroll px-6 py-8 flex flex-col items-center"
          >
            {lyricsLoading ? (
              <div className="my-auto text-[13px] text-[var(--cr-text-secondary)]">
                正在检索 LRCLIB 同步歌词…
              </div>
            ) : parsedLines.length > 0 ? (
              <div className="w-full max-w-[620px] flex flex-col items-center text-center gap-3.5 py-16">
                {parsedLines.map((line, i) => {
                  const isOn = i === activeLineIndex;
                  const distance = activeLineIndex >= 0 ? Math.abs(i - activeLineIndex) : 0;
                  return (
                    <button
                      key={`${line.time}-${i}`}
                      type="button"
                      ref={(el) => {
                        lineRefs.current[i] = el as unknown as HTMLDivElement;
                      }}
                      onClick={() => {
                        const targetOffset = line.time - lyricClockSec;
                        setOffsetSec(Math.round(targetOffset * 10) / 10);
                      }}
                      title="点击此行可将歌词时间轴校准到当前播放时刻"
                      className={`group w-full px-3 py-1 transition-all duration-200 cursor-pointer ${
                        isOn
                          ? 'text-[19px] md:text-[23px] font-semibold text-[var(--cr-teal)] scale-[1.02] drop-shadow-[0_0_12px_rgba(46,230,184,0.35)]'
                          : distance <= 2
                            ? 'text-[14px] md:text-[15px] text-[var(--cr-text-primary)]/80 hover:text-white'
                            : 'text-[13px] md:text-[14px] text-[var(--cr-text-secondary)]/55 hover:text-[var(--cr-text-primary)]'
                      }`}
                    >
                      <span className="font-mono-tabular text-[10px] text-[var(--cr-brass)] opacity-0 group-hover:opacity-85 mr-2">
                        {formatTime(line.time)}
                      </span>
                      <span>{line.text}</span>
                    </button>
                  );
                })}
              </div>
            ) : lyricsData?.plain ? (
              <pre className="whitespace-pre-wrap font-sans text-[14px] md:text-[15px] leading-8 text-[var(--cr-text-primary)] text-center max-w-[580px] py-6">
                {lyricsData.plain}
              </pre>
            ) : (
              <div className="my-auto text-center max-w-[420px] flex flex-col items-center gap-2.5">
                <p className="text-[13px] text-[var(--cr-text-secondary)]">
                  {alignedRaw
                    ? `暂未找到「${alignedRaw}」的歌词记录`
                    : '当前电台暂未播报歌曲名'}
                </p>
                <button
                  type="button"
                  onClick={() => setViewMode('cover')}
                  className="cr-hw-btn rounded-lg px-3.5 py-1.5 text-[12px] text-[var(--cr-amber-bright)]"
                >
                  切换到唱片封面视图
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center px-6 py-4 gap-5 text-center">
            <div className="relative flex items-center justify-center">
              {effectiveCoverUrl ? (
                <div className="relative flex items-center">
                  {/* Vinyl Disc behind Album Art */}
                  <div
                    className={`hidden sm:flex items-center justify-center w-36 h-36 md:w-44 md:h-44 rounded-full -mr-20 order-2 border border-[var(--cr-brass-border)] shadow-2xl wa-vinyl-spin ${
                      vinylPlaying ? '' : 'wa-vinyl-paused'
                    }`}
                    style={{
                      background:
                        'repeating-radial-gradient(circle at center, #0c1222 0px, #0c1222 4px, #162038 5px, #080d1a 6px)',
                    }}
                  >
                    <div className="w-12 h-12 rounded-full bg-[rgba(212,180,117,0.2)] border border-[var(--cr-brass-border-hi)] flex items-center justify-center">
                      <div className="w-3 h-3 rounded-full bg-[#060b18] border border-[var(--cr-brass)]" />
                    </div>
                  </div>

                  {/* Brass-Framed Album Artwork */}
                  <div className="relative z-10 order-1 w-40 h-40 sm:w-48 sm:h-48 md:w-56 md:h-56 rounded-xl border border-[var(--cr-brass-border-hi)] bg-[#0b1224] shadow-[0_18px_40px_rgba(0,0,0,0.7)] overflow-hidden">
                    <img
                      src={effectiveCoverUrl}
                      alt={headlineTitle}
                      referrerPolicy="no-referrer"
                      onError={() => setCoverImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              ) : (
                /* Cosmic Saturn-Ring Turntable (Logo-inspired fallback & idle centerpiece) */
                <div className="relative flex items-center justify-center">
                  <div
                    className="absolute w-64 h-64 sm:w-72 sm:h-72 rounded-full border border-[var(--cr-brass-border)] pointer-events-none"
                    style={{ transform: 'rotateX(66deg) rotateZ(-14deg)' }}
                  />
                  <div
                    className={`relative w-44 h-44 sm:w-52 sm:h-52 rounded-full border border-[var(--cr-brass-border-hi)] shadow-[0_20px_50px_rgba(0,0,0,0.75)] flex items-center justify-center wa-vinyl-spin ${
                      vinylPlaying ? '' : 'wa-vinyl-paused'
                    }`}
                    style={{
                      background:
                        'repeating-radial-gradient(circle at center, #0a1020 0px, #0a1020 5px, #151f36 6px, #070b16 8px)',
                    }}
                  >
                    <div className="w-22 h-22 rounded-full border border-[var(--cr-brass-border-hi)] bg-[#10182b] flex items-center justify-center overflow-hidden p-1 shadow-inner">
                      {currentStation?.favicon && !faviconFailed ? (
                        <img
                          src={currentStation.favicon}
                          alt={currentStation.name}
                          referrerPolicy="no-referrer"
                          onError={() => setFaviconFailed(true)}
                          className="w-full h-full object-cover rounded-full"
                        />
                      ) : currentStation ? (
                        <Radio className="w-8 h-8 text-[var(--cr-amber-bright)]" />
                      ) : (
                        <img
                          src="/favicon.png"
                          alt="宇宙电台旗舰店"
                          className="w-full h-full object-cover rounded-full"
                        />
                      )}
                    </div>
                    <div className="absolute w-3 h-3 rounded-full bg-[#060b18] border border-[var(--cr-brass)]" />
                  </div>
                </div>
              )}
            </div>

            <div className="max-w-[520px] flex flex-col gap-1">
              <div className="font-display text-[17px] md:text-[19px] font-semibold text-[var(--cr-text-primary)] truncate">
                {alignedTitle || alignedRaw || currentStation?.name || '选择波段电台开始调频'}
              </div>
              <div className="text-[12px] text-[var(--cr-text-secondary)] truncate">
                {[
                  alignedArtist || coverData?.artist || '',
                  albumLabel,
                  currentStation?.name && alignedRaw ? currentStation.name : '',
                ]
                  .filter(Boolean)
                  .join(' · ') ||
                  (coverLoading
                    ? '正在联网检索专辑封面…'
                    : lyricsData?.instrumental
                      ? '纯音乐曲目（Instrumental）'
                      : currentStation
                        ? '当前电台暂未发送歌词或未匹配到歌词，已切换唱片展示'
                        : '全球网络广播电台随时待命')}
              </div>
            </div>
          </div>
        )}

        {/* Integrated Stage Transport Dock */}
        <div className="relative z-10 bg-[#080e1d]/90 backdrop-blur-md border-t border-[var(--cr-brass-border)] shrink-0">
          <div className="w-full h-[2px] bg-white/10">
            <div
              className="h-full transition-[width] duration-300"
              style={{
                width: `${progressRatio}%`,
                background: 'linear-gradient(90deg, #2ee6b8 0%, #d4b475 55%, #ff9f2e 100%)',
              }}
            />
          </div>

          <div className="px-3.5 py-2 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onPrev}
                title="上一台"
                className="p-1.5 rounded-md text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)] transition-colors"
              >
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onTogglePlayPause}
                title={status === 'PLAYING' ? '暂停' : '播放'}
                className="p-1.5 rounded-md text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)] transition-colors"
              >
                {status === 'PLAYING' ? (
                  <Pause className="w-4 h-4 text-[var(--cr-amber-bright)]" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                onClick={onNext}
                title="下一台"
                className="p-1.5 rounded-md text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)] transition-colors"
              >
                <SkipForward className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onRandomNext}
                title="同类型随机换台（音乐台只随机音乐，自动避开新闻评书与失效台）"
                className="px-2 py-1 rounded-md text-[var(--cr-teal)] hover:text-white transition-colors flex items-center gap-1 whitespace-nowrap"
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px] font-medium">随机漫游</span>
              </button>

              <span className="font-mono-tabular text-[12px] text-[var(--cr-text-secondary)] ml-1">
                {extras && extras.duration > 0
                  ? `${formatTime(effectiveTime)} / ${formatTime(extras.duration)}`
                  : formatTime(elapsedSec)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {showingLyrics && parsedLines.length > 0 && (
                <div className="flex items-center gap-0.5 rounded-md border border-[var(--cr-brass-border)] bg-[#060b18]/80 px-1.5 py-0.5">
                  <button
                    type="button"
                    onClick={() => setOffsetSec((v) => Math.round((v - 0.5) * 10) / 10)}
                    title="歌词提前 0.5 秒"
                    className="p-0.5 text-[var(--cr-text-secondary)] hover:text-white"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="font-mono-tabular text-[11px] text-[var(--cr-text-primary)] px-1">
                    {offsetSec >= 0 ? `+${offsetSec.toFixed(1)}s` : `${offsetSec.toFixed(1)}s`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setOffsetSec((v) => Math.round((v + 0.5) * 10) / 10)}
                    title="歌词延后 0.5 秒"
                    className="p-0.5 text-[var(--cr-text-secondary)] hover:text-white"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setOffsetSec(0)}
                    title="重置歌词偏移"
                    className="p-0.5 text-[var(--cr-text-secondary)] hover:text-[var(--cr-teal)]"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={onToggleSync}
                title="切换歌名与歌词是否按音频真实解码缓冲延迟对齐"
                className="flex items-center gap-1 text-[11px] font-mono-tabular text-[var(--cr-text-secondary)] hover:text-white transition-colors whitespace-nowrap"
              >
                <Clock className="w-3 h-3 text-[var(--cr-brass)]" />
                <span className="hidden sm:inline">
                  {syncEnabled ? `缓冲对齐 ${(measuredLagMs / 1000).toFixed(1)}s` : '对齐: 关'}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenPip}
                title="开启置顶画中画悬浮窗"
                className={`p-1 rounded-md transition-colors ${
                  pipActive
                    ? 'text-[var(--cr-teal)]'
                    : 'text-[var(--cr-text-secondary)] hover:text-white'
                }`}
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Hardware Quick-Action Bar */}
      <div className="cr-chassis rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={!currentStation}
            onClick={() => currentStation && onToggleFavorite(currentStation)}
            className={`cr-hw-btn rounded-lg px-3 py-1.5 text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 ${
              isFavorite ? 'text-[var(--cr-amber-bright)] border-[var(--cr-brass-border-hi)]' : 'text-[var(--cr-text-primary)]'
            }`}
          >
            {isFavorite ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{isFavorite ? '已收藏电台' : '收藏电台'}</span>
          </button>

          <button
            type="button"
            onClick={onRandomNext}
            title="像真收音机一样同类型随机切台（自动避开新闻评书与失效台）"
            className="cr-hw-btn rounded-lg px-3 py-1.5 text-[12px] font-medium flex items-center gap-1.5 text-[var(--cr-teal)] hover:text-white whitespace-nowrap"
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>随机换台</span>
          </button>

          <button
            type="button"
            disabled={!previousStation}
            onClick={onSwitchAbStation}
            title={
              previousStation
                ? `一键切回对比台：${previousStation.name}`
                : '切换过两个电台后即可一键 A/B 对比'
            }
            className="cr-hw-btn rounded-lg px-3 py-1.5 text-[12px] font-medium flex items-center gap-1.5 text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)] whitespace-nowrap disabled:opacity-45"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>A/B 台对比</span>
          </button>

          <button
            type="button"
            disabled={!currentStation}
            onClick={onReconnect}
            title="强制重新建立音频流连接"
            className="cr-hw-btn rounded-lg px-3 py-1.5 text-[12px] font-medium flex items-center gap-1.5 text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)] whitespace-nowrap disabled:opacity-45"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>重连流</span>
          </button>

          <button
            type="button"
            onClick={onToggleMini}
            className={`cr-hw-btn rounded-lg px-3 py-1.5 text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap ${
              miniOpen ? 'text-[var(--cr-amber-bright)] border-[var(--cr-brass-border-hi)]' : 'text-[var(--cr-text-primary)]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>迷你挂件</span>
          </button>
        </div>

        {extras?.has_next && (
          <div className="text-[11px] font-mono-tabular text-[var(--cr-text-secondary)] truncate max-w-[260px]">
            下一首：{[extras.next_artist, extras.next_title].filter(Boolean).join(' - ')}
          </div>
        )}
      </div>
    </section>
  );
};
