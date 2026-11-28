import { CATEGORY_RULES, type CategoryId } from './category-rules.ts';
import {
  getCategoryStations,
  getCountryStations,
  getDirectoryMeta,
  getLocalCountries,
  getTopLocalStations,
  searchLocalStations,
  type DirStation,
} from './classify.ts';

function fromDir(s: DirStation): RawStation {
  let kind: StationKind;
  if (s.category === 'music') {
    kind = 'music';
  } else if (s.category === 'news' || s.category === 'story') {
    kind = 'spoken';
  } else {
    const text = `${s.name || ''} ${(s.tags || []).join(' ')}`.toLowerCase();
    kind = SPOKEN_HINTS.some((kw) => text.includes(kw)) ? 'spoken' : 'music';
  }
  return {
    id: s.id,
    name: s.name,
    url: s.url,
    tags: s.tags,
    country: s.country,
    cc: s.cc,
    codec: s.codec,
    bitrate: s.bitrate,
    votes: 0,
    clicks: s.clicks,
    favicon: '',
    homepage: '',
    kind,
  };
}

export type StationKind = 'music' | 'spoken';

export interface RawStation {
  id: string;
  name: string;
  url: string;
  tags: string[];
  country: string;
  cc: string;
  codec: string;
  bitrate: number;
  votes: number;
  clicks: number;
  favicon: string;
  homepage: string;
  kind: StationKind;
}

export interface CategoryInfo {
  id: string;
  label: string;
  desc: string;
  kind: StationKind;
  count?: number;
}

export interface TagItem {
  name: string;
  count: number;
}

export interface CountryItem {
  name: string;
  cc: string;
  count: number;
}

const SERVERS = [
  'https://de1.api.radio-browser.info',
  'https://de2.api.radio-browser.info',
  'https://nl1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
];

const UA = 'WinampRadio/3.0 (web workstation)';

const FEATURED: Array<[string, string, string]> = [
  ['SomaFM Groove Salad', 'https://ice1.somafm.com/groovesalad-128-mp3', 'ambient downtempo chill'],
  ['SomaFM Drone Zone', 'https://ice1.somafm.com/dronezone-128-mp3', 'ambient space'],
  ['SomaFM Indie Pop Rocks', 'https://ice1.somafm.com/indiepop-128-mp3', 'indie pop rock'],
  ['SomaFM Lush', 'https://ice1.somafm.com/lush-128-mp3', 'vocal chill dream pop'],
  ['SomaFM Secret Agent', 'https://ice1.somafm.com/secretagent-128-mp3', 'lounge spy jazz'],
  ['SomaFM Boot Liquor', 'https://ice1.somafm.com/bootliquor-128-mp3', 'americana country folk'],
  ['SomaFM Metal Detector', 'https://ice1.somafm.com/metal-128-mp3', 'metal rock'],
  ['SomaFM Underground 80s', 'https://ice1.somafm.com/u80s-128-mp3', '80s synth new wave retro'],
  ['SomaFM Left Coast 70s', 'https://ice1.somafm.com/seventies-128-mp3', '70s mellow rock oldies'],
  ['SomaFM PopTron', 'https://ice1.somafm.com/poptron-128-mp3', 'electropop electronic dance'],
  ['SomaFM cliqhop idm', 'https://ice1.somafm.com/cliqhop-128-mp3', 'idm electronic'],
  ['SomaFM Folk Forward', 'https://ice1.somafm.com/folkfwd-128-mp3', 'folk acoustic'],
  ['SomaFM Covers', 'https://ice1.somafm.com/covers-128-mp3', 'covers pop indie'],
  ['SomaFM Ill Street Lounge', 'https://ice1.somafm.com/illstreet-128-mp3', 'lounge blues jazz'],
  ['Radio Paradise Main Mix', 'https://stream.radioparadise.com/mp3-128', 'eclectic rock indie'],
  ['Radio Paradise Rock Mix', 'https://stream.radioparadise.com/rock-128', 'rock'],
  ['Radio Paradise Mellow Mix', 'https://stream.radioparadise.com/mellow-128', 'mellow acoustic chill'],
  ['Radio Paradise Global Mix', 'https://stream.radioparadise.com/global-128', 'world folk'],
  ['Radio Paradise Beyond', 'https://stream.radioparadise.com/beyond-128', 'ambient instrumental'],
];

interface CuratedCategorySpec extends CategoryInfo {
  rbTags: string[];
  matchKeywords: string[];
  includeCnFilter?: boolean;
}

const CURATED_CATEGORIES: CuratedCategorySpec[] = CATEGORY_RULES.map((r) => ({
  id: r.id,
  label: r.label,
  desc: r.desc,
  kind: r.id === 'music' ? 'music' : 'spoken',
  rbTags: r.rbTags,
  matchKeywords: r.keywords,
  includeCnFilter: r.id !== 'other',
}));

