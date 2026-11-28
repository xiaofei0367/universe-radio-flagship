import type { EqBandKey, EqState, HealthMap, LrcLine, SortMode, Station } from '../types';

export const EQ_BANDS: Array<{ key: EqBandKey; freq: number; label: string }> = [
  { key: '60', freq: 60, label: '60' },
  { key: '170', freq: 170, label: '170' },
  { key: '310', freq: 310, label: '310' },
  { key: '600', freq: 600, label: '600' },
  { key: '1000', freq: 1000, label: '1K' },
  { key: '3000', freq: 3000, label: '3K' },
  { key: '6000', freq: 6000, label: '6K' },
  { key: '12000', freq: 12000, label: '12K' },
  { key: '14000', freq: 14000, label: '14K' },
  { key: '16000', freq: 16000, label: '16K' },
];

export const DEFAULT_EQ: EqState = {
  on: true,
  auto: true,
  preamp: 50,
  bands: {
    '60': 50,
    '170': 50,
    '310': 50,
    '600': 50,
    '1000': 50,
    '3000': 50,
    '6000': 50,
    '12000': 50,
    '14000': 50,
    '16000': 50,
  },
};

export const EQ_PRESETS: Record<string, { label: string; preamp: number; bands: Record<EqBandKey, number> }> = {
  flat: {
    label: '平直 (Flat)',
    preamp: 50,
    bands: { '60': 50, '170': 50, '310': 50, '600': 50, '1000': 50, '3000': 50, '6000': 50, '12000': 50, '14000': 50, '16000': 50 },
  },
  pop: {
    label: '流行 (Pop)',
    preamp: 50,
    bands: { '60': 46, '170': 60, '310': 68, '600': 70, '1000': 62, '3000': 50, '6000': 44, '12000': 44, '14000': 46, '16000': 46 },
  },
  rock: {
    label: '摇滚 (Rock)',
    preamp: 48,
    bands: { '60': 70, '170': 62, '310': 38, '600': 32, '1000': 42, '3000': 60, '6000': 72, '12000': 76, '14000': 76, '16000': 76 },
  },
  jazz: {
    label: '爵士 (Jazz)',
    preamp: 50,
    bands: { '60': 56, '170': 52, '310': 48, '600': 56, '1000': 64, '3000': 60, '6000': 52, '12000': 58, '14000': 62, '16000': 64 },
  },
  classical: {
    label: '古典 (Classical)',
    preamp: 50,
    bands: { '60': 50, '170': 50, '310': 50, '600': 50, '1000': 50, '3000': 50, '6000': 34, '12000': 34, '14000': 34, '16000': 26 },
  },
  vocal: {
    label: '人声 (Vocal)',
    preamp: 50,
    bands: { '60': 38, '170': 42, '310': 50, '600': 64, '1000': 72, '3000': 68, '6000': 58, '12000': 48, '14000': 46, '16000': 44 },
  },
  bass: {
    label: '低音增强 (Full Bass)',
    preamp: 46,
    bands: { '60': 76, '170': 74, '310': 72, '600': 64, '1000': 54, '3000': 40, '6000': 30, '12000': 24, '14000': 22, '16000': 22 },
  },
};

/** v2.2 AUTO：按电台台名/tags 选一个 EQ 预设；命中不了就用平直 */
export function autoEqPreset(station: Station): string {
  const text = `${station.name || ''} ${(station.tags || []).join(' ')}`.toLowerCase();
  if (/(jazz|爵士|blues|swing)/.test(text)) return 'jazz';
  if (/(classical|opera|symphony|古典|钢琴|交响)/.test(text)) return 'classical';
  if (/(rock|metal|摇滚|punk|grunge)/.test(text)) return 'rock';
  if (/(bass|重低音|hip.?hop|techno|trance|舞曲)/.test(text)) return 'bass';
  if (/(news|talk|spoken|npr|public radio|新闻|资讯|评书|相声|故事|交通)/.test(text)) return 'vocal';
  if (/(pop|hits|top\s*40|mandopop|cantopop|流行|金曲)/.test(text)) return 'pop';
  return 'flat';
}

