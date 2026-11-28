import fs from 'node:fs';
import path from 'node:path';
import { classifyCategory, type CategoryId } from './category-rules.ts';

// 手动触发的全量目录梳理：只在用户点按钮时跑，结果落盘，日常只读本地文件。
// 支持通过 WINAMP_DATA_DIR 或 setDataDir() 指定数据目录（Electron 打包后写入 ~/Library/Application Support/...，避免 .app 只读及 OneDrive 卡顿）
let dataDir = process.env.WINAMP_DATA_DIR
  ? path.resolve(process.env.WINAMP_DATA_DIR)
  : path.resolve(process.cwd(), 'data');

function getPaths() {
  return {
    dir: dataDir,
    file: path.join(dataDir, 'directory.json'),
    tmp: path.join(dataDir, 'directory.tmp.json'),
    partial: path.join(dataDir, 'reclassify.partial.jsonl'),
    state: path.join(dataDir, 'reclassify.state.json'),
  };
}

export function setDataDir(dir: string) {
  if (!dir) return;
  dataDir = path.resolve(dir);
  cached = null;
  cachedMtime = 0;
}

const SERVERS = [
  'https://de1.api.radio-browser.info',
  'https://de2.api.radio-browser.info',
  'https://nl1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
];
const UA = 'WinampRadio/2.5 (manual reclassify)';
// 上游慢网络下大页会被截断（实测 2000 条 / 60s 只回 2MB 就断），小页 + 长超时才稳
const PAGE_SIZE = 1000;
const PAGE_DELAY_MS = 400; // 公益服务，别把上游打爆
const MAX_OFFSET = 200000;

export interface DirStation {
  id: string;
  name: string;
  url: string;
  tags: string[];
  country: string;
  cc: string;
  codec: string;
  bitrate: number;
  clicks: number;
  category: CategoryId;
}

export interface DirectoryData {
  generatedAt: string;
  total: number;
  counts: Record<CategoryId, number>;
  stations: DirStation[]; // 已按 clicks 降序
}

export interface DirectoryMeta {
  generatedAt: string;
  total: number;
  counts: Record<CategoryId, number>;
}

export interface ReclassifyStatus {
  running: boolean;
  phase: string;
  fetched: number;
  total: number;
  error: string;
  startedAt: string;
  finishedAt: string;
  counts: Record<CategoryId, number> | null;
  resumable?: boolean;
}

interface ResumeState {
  offset: number;
  fetched: number;
  total: number;
  startedAt: string;
  phase: string;
}

const emptyCounts = (): Record<CategoryId, number> => ({ music: 0, news: 0, story: 0, other: 0 });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let status: ReclassifyStatus = {
  running: false,
  phase: 'idle',
  fetched: 0,
  total: 0,
  error: '',
  startedAt: '',
  finishedAt: '',
  counts: null,
};
let cached: DirectoryData | null = null;
let cachedMtime = 0;

export function getReclassifyStatus(): ReclassifyStatus {
  const snap = { ...status };
  if (!snap.running && snap.phase === 'idle') {
    const r = readState();
    if (r) {
      snap.phase = '可继续梳理';
      snap.fetched = r.fetched;
      snap.total = r.total;
      snap.resumable = true;
    }
  }
  return snap;
}

function readState(): ResumeState | null {
  try {
    return JSON.parse(fs.readFileSync(getPaths().state, 'utf8')) as ResumeState;
  } catch {
    return null;
  }
}

function writeState(s: ResumeState) {
  const p = getPaths();
  fs.mkdirSync(p.dir, { recursive: true });
  fs.writeFileSync(p.state, JSON.stringify(s), 'utf8');
}

function clearProgress() {
  const p = getPaths();
  try { fs.unlinkSync(p.partial); } catch { /* ignore */ }
  try { fs.unlinkSync(p.state); } catch { /* ignore */ }
}