const SPOKEN_HINTS = [
  'news',
  'talk',
  'storytelling',
  'crosstalk',
  'spoken',
  'speech',
  'sports',
  'traffic',
  'weather',
  'economics',
  'finance',
  'religion',
  'christian',
  'islamic',
  'podcast',
  'public radio',
  'npr',
  '新闻',
  '资讯',
  '交通',
  '经济',
  '财经',
  '故事',
  '评书',
  '相声',
  '戏曲',
  '讲坛',
  '教育',
  '少儿',
  '综合广播',
  '中国之声',
  '环球资讯',
  '德云社',
  '有声',
];

const MUSIC_HINTS = [
  'music',
  'pop',
  'rock',
  'jazz',
  'classical',
  'ambient',
  'electronic',
  'dance',
  'hits',
  'oldies',
  '80s',
  '90s',
  '70s',
  'indie',
  'folk',
  'blues',
  'chill',
  'lounge',
  'synth',
  'piano',
  'anime',
  'jpop',
  'kpop',
  'mandopop',
  'cantopop',
  'soundtrack',
  'instrumental',
  'vocal',
  'country',
  'metal',
  'eclectic',
  '音乐',
  '金曲',
  '怀旧',
  '流行',
  '摇滚',
  '爵士',
  '古典',
  '民谣',
  '电音',
  '轻音乐',
  '动漫',
];

export function classifyStationKind(name: string, tags: string[]): StationKind {
  const text = `${name || ''} ${tags.join(' ')}`.toLowerCase();
  const hasSpoken = SPOKEN_HINTS.some((kw) => text.includes(kw));
  const hasMusic = MUSIC_HINTS.some((kw) => text.includes(kw));
  if (hasSpoken && !hasMusic) return 'spoken';
  if (hasSpoken && /(新闻|资讯|交通|经济|财经|评书|相声|德云社|news|talk|storytelling|crosstalk)/i.test(text)) {
    return 'spoken';
  }
  if (hasMusic) return 'music';
  return 'spoken';
}

const cache = new Map<string, { ts: number; data: unknown }>();
const MAX_CACHE_ENTRIES = 200;

function setCache(key: string, data: unknown) {
  if (!cache.has(key) && cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { ts: Date.now(), data });
}