export function sortStationsList(list: Station[], sortMode: SortMode, health: HealthMap): Station[] {
  const base = [...list];
  const isDead = (s: Station) => (health[uk(s)]?.s === 'fail' ? 1 : 0);
  base.sort((a, b) => {
    const d = isDead(a) - isDead(b);
    if (d !== 0) return d;
    if (sortMode === 'name') {
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
    }
    if (sortMode === 'bitrate') {
      return (b.bitrate || 0) - (a.bitrate || 0);
    }
    return (b.clicks || 0) - (a.clicks || 0);
  });
  return base;
}

/**
 * Normalized stream identity key (v1.4 invariant):
 * Never match stations by proxy URL (which includes mutable station names) or display name.
 */
export function hkey(url?: string | null): string {
  return String(url || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '');
}

export function uk(o?: { url?: string } | string | null): string {
  if (!o) return '';
  return typeof o === 'string' ? hkey(o) : hkey(o.url);
}

export function streamProxyUrl(s: { url: string; name?: string }): string {
  return `/api/stream/live.mp3?u=${encodeURIComponent(s.url)}&n=${encodeURIComponent(s.name || '')}`;
}

export function qualityLabel(br?: number): string {
  const n = Number(br || 0);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return n >= 160 ? '高音质' : '标准音质';
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function parseLrc(synced: string): LrcLine[] {
  if (!synced) return [];
  const lines: LrcLine[] = [];
  const rowRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const rawLine of synced.split(/\r?\n/)) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    rowRe.lastIndex = 0;
    while ((match = rowRe.exec(rawLine)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const fracRaw = match[3] || '0';
      const frac = Number(fracRaw.padEnd(3, '0').slice(0, 3)) / 1000;
      timestamps.push(min * 60 + sec + frac);
    }
    if (!timestamps.length) continue;
    const text = rawLine.replace(rowRe, '').trim();
    if (!text) continue;
    for (const time of timestamps) {
      lines.push({ time, text });
    }
  }

  return lines.sort((a, b) => a.time - b.time);
}

export function normalizeLegacyFavorites(raw: unknown): Station[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Station[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const it = raw[i] as Record<string, unknown>;
    if (!it || typeof it !== 'object') continue;
    const url = String(it.url || '').trim();
    const k = hkey(url);
    if (!url || !/^https?:\/\//i.test(url) || seen.has(k)) continue;
    seen.add(k);
    out.push({
      id: String(it.id || `fav-${i}`),
      name: String(it.name || it.defaultName || '').trim() || '未命名电台',
      url,
      tags: Array.isArray(it.tags) ? it.tags.map(String).slice(0, 6) : [],
      country: String(it.country || '').trim(),
      cc: String(it.cc || '').trim(),
      codec: String(it.codec || '').toUpperCase(),
      bitrate: Number(it.bitrate || 0),
      votes: Number(it.votes || 0),
      clicks: Number(it.clicks || 0),
    });
  }
  return out;
}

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
  '电台广播剧',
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

export function classifyStationKind(s: Pick<Station, 'name' | 'tags' | 'kind'>): 'music' | 'spoken' {
  if (s.kind === 'music' || s.kind === 'spoken') return s.kind;
  const text = `${s.name || ''} ${(s.tags || []).join(' ')}`.toLowerCase();
  const hasSpoken = SPOKEN_HINTS.some((kw) => text.includes(kw));
  const hasMusic = MUSIC_HINTS.some((kw) => text.includes(kw));
  if (hasSpoken && !hasMusic) return 'spoken';
  if (hasSpoken && /(新闻|资讯|交通|经济|财经|评书|相声|德云社|news|talk|storytelling|crosstalk)/i.test(text)) {
    return 'spoken';
  }
  if (hasMusic) return 'music';
  return 'spoken';
}
