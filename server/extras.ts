const UA = 'WinampRadio/3.0 (web workstation)';
const API = 'https://api.radioparadise.com/api';

const RP_CHAN: Record<string, number> = {
  'stream.radioparadise.com/mp3-128': 0,
  'stream.radioparadise.com/mellow-128': 1,
  'stream.radioparadise.com/rock-128': 2,
  'stream.radioparadise.com/global-128': 3,
  'stream.radioparadise.com/beyond-128': 5,
};

export interface ExtrasData {
  provider: string;
  chan: number;
  remaining: number;
  duration: number;
  elapsed: number | null;
  artist: string;
  title: string;
  album: string;
  year: string;
  cover: string;
  has_next: boolean;
  next_artist: string;
  next_title: string;
  next_album: string;
  next_duration: number;
  stale?: boolean;
}

const cache = new Map<number, { ts: number; data: ExtrasData }>();

function stationKey(url: string): string | null {
  if (!url) return null;
  let s = url.trim().replace(/^https?:\/\//i, '');
  s = s.split('?')[0].split('#')[0].replace(/\/+$/, '');
  return s in RP_CHAN ? s : null;
}

async function rpGet<T>(path: string): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(API + path, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`RP HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function toSec(msVal: unknown): number {
  const n = Number(msVal || 0);
  return Number.isFinite(n) ? Math.round((n / 1000) * 10) / 10 : 0;
}

function ageData(d: ExtrasData, dtSec: number): ExtrasData {
  const copy = { ...d };
  copy.remaining = Math.max(0, Math.round((copy.remaining - dtSec) * 10) / 10);
  if (copy.elapsed !== null && copy.duration > 0) {
    copy.elapsed = Math.round(Math.min(copy.duration, copy.elapsed + dtSec) * 10) / 10;
  }
  return copy;
}

export async function getExtrasForUrl(url: string): Promise<{ ok: boolean; extras?: ExtrasData; reason?: string }> {
  const key = stationKey(url);
  if (!key) return { ok: false, reason: 'unsupported' };
  const chan = RP_CHAN[key];
  const hit = cache.get(chan);
  if (hit && Date.now() - hit.ts < 6000) {
    return { ok: true, extras: ageData(hit.data, (Date.now() - hit.ts) / 1000) };
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cur = await rpGet<any>(`/now_playing?chan=${chan}`);
    const ca = String(cur.artist || '').trim();
    const ct = String(cur.title || '').trim();

    let dur = 0;
    let na = '';
    let nt = '';
    let nal = '';
    let nd = 0;

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pl = await rpGet<any[]>(`/playlist?chan=${chan}`);
      if (Array.isArray(pl)) {
        const idx = pl.findIndex(
          (it) => String(it?.artist || '').trim() === ca && String(it?.title || '').trim() === ct
        );
        if (idx >= 0) {
          dur = toSec(pl[idx]?.duration);
          for (let j = idx + 1; j < pl.length; j += 1) {
            if ((pl[j]?.type || 'M') !== 'M') continue;
            const a = String(pl[j]?.artist || '').trim();
            const t = String(pl[j]?.title || '').trim();
            if (a.replace(/-/g, '').trim() || t.replace(/-/g, '').trim()) {
              na = a;
              nt = t.replace(/-/g, '').trim() ? t : '';
              nal = String(pl[j]?.album || '').trim();
              nd = toSec(pl[j]?.duration);
            }
            break;
          }
        }
      }
    } catch {
      // Playlist optional
    }

    const rem = Number(cur.time || 0);
    const data: ExtrasData = {
      provider: 'Radio Paradise',
      chan,
      remaining: rem,
      duration: dur,
      elapsed: dur > 0 ? Math.round(Math.max(0, dur - rem) * 10) / 10 : null,
      artist: ca,
      title: ct,
      album: String(cur.album || '').trim(),
      year: String(cur.year || '').trim(),
      cover: String(cur.cover_medium || cur.cover || ''),
      has_next: Boolean(na || nt),
      next_artist: na,
      next_title: nt,
      next_album: nal,
      next_duration: nd,
    };

    cache.set(chan, { ts: Date.now(), data });
    return { ok: true, extras: data };
  } catch (err) {
    if (hit) {
      return { ok: true, extras: { ...ageData(hit.data, (Date.now() - hit.ts) / 1000), stale: true } };
    }
    return { ok: false, reason: err instanceof Error ? err.message : 'RP 请求失败' };
  }
}