async function rbGet<T>(path: string, params?: Record<string, string | number>, ttlMs = 45000): Promise<T> {
  const qs = params
    ? '?' + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
    : '';
  const key = path + qs;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < ttlMs) {
    return hit.data as T;
  }

  let lastErr: unknown = null;
  for (const base of SERVERS) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 11000);
    try {
      const res = await fetch(base + key, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ctl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as T;
      setCache(key, json);
      return json;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
    }
  }
  throw new Error(`radio-browser 全部镜像均不可达: ${String(lastErr)}`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function slim(s: any): RawStation {
  const name = String(s.name || '').trim();
  const tags = String(s.tags || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 6);
  return {
    id: String(s.stationuuid || ''),
    name,
    url: String(s.url_resolved || s.url || '').trim(),
    tags,
    country: String(s.country || ''),
    cc: String(s.countrycode || ''),
    codec: String(s.codec || '').toUpperCase(),
    bitrate: Number(s.bitrate || 0),
    votes: Number(s.votes || 0),
    clicks: Number(s.clickcount || 0),
    favicon: String(s.favicon || ''),
    homepage: String(s.homepage || ''),
    kind: classifyStationKind(name, tags),
  };
}

function isPlayableAudioStation(s: RawStation): boolean {
  if (!s.url.startsWith('http')) return false;
  if (/\.m3u8(\?|$)/i.test(s.url) || s.codec === 'HLS') return false;
  return true;
}

function normUrlKey(url: string): string {
  return String(url || '').trim().toLowerCase().replace(/\/+$/, '');
}

function dedupeStations(list: RawStation[]): RawStation[] {
  const seen = new Set<string>();
  const out: RawStation[] = [];
  for (const s of list) {
    const k = normUrlKey(s.url);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

export async function searchStations(opts: {
  keyword?: string;
  countrycode?: string;
  tag?: string;
  limit?: number;
}): Promise<RawStation[]> {
  if (!opts.tag && getDirectoryMeta()) {
    const lim = opts.limit || 200;
    if (opts.countrycode && !opts.keyword) {
      return getCountryStations(opts.countrycode, lim).map(fromDir);
    }
    if (opts.keyword && !opts.countrycode) {
      return searchLocalStations(opts.keyword, lim).map(fromDir);
    }
    if (!opts.keyword && !opts.countrycode) {
      return getTopLocalStations(opts.limit || 120).map(fromDir);
    }
  }
  const params: Record<string, string | number> = {
    limit: Math.min(200, Math.max(10, opts.limit || 120)),
    order: 'clickcount',
    reverse: 'true',
    hidebroken: 'true',
  };
  if (opts.keyword) params.name = opts.keyword;
  if (opts.countrycode) params.countrycode = opts.countrycode;
  if (opts.tag) params.tag = opts.tag;

  const list = await rbGet<unknown[]>('/json/stations/search', params, 30000);
  return dedupeStations(list.map(slim).filter(isPlayableAudioStation));
}

export async function topStations(limit = 120): Promise<RawStation[]> {
  const n = Math.min(200, Math.max(10, limit || 120));
  const list = await rbGet<unknown[]>(`/json/stations/topclick/${n}`, { hidebroken: 'true' }, 60000);
  return dedupeStations(list.map(slim).filter(isPlayableAudioStation));
}

export function featuredStations(): RawStation[] {
  return FEATURED.map(([name, url, tags], i) => ({
    id: `feat-${i}`,
    name,
    url,
    tags: tags.split(' '),
    country: 'USA',
    cc: 'US',
    codec: 'MP3',
    bitrate: 128,
    votes: 0,
    clicks: 1000 - i,
    favicon: '',
    homepage: '',
    kind: 'music',
  }));
}

export function getCuratedCategories(): CategoryInfo[] {
  const meta = getDirectoryMeta();
  return CATEGORY_RULES.map((r) => ({
    id: r.id,
    label: r.label,
    desc: r.desc,
    kind: r.id === 'music' ? 'music' : 'spoken',
    count: meta ? (meta.counts[r.id as CategoryId] ?? 0) : undefined,
  }));
}

export async function fetchCategoryStations(catId: string): Promise<RawStation[]> {
  const local = getCategoryStations(catId, 500);
  if (local.length) return local.map(fromDir);
  if (catId === 'other') return topStations(120).catch(() => []);

  const spec = CURATED_CATEGORIES.find((c) => c.id === catId);
  if (!spec) {
    return featuredStations();
  }

  const cacheKey = `curated-cat:${spec.id}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 60000) {
    return cached.data as RawStation[];
  }

  const tasks: Array<Promise<RawStation[]>> = spec.rbTags.map((tag) =>
    searchStations({ tag, limit: 50 }).catch(() => [])
  );
  if (spec.includeCnFilter) {
    tasks.push(searchStations({ countrycode: 'CN', limit: 120 }).catch(() => []));
  }

  const results = await Promise.all(tasks);
  const tagBatches = results.slice(0, spec.rbTags.length).flat();
  const cnBatch = spec.includeCnFilter ? results[results.length - 1] : [];

  const matchedCn = cnBatch.filter((s) => {
    const text = `${s.name} ${s.tags.join(' ')}`.toLowerCase();
    return spec.matchKeywords.some((kw) => text.includes(kw));
  });

  const matchedFeatured =
    spec.kind === 'music'
      ? featuredStations().filter((s) => {
          const text = `${s.name} ${s.tags.join(' ')}`.toLowerCase();
          return spec.matchKeywords.some((kw) => text.includes(kw));
        })
      : [];

  // Combine Chinese matches first, then curated featured, then global tag stations; enforce strict kind purity
  const merged = dedupeStations([...matchedCn, ...matchedFeatured, ...tagBatches])
    .filter((s) => s.kind === spec.kind)
    .sort((a, b) => {
      const aCn = a.cc === 'CN' ? 1 : 0;
      const bCn = b.cc === 'CN' ? 1 : 0;
      if (aCn !== bCn) return bCn - aCn;
      return (b.clicks || 0) - (a.clicks || 0);
    })
    .slice(0, 120);

  setCache(cacheKey, merged);
  return merged;
}

export async function fetchMusicPool(): Promise<RawStation[]> {
  const local = getCategoryStations('music', 300);
  if (local.length > 0) {
    return dedupeStations([...local.map(fromDir), ...featuredStations()]);
  }

  const cacheKey = 'curated-music-pool';
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 60000) {
    return cached.data as RawStation[];
  }

  const [cnList, popList, jazzList, retroList] = await Promise.all([
    searchStations({ countrycode: 'CN', limit: 100 }).catch(() => []),
    searchStations({ tag: 'pop', limit: 50 }).catch(() => []),
    searchStations({ tag: 'jazz', limit: 40 }).catch(() => []),
    searchStations({ tag: '80s', limit: 40 }).catch(() => []),
  ]);

  const pool = dedupeStations([
    ...cnList.filter((s) => s.kind === 'music'),
    ...featuredStations(),
    ...popList.filter((s) => s.kind === 'music'),
    ...jazzList.filter((s) => s.kind === 'music'),
    ...retroList.filter((s) => s.kind === 'music'),
  ]);

  setCache(cacheKey, pool);
  return pool;
}

export async function fetchTags(limit = 60): Promise<TagItem[]> {
  const list = await rbGet<Array<{ name?: string; stationcount?: number }>>(
    '/json/tags',
    { limit, order: 'stationcount', reverse: 'true', hidebroken: 'true' },
    120000
  );
  return list
    .filter((t) => t.name && t.name.trim())
    .map((t) => ({ name: String(t.name).trim(), count: Number(t.stationcount || 0) }));
}

export async function fetchCountries(limit = 200): Promise<CountryItem[]> {
  if (getDirectoryMeta()) {
    const local = getLocalCountries(limit);
    if (local.length > 0) return local;
  }
  const list = await rbGet<Array<{ name?: string; iso_3166_1?: string; stationcount?: number }>>(
    '/json/countries',
    { hidebroken: 'true' },
    120000
  );
  return list
    .map((c) => ({
      name: String(c.name || ''),
      cc: String(c.iso_3166_1 || ''),
      count: Number(c.stationcount || 0),
    }))
    .filter((c) => c.cc && c.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
