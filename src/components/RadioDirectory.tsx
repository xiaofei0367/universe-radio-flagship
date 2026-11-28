import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Download,
  Play,
  Plus,
  Radio,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Upload,
} from 'lucide-react';
import type {
  CategoryDef,
  CnFilter,
  CountryItem,
  DirectoryMode,
  DirectoryMeta,
  ReclassifyStatus,
  HealthMap,
  PlaybackStatus,
  SortMode,
  Station,
} from '../types';
import { classifyStationKind, qualityLabel, sortStationsList, uk } from '../utils/station';

interface RadioDirectoryProps {
  currentStation: Station | null;
  status: PlaybackStatus;
  mode: DirectoryMode;
  loading: boolean;
  error: string;
  stations: Station[];
  favorites: Station[];
  categories: CategoryDef[];
  countries: CountryItem[];
  activeCategory: CategoryDef | null;
  activeCountry: string;
  cnFilter: CnFilter;
  searchQuery: string;
  sortMode: SortMode;
  selectedStationKey: string;
  playingStationKey: string;
  health: HealthMap;
  favKeys: Set<string>;
  dirMeta: DirectoryMeta | null;
  reclassStatus: ReclassifyStatus | null;
  onReclassify: (reset?: boolean) => void;
  onModeChange: (m: DirectoryMode) => void;
  onCnFilterChange: (f: CnFilter) => void;
  onSearchQueryChange: (q: string) => void;
  onSubmitSearch: () => void;
  onSelectCategory: (cat: CategoryDef | null) => void;
  onSelectCountry: (cc: string) => void;
  onCycleSort: () => void;
  onStepStation: (dir: -1 | 1) => void;
  onRandomNext: () => void;
  onSelectStation: (key: string) => void;
  onPlayStation: (s: Station) => void;
  onToggleFavorite: (s: Station) => void;
  onImportFavorites: (file: File) => void;
  onExportFavorites: () => void;
}

const TABS: Array<{ id: DirectoryMode; label: string }> = [
  { id: 'fav', label: '收藏' },
  { id: 'tags', label: '分类' },
  { id: 'countries', label: '国家' },
];

const SORT_LABELS: Record<SortMode, string> = {
  hot: '热度',
  name: '台名',
  bitrate: '音质',
};

const CN_FILTERS: Array<{ id: CnFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'music', label: '纯音乐' },
  { id: 'spoken', label: '新闻评书' },
];

