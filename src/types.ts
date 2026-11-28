export type StationKind = 'music' | 'spoken';

export interface Station {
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
  favicon?: string;
  kind?: StationKind;
}

export interface CategoryDef {
  id: string;
  label: string;
  desc: string;
  kind: StationKind;
  count?: number;
}

export interface DirectoryMeta {
  generatedAt: string;
  total: number;
  counts: Record<string, number>;
}

export interface ReclassifyStatus {
  running: boolean;
  phase: string;
  fetched: number;
  total: number;
  error: string;
  startedAt: string;
  finishedAt: string;
  counts: Record<string, number> | null;
  resumable?: boolean;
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

export type HealthStatus = 'good' | 'ok' | 'fail';

export interface HealthEntry {
  s: HealthStatus;
  f: number;
}

export type HealthMap = Record<string, HealthEntry>;

export interface NowPlaying {
  url: string;
  station_name: string;
  raw: string;
  artist: string;
  title: string;
  ok: boolean;
  err: string;
  ts: number;
  reconnecting: boolean;
  retryCount: number;
}

export interface LyricsData {
  id?: number;
  track: string;
  artist: string;
  album: string;
  duration: number;
  instrumental: boolean;
  synced: string;
  plain: string;
}

export interface LrcLine {
  time: number; // seconds
  text: string;
}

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

export interface CoverData {
  artworkUrl: string;
  album: string;
  artist: string;
  track: string;
}

export type EqBandKey =
  | '60'
  | '170'
  | '310'
  | '600'
  | '1000'
  | '3000'
  | '6000'
  | '12000'
  | '14000'
  | '16000';

export interface EqState {
  on: boolean;
  auto: boolean;
  preamp: number; // 0..100 (50 = 0dB)
  bands: Record<EqBandKey, number>; // 0..100 (50 = 0dB)
}

export type ThemeId = 'classic' | 'amber' | 'cobalt';
export type VisMode = 'spectrum' | 'osc' | 'off';
export type DirectoryMode = 'cn' | 'fav' | 'tags' | 'countries' | 'search' | 'featured';
export type CnFilter = 'all' | 'music' | 'spoken';
export type StageViewMode = 'auto' | 'lyrics' | 'cover';
export type SortMode = 'hot' | 'name' | 'bitrate';
export type PlaybackStatus = 'STOPPED' | 'CONNECTING' | 'PLAYING' | 'PAUSED' | 'RECONNECTING' | 'ERROR';

export interface AudioUiPrefs {
  volume: number; // 0..100
  balance: number; // -100..100
  muted: boolean;
  eq: EqState;
  theme: ThemeId;
  visMode: VisMode;
  visFall: number; // 40..200, spectrum fall speed（表现力）
  syncEnabled: boolean; // true = buffer-lag aligned, false = immediate
  eqOpen: boolean;
  plOpen: boolean;
  compactMode: boolean;
}

export interface DesktopEnv {
  isElectron: boolean;
  platform: string;
  version?: string;
}

declare global {
  interface Window {
    desktopEnv?: DesktopEnv;
  }
}
