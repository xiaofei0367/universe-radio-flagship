export interface LyricsResult {
  id?: number;
  track: string;
  artist: string;
  album: string;
  duration: number;
  instrumental: boolean;
  synced: string;
  plain: string;
}

const BASE = 'https://lrclib.net';
const UA = 'WinampRadio/3.0 (web workstation)';

interface LrcLibRecord {
  id?: number;
  trackName?: string;
  name?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  syncedLyrics?: string;
  plainLyrics?: string;
}

const lyricsCache = new Map<string, { ts: number; data: LyricsResult | null }>();

async function lrcGet<T>(path: string, params: Record<string, string | number>): Promise<T> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(`${BASE}${path}?${qs}`, {
      headers: {
        'User-Agent': UA,
        'X-User-Agent': UA,
        'Lrclib-Client': UA,
        Accept: 'application/json',
      },
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`LRCLIB HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function normalize(rec: LrcLibRecord | null | undefined): LyricsResult | null {
  if (!rec) return null;
  return {
    id: rec.id,
    track: rec.trackName || rec.name || '',
    artist: rec.artistName || '',
    album: rec.albumName || '',
    duration: Number(rec.duration || 0),
    instrumental: Boolean(rec.instrumental),
    synced: rec.syncedLyrics || '',
    plain: rec.plainLyrics || '',
  };
}

export async function fetchLyrics(artist: string, title: string): Promise<LyricsResult | null> {
  const cleanArtist = (artist || '').trim();
  const cleanTitle = (title || '').trim();
  if (!cleanTitle) return null;

  const cacheKey = `${cleanArtist.toLowerCase()}||${cleanTitle.toLowerCase()}`;
  const hit = lyricsCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < 600_000) {
    return hit.data;
  }

  let result: LyricsResult | null = null;

  if (cleanArtist) {
    try {
      const exact = normalize(
        await lrcGet<LrcLibRecord>('/api/get', {
          artist_name: cleanArtist,
          track_name: cleanTitle,
        })
      );
      if (exact && (exact.synced || exact.plain || exact.instrumental)) {
        result = exact;
      }
    } catch {
      // Fall back to fuzzy search
    }
  }

  if (!result) {
    const q = [cleanArtist, cleanTitle].filter(Boolean).join(' ') || cleanTitle;
    try {
      const list = await lrcGet<LrcLibRecord[]>('/api/search', { q });
      if (Array.isArray(list) && list.length > 0) {
        list.sort((a, b) => {
          const sa = a.syncedLyrics ? 0 : 1;
          const sb = b.syncedLyrics ? 0 : 1;
          if (sa !== sb) return sa - sb;
          return (b.plainLyrics || '').length - (a.plainLyrics || '').length;
        });
        for (const rec of list.slice(0, 4)) {
          const norm = normalize(rec);
          if (norm && (norm.synced || norm.plain || norm.instrumental)) {
            result = norm;
            break;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  if (!lyricsCache.has(cacheKey) && lyricsCache.size >= 500) {
    const oldest = lyricsCache.keys().next().value;
    if (oldest !== undefined) lyricsCache.delete(oldest);
  }
  lyricsCache.set(cacheKey, { ts: Date.now(), data: result });
  return result;
}