export function getDirectory(): DirectoryData | null {
  try {
    const p = getPaths();
    const st = fs.statSync(p.file);
    if (cached && st.mtimeMs === cachedMtime) return cached;
    const parsed = JSON.parse(fs.readFileSync(p.file, 'utf8')) as DirectoryData;
    if (!parsed || !Array.isArray(parsed.stations)) return null;
    cached = parsed;
    cachedMtime = st.mtimeMs;
    return cached;
  } catch {
    return null;
  }
}

export function getDirectoryMeta(): DirectoryMeta | null {
  const d = getDirectory();
  return d ? { generatedAt: d.generatedAt, total: d.total, counts: d.counts } : null;
}

// 分类页只给 Top N；本地目录按热度预排序，filter 后直接 slice
export function getCategoryStations(catId: string, limit = 500): DirStation[] {
  const d = getDirectory();
  if (!d || !catId) return [];
  const out: DirStation[] = [];
  const max = Math.min(500, Math.max(1, limit));
  for (const s of d.stations) {
    if (s.category === catId) {
      out.push(s);
      if (out.length >= max) break;
    }
  }
  return out;
}

// 搜索覆盖全量目录，不受 Top N 限制；命中结果本身已按热度排序
export function searchLocalStations(keyword: string, limit = 200): DirStation[] {
  const d = getDirectory();
  const q = keyword.trim().toLowerCase();
  if (!d || !q) return [];
  const out: DirStation[] = [];
  const max = Math.min(500, Math.max(1, limit));
  for (const s of d.stations) {
    const hit =
      s.name.toLowerCase().includes(q) ||
      s.tags.some((t) => t.toLowerCase().includes(q)) ||
      s.country.toLowerCase().includes(q);
    if (hit) {
      out.push(s);
      if (out.length >= max) break;
    }
  }
  return out;
}

export function getCountryStations(cc: string, limit = 500): DirStation[] {
  const d = getDirectory();
  const target = cc.trim().toUpperCase();
  if (!d || !target) return [];
  const out: DirStation[] = [];
  const max = Math.min(500, Math.max(1, limit));
  for (const s of d.stations) {
    if (s.cc.toUpperCase() === target) {
      out.push(s);
      if (out.length >= max) break;
    }
  }
  return out;
}

