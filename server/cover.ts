const UA = 'WinampRadio/3.0 (web workstation)';

export interface CoverData {
  artworkUrl: string;
  album: string;
  artist: string;
  track: string;
}

const cache = new Map<string, { ts: number; data: CoverData | null }>();
const TTL_MS = 30 * 60 * 1000;

function cleanPart(s: string): string {
  return s
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:live|remix|remaster(?:ed)?|radio edit|acoustic|instrumental|explicit|deluxe|ver\.?[^)]*)\)/gi, ' ')
    .replace(/\b(?:feat\.?|ft\.?)\s+[^-–—]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasCjk(s: string): boolean {
  return /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(s);
}

function upgradeArtworkUrl(url: string): string {
  if (!url) return '';
  return url
    .replace(/\/\d+x\d+bb\.(jpg|png|webp)/i, '/600x600bb.$1')
    .replace(/^http:\/\//i, 'https://');
}

async function queryItunes(term: string, country: string): Promise<CoverData | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7000);
  try {
    const qs = new URLSearchParams({
      term,
      media: 'music',
      entity: 'song',
      limit: '5',
      country,
    }).toString();
    const res = await fetch(`https://itunes.apple.com/search?${qs}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = (await res.json()) as { results?: any[] };
    const list = Array.isArray(json?.results) ? json.results : [];
    const hit = list.find((item) => item?.artworkUrl100 || item?.artworkUrl60);
    if (!hit) return null;
    const rawArt = String(hit.artworkUrl100 || hit.artworkUrl60 || '');
    const artworkUrl = upgradeArtworkUrl(rawArt);
    if (!artworkUrl) return null;
    return {
      artworkUrl,
      album: String(hit.collectionName || ''),
      artist: String(hit.artistName || ''),
      track: String(hit.trackName || ''),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAlbumCover(artist: string, title: string): Promise<CoverData | null> {
  const a = cleanPart(artist);
  const t = cleanPart(title);
  if (!a && !t) return null;

  const key = `${a.toLowerCase()}||${t.toLowerCase()}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < TTL_MS) {
    return cached.data;
  }

  const term = [a, t].filter(Boolean).join(' ');
  const primaryCountry = hasCjk(term) ? 'CN' : 'US';
  const secondaryCountry = primaryCountry === 'CN' ? 'US' : 'CN';

  let found = await queryItunes(term, primaryCountry);
  if (!found && a && t) {
    found = await queryItunes(t, primaryCountry);
  }
  if (!found && primaryCountry === 'CN') {
    found = await queryItunes(term, 'TW');
    if (!found && a && t) {
      found = await queryItunes(t, 'TW');
    }
  }
  if (!found) {
    found = await queryItunes(term, secondaryCountry);
  }

  if (!cache.has(key) && cache.size >= 500) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { ts: Date.now(), data: found });
  return found;
}