export const RadioDirectory: React.FC<RadioDirectoryProps> = ({
  currentStation,
  status,
  mode,
  loading,
  error,
  stations,
  favorites,
  categories,
  countries,
  activeCategory,
  activeCountry,
  cnFilter,
  searchQuery,
  sortMode,
  selectedStationKey,
  playingStationKey,
  health,
  favKeys,
  dirMeta,
  reclassStatus,
  onReclassify,
  onModeChange,
  onCnFilterChange,
  onSearchQueryChange,
  onSubmitSearch,
  onSelectCategory,
  onSelectCountry,
  onCycleSort,
  onStepStation,
  onRandomNext,
  onSelectStation,
  onPlayStation,
  onToggleFavorite,
  onImportFavorites,
  onExportFavorites,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [hostAvatarFailed, setHostAvatarFailed] = useState(false);

  useEffect(() => {
    setHostAvatarFailed(false);
  }, [currentStation?.url, currentStation?.favicon]);

  const showingDrillList =
    (mode === 'tags' && !activeCategory) || (mode === 'countries' && !activeCountry);

  const sortedStations = useMemo(() => {
    let base = mode === 'fav' ? [...favorites] : [...stations];
    if (mode === 'cn' && cnFilter !== 'all') {
      base = base.filter((s) => classifyStationKind(s) === cnFilter);
    }
    return sortStationsList(base, sortMode, health);
  }, [mode, favorites, stations, cnFilter, health, sortMode]);

  const currentIdx = useMemo(() => {
    if (!playingStationKey) return -1;
    return sortedStations.findIndex((s) => uk(s) === playingStationKey);
  }, [sortedStations, playingStationKey]);

  const countText = showingDrillList
    ? mode === 'tags'
      ? `${categories.length} 类`
      : `${countries.length} 国家`
    : currentIdx >= 0
      ? `${currentIdx + 1}/${sortedStations.length}`
      : `${sortedStations.length} 台`;

  const currentIsFav = currentStation ? favKeys.has(uk(currentStation)) : false;
  const hostMeta = currentStation
    ? [
        currentStation.country || currentStation.cc,
        currentStation.codec,
        qualityLabel(currentStation.bitrate),
        ...currentStation.tags.slice(0, 2),
      ]
        .filter((x) => Boolean(x) && x !== '—')
        .join(' · ')
    : '全球广播精选目录 · 双击即听';

  return (
    <aside className="w-full lg:w-[330px] xl:w-[328px] 2xl:w-[360px] shrink-0 flex flex-col gap-2 min-h-[420px] xl:min-h-0">
      <div className="wa-bevel bg-[var(--wa-bg-surface)] px-3 py-2.5 flex items-center gap-3 shrink-0">
        <div className="w-11 h-11 rounded-full wa-bevel-in bg-[#08090c] flex items-center justify-center overflow-hidden shrink-0">
          {currentStation?.favicon && !hostAvatarFailed ? (
            <img
              src={currentStation.favicon}
              alt={currentStation.name}
              referrerPolicy="no-referrer"
              onError={() => setHostAvatarFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <Radio className="w-5 h-5 text-[var(--wa-accent)]" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-semibold text-[var(--wa-text-primary)] truncate">
              {currentStation ? currentStation.name : '全球电台选集'}
            </span>
          </div>
          <div className="text-[11px] text-[var(--wa-text-secondary)] truncate mt-0.5">
            {hostMeta}
          </div>
        </div>

        <button
          type="button"
          disabled={!currentStation}
          onClick={() => currentStation && onToggleFavorite(currentStation)}
          className={`wa-btn-surface h-7 px-2.5 flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0 disabled:opacity-45 ${
            currentIsFav ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-primary)] hover:text-white'
          }`}
        >
          {currentIsFav ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          <span>{currentIsFav ? '已收藏' : '收藏'}</span>
        </button>
      </div>

      <div className="wa-bevel bg-[var(--wa-bg-surface)] flex flex-col xl:flex-1 xl:min-h-0">
        <div className="wa-titlebar-grad h-7 px-2.5 flex items-center justify-between border-b border-[var(--wa-bevel-dark)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] font-semibold text-[var(--wa-text-primary)] truncate">
              电台选集目录
            </span>
            <span className="font-mono-tabular text-[11px] text-[var(--wa-accent)] shrink-0">
              ({loading ? '…' : countText})
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onStepStation(-1)}
              title="目录上一台"
              className="wa-btn-surface w-6 h-5 flex items-center justify-center hover:text-[var(--wa-accent)]"
            >
              <SkipBack className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onStepStation(1)}
              title="目录下一台"
              className="wa-btn-surface w-6 h-5 flex items-center justify-center hover:text-[var(--wa-accent)]"
            >
              <SkipForward className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={onRandomNext}
              title="同类型随机换台（音乐台只随机音乐，自动避开新闻评书与失效台）"
              className="wa-btn-surface px-1.5 h-5 flex items-center gap-1 text-[10px] text-[var(--wa-accent)] hover:text-white whitespace-nowrap"
            >
              <Shuffle className="w-2.5 h-2.5" />
              <span>随机</span>
            </button>
            <button
              type="button"
              onClick={onCycleSort}
              title={`当前排序：${SORT_LABELS[sortMode]}（点击切换）`}
              className={`wa-btn-surface px-1.5 h-5 flex items-center gap-1 text-[10px] whitespace-nowrap ${
                sortMode !== 'hot' ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-primary)]'
              }`}
            >
              <ArrowUpDown className="w-2.5 h-2.5" />
              <span>{SORT_LABELS[sortMode]}</span>
            </button>
          </div>
        </div>

        <div className="p-2 flex flex-col flex-1 xl:min-h-0 gap-2">
          <div className="flex items-center gap-1 flex-wrap">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onModeChange(t.id)}
                className={`px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  mode === t.id
                    ? 'wa-bevel-in bg-[var(--wa-select-bg)] text-white'
                    : 'wa-btn-surface text-[var(--wa-text-primary)] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}

            {mode === 'fav' && (
              <div className="flex items-center gap-1 ml-auto">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onImportFavorites(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="导入 JSON 收藏"
                  className="wa-btn-surface px-1.5 py-1 flex items-center gap-1 text-[11px] whitespace-nowrap"
                >
                  <Upload className="w-3 h-3" />
                  <span>导入</span>
                </button>
                <button
                  type="button"
                  onClick={onExportFavorites}
                  title="导出 JSON 收藏"
                  className="wa-btn-surface px-1.5 py-1 flex items-center gap-1 text-[11px] whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  <span>导出</span>
                </button>
              </div>
            )}
          </div>

          {mode === 'tags' && !activeCategory && (
            <div className="flex items-center flex-wrap gap-1.5 px-0.5">
              <button
                type="button"
                onClick={() => onReclassify(false)}
                disabled={Boolean(reclassStatus?.running)}
                title="从 Radio Browser 拉取全量电台并重新归类，结果存到本地"
                className="wa-btn-surface px-2 py-1 text-[11px] whitespace-nowrap disabled:opacity-50"
              >
                {reclassStatus?.running ? '梳理中…' : reclassStatus?.resumable ? '继续梳理' : '重新梳理目录'}
              </button>
              {reclassStatus?.resumable && !reclassStatus?.running && (
                <button
                  type="button"
                  onClick={() => onReclassify(true)}
                  title="放弃断点，从第 1 页重头拉取全量目录"
                  className="wa-btn-surface px-2 py-1 text-[11px] text-[var(--wa-text-secondary)] hover:text-white whitespace-nowrap"
                >
                  重头梳理
                </button>
              )}
              <span className="text-[10px] text-[var(--wa-text-secondary)] font-sans">
                {dirMeta
                  ? `上次 ${new Date(dirMeta.generatedAt).toLocaleString('zh-CN')} · 共 ${dirMeta.total.toLocaleString()} 台`
                  : '尚未梳理，点一次生成全量目录'}
              </span>
              {reclassStatus?.running && (
                <span className="text-[10px] text-amber-400 font-mono-tabular">
                  {reclassStatus.phase} {reclassStatus.fetched}/{reclassStatus.total || '?'}
                </span>
              )}
              {reclassStatus?.error && (
                <span className="text-[10px] text-red-400 truncate">{reclassStatus.error}</span>
              )}
            </div>
          )}

          {mode === 'cn' && (
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] text-[var(--wa-text-secondary)] whitespace-nowrap">
                频道筛选
              </span>
              <div className="flex items-center gap-1">
                {CN_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => onCnFilterChange(f.id)}
                    className={`px-2 py-0.5 text-[11px] whitespace-nowrap transition-colors ${
                      cnFilter === f.id
                        ? 'wa-bevel-in bg-[var(--wa-select-bg)] text-white'
                        : 'wa-btn-surface text-[var(--wa-text-secondary)] hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex xl:hidden items-center gap-1.5">
            <div className="flex-1 flex items-center wa-bevel-in bg-[var(--wa-bg-recess)] px-2 h-7">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onSubmitSearch();
                }}
                placeholder="搜全球电台名…"
                className="w-full bg-transparent text-[12px] text-[var(--wa-lcd-text)] placeholder-[#5a5a66] outline-none"
              />
            </div>
            <button
              type="button"
              onClick={onSubmitSearch}
              className="wa-btn-surface px-2.5 h-7 flex items-center gap-1 text-[12px] whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>

          {((mode === 'tags' && activeCategory) || (mode === 'countries' && activeCountry) || error) && (
            <div className="flex items-center justify-between text-[11px] text-[var(--wa-text-secondary)] px-0.5">
              {mode === 'tags' && activeCategory && (
                <button
                  type="button"
                  onClick={() => onSelectCategory(null)}
                  className="text-[var(--wa-accent)] hover:underline truncate"
                >
                  ← 全部分类 ({activeCategory.label})
                </button>
              )}
              {mode === 'countries' && activeCountry && (
                <button
                  type="button"
                  onClick={() => onSelectCountry('')}
                  className="text-[var(--wa-accent)] hover:underline truncate"
                >
                  ← 全部国家 ({activeCountry})
                </button>
              )}
              {error && <span className="text-amber-400 truncate">降级精选 · {error}</span>}
            </div>
          )}

          <div className="wa-bevel-in bg-[#040507] min-h-[280px] max-h-[460px] xl:min-h-0 xl:max-h-none flex-1 overflow-y-auto wa-scroll font-mono-tabular text-[12px]">
            {loading ? (
              <div className="p-2 flex flex-col gap-1.5">
                {Array.from({ length: 10 }).map((_, i) => (
                  <div key={i} className="h-7 bg-[#101216] animate-pulse" />
                ))}
              </div>
            ) : mode === 'tags' && !activeCategory ? (
              categories.map((cat) => (
                <div
                  key={cat.id}
                  onClick={() => onSelectCategory(cat)}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 cursor-pointer text-[var(--wa-lcd-text)] hover:bg-[#10231c] border-b border-white/[0.04] transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-[var(--wa-text-primary)] truncate font-sans">
                      {cat.label}
                    </div>
                    <div className="text-[11px] text-[var(--wa-text-secondary)] truncate font-sans mt-0.5">
                      {cat.desc}
                    </div>
                  </div>
                  <span className="text-[11px] font-sans shrink-0 text-[var(--wa-accent)]">
                    {cat.count === undefined ? '—' : `${cat.count.toLocaleString()} 台`}
                  </span>
                </div>
              ))
            ) : mode === 'countries' && !activeCountry ? (
              countries.map((c) => (
                <div
                  key={c.cc}
                  onClick={() => onSelectCountry(c.cc)}
                  className="flex items-center justify-between px-2.5 py-1.5 cursor-pointer text-[var(--wa-lcd-text)] hover:bg-[#10231c] border-b border-white/[0.03]"
                >
                  <span className="truncate">
                    {c.name} <span className="text-[var(--wa-text-secondary)]">({c.cc})</span>
                  </span>
                  <span className="text-[11px] text-[var(--wa-text-secondary)] shrink-0">
                    {c.count} 台
                  </span>
                </div>
              ))
            ) : sortedStations.length === 0 ? (
              <div className="p-4 text-[12px] text-[var(--wa-text-secondary)] leading-relaxed font-sans">
                {mode === 'search' ? (
                  <p>
                    未找到「{searchQuery}」相关电台，请尝试更简短的中文词（如「音乐」「经典」「新闻」）或英文关键词（如「Jazz」「Rock」）。
                  </p>
                ) : mode === 'fav' ? (
                  <p>收藏列表为空，点击任意电台右侧 + 号即可收藏，或导入已有 JSON 备份。</p>
                ) : (
                  <p>当前列表暂无可用电台。</p>
                )}
              </div>
            ) : (
              sortedStations.map((s) => {
                const k = uk(s);
                const isSelected = selectedStationKey === k;
                const isPlaying = playingStationKey === k;
                const isFav = favKeys.has(k);
                const h = health[k];
                const metaText = qualityLabel(s.bitrate) !== '—' ? qualityLabel(s.bitrate) : s.cc || '';

                return (
                  <div
                    key={s.id || k}
                    onClick={() => onSelectStation(k)}
                    onDoubleClick={() => onPlayStation(s)}
                    title={`${s.name}\n${[s.country, s.codec, s.bitrate ? `${s.bitrate}kbps` : ''].filter(Boolean).join(' · ')}\n双击立即播放`}
                    className={`flex items-center gap-2 px-2 py-1.5 cursor-pointer border-b border-white/[0.03] transition-colors ${
                      isPlaying
                        ? 'bg-[#0f241c] text-[var(--wa-accent)]'
                        : isSelected
                          ? 'bg-[var(--wa-select-bg)] text-white'
                          : 'text-[var(--wa-lcd-text)] hover:bg-[#10231c]'
                    }`}
                  >
                    <span
                      className={`w-3.5 text-center shrink-0 text-[11px] ${
                        isPlaying && status === 'PLAYING'
                          ? 'text-[var(--wa-accent)]'
                          : h?.s === 'good'
                            ? 'text-[var(--wa-accent)]'
                            : h?.s === 'fail'
                              ? 'text-rose-400'
                              : 'text-transparent'
                      }`}
                      title={
                        h?.s === 'good'
                          ? '可稳定连接且实时播报歌名'
                          : h?.s === 'fail'
                            ? `多次连接失败 (${h.f}次)`
                            : ''
                      }
                    >
                      {isPlaying && status === 'PLAYING'
                        ? '▶'
                        : h?.s === 'good'
                          ? '★'
                          : h?.s === 'fail'
                            ? '⚠'
                            : '·'}
                    </span>

                    <span className={`flex-1 min-w-0 truncate ${h?.s === 'fail' ? 'opacity-55' : ''}`}>
                      {s.name || '(未命名电台)'}
                    </span>

                    {metaText && (
                      <span
                        className={`text-[11px] shrink-0 ${
                          isSelected ? 'text-blue-200' : 'text-[var(--wa-text-secondary)]'
                        }`}
                      >
                        {metaText}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayStation(s);
                      }}
                      onDoubleClick={(e) => e.stopPropagation()}
                      title="立即播放此电台"
                      className="w-6 h-5 flex items-center justify-center shrink-0 border border-transparent text-[var(--wa-text-secondary)] hover:text-[var(--wa-accent)] hover:border-[var(--wa-accent-dim)] transition-colors"
                    >
                      <Play className="w-3 h-3" />
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(s);
                      }}
                      onDoubleClick={(e) => e.stopPropagation()}
                      title={isFav ? '取消收藏' : '加入收藏'}
                      className={`w-6 h-5 flex items-center justify-center shrink-0 border transition-colors ${
                        isFav
                          ? 'border-[var(--wa-accent-dim)] text-[var(--wa-accent)] bg-[#0f241c]'
                          : 'border-transparent text-[var(--wa-text-secondary)] hover:text-white hover:border-[#4a4a55]'
                      }`}
                    >
                      {isFav ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </aside>
  );
};