export function getLocalCountries(limit = 200): Array<{ name: string; cc: string; count: number }> {
  const d = getDirectory();
  if (!d) return [];
  const map = new Map<string, { name: string; cc: string; count: number }>();
  for (const s of d.stations) {
    const cc = (s.cc || '').trim().toUpperCase();
    if (!cc) continue;
    const existing = map.get(cc);
    if (existing) {
      existing.count += 1;
      if (!existing.name && s.country) existing.name = s.country;
    } else {
      map.set(cc, { name: s.country || cc, cc, count: 1 });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export function getTopLocalStations(limit = 120): DirStation[] {
  const d = getDirectory();
  if (!d) return [];
  return d.stations.slice(0, Math.min(500, Math.max(1, limit)));
}

type RawRow = Record<string, unknown>;
const str = (v: unknown): string => (v == null ? '' : String(v));
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function toStation(r: RawRow): DirStation | null {
  const url = str(r.url_resolved || r.url).trim();
  if (!/^https?:\/\//i.test(url)) return null;
  const codec = str(r.codec).toUpperCase();
  if (codec === 'HLS' || /\.m3u8(\?|$)/i.test(url)) return null;
  const name = str(r.name).trim();
  const tags = str(r.tags)
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 8);
  return {
    id: str(r.stationuuid),
    name,
    url,
    tags,
    country: str(r.country),
    cc: str(r.countrycode),
    codec,
    bitrate: num(r.bitrate),
    clicks: num(r.clickcount),
    category: classifyCategory({ name, tags }),
  };
}

async function fetchJson<T>(pathAndQuery: string, timeoutMs = 60000): Promise<T> {
  let lastErr: unknown = null;
  for (const base of SERVERS) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(base + pathAndQuery, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ctl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
    }
  }
  throw new Error(`全部镜像不可达: ${String(lastErr)}`);
}

async function runReclassify(resume: ResumeState | null) {
  const p = getPaths();
  try {
    const stats = await fetchJson<{ stations?: number }>('/json/stats');
    const total = num(stats.stations);
    status = { ...status, total, phase: resume ? '继续拉取电台目录' : '拉取全量电台' };

    const all: DirStation[] = [];
    const seen = new Set<string>();
    let startOffset = 0;
    fs.mkdirSync(p.dir, { recursive: true });

    if (resume) {
      try {
        const lines = fs.readFileSync(p.partial, 'utf8').split('\n').filter(Boolean);
        for (const line of lines) {
          try {
            const rows = JSON.parse(line) as DirStation[];
            if (!Array.isArray(rows)) continue;
            for (const s of rows) {
              const k = String(s.url || '').toLowerCase().replace(/\/+$/, '');
              if (k && !seen.has(k)) {
                seen.add(k);
                all.push({
                  ...s,
                  category: classifyCategory({ name: s.name, tags: s.tags || [] }),
                });
              }
            }
          } catch {
            // 仅跳过损坏的半截行，保留前面已落盘的完整页
          }
        }
      } catch {
        // partial 文件不可读
      }
      startOffset = all.length > 0 ? resume.offset : 0;
      status = { ...status, fetched: all.length };
    }

    for (let offset = startOffset; offset < MAX_OFFSET; offset += PAGE_SIZE) {
      const rows = await fetchJson<RawRow[]>(
        `/json/stations?limit=${PAGE_SIZE}&offset=${offset}&hidebroken=true`
      );
      if (!Array.isArray(rows) || rows.length === 0) break;

      const page: DirStation[] = [];
      for (const r of rows) {
        const s = toStation(r);
        if (!s) continue;
        const key = s.url.toLowerCase().replace(/\/+$/, '');
        if (!key || seen.has(key)) continue;
        seen.add(key);
        page.push(s);
        all.push(s);
      }
      // 每页立刻落盘；崩溃最多丢当前这一页
      fs.appendFileSync(p.partial, JSON.stringify(page) + '\n', 'utf8');
      writeState({
        offset: offset + PAGE_SIZE,
        fetched: all.length,
        total,
        startedAt: status.startedAt,
        phase: '拉取全量电台',
      });
      status = { ...status, fetched: all.length };
      if (rows.length < PAGE_SIZE) break;
      await sleep(PAGE_DELAY_MS);
    }

    status = { ...status, phase: '归类并写盘' };
    const counts = emptyCounts();
    for (const s of all) counts[s.category] += 1;
    all.sort((a, b) => (b.clicks || 0) - (a.clicks || 0));

    const data: DirectoryData = {
      generatedAt: new Date().toISOString(),
      total: all.length,
      counts,
      stations: all,
    };
    await fs.promises.writeFile(p.tmp, JSON.stringify(data), 'utf8');
    await fs.promises.rename(p.tmp, p.file); // 原子替换：旧目录在写完前一直可读
    clearProgress();
    cached = data;
    try {
      cachedMtime = fs.statSync(p.file).mtimeMs;
    } catch {
      cachedMtime = Date.now();
    }
    status = {
      ...status,
      running: false,
      phase: 'done',
      fetched: all.length,
      counts,
      error: '',
      resumable: false,
      finishedAt: new Date().toISOString(),
    };
  } catch (err) {
    // 保留 partial/state，下次点按钮自动续跑，不丢已拉的页
    status = {
      ...status,
      running: false,
      phase: 'error',
      error: err instanceof Error ? err.message : String(err),
      resumable: true,
      finishedAt: new Date().toISOString(),
    };
  }
}

export function startReclassify(reset = false): ReclassifyStatus {
  if (status.running) return { ...status };
  if (reset) {
    clearProgress();
  }
  const resume = reset ? null : readState();
  status = {
    running: true,
    phase: resume ? '继续拉取电台目录' : '连接电台目录',
    fetched: resume?.fetched ?? 0,
    total: resume?.total ?? 0,
    error: '',
    startedAt: resume?.startedAt || new Date().toISOString(),
    finishedAt: '',
    counts: null,
    resumable: false,
  };
  void runReclassify(resume);
  return { ...status };
}
