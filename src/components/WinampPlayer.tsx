import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  EqBandKey,
  EqState,
  PlaybackStatus,
  Station,
  ThemeId,
  VisMode,
} from '../types';
import { audioEngine } from '../audio/engine';
import { EQ_BANDS, EQ_PRESETS, formatTime, uk } from '../utils/station';

interface WinampPlayerProps {
  status: PlaybackStatus;
  currentStation: Station | null;
  displayTitle: string;
  displaySub: string;
  statusNote: string;
  elapsedSec: number;
  volume: number;
  balance: number;
  muted: boolean;
  eq: EqState;
  theme: ThemeId;
  visMode: VisMode;
  visFall: number;
  onVisFallChange: (v: number) => void;
  eqOpen: boolean;
  plOpen: boolean;
  playlist: Station[];
  tempStation: Station | null;
  selectedUrlKey: string;
  onSelectTrack: (urlKey: string) => void;
  onPlayTrack: (station: Station) => void;
  onRemoveTrack: (urlKey: string) => void;
  onMoveTrack: (urlKey: string, dir: -1 | 1) => void;
  onPrev: () => void;
  onNext: () => void;
  onTogglePlayPause: () => void;
  onStop: () => void;
  onVolumeChange: (v: number) => void;
  onBalanceChange: (b: number) => void;
  onToggleMute: () => void;
  onEqChange: (eq: EqState) => void;
  onCycleVisMode: () => void;
  onToggleEqOpen: () => void;
  onTogglePlOpen: () => void;
}

export const WinampPlayer: React.FC<WinampPlayerProps> = ({
  status,
  currentStation,
  displayTitle,
  displaySub,
  statusNote,
  elapsedSec,
  volume,
  balance,
  muted,
  eq,
  theme,
  visMode,
  visFall,
  onVisFallChange,
  eqOpen,
  plOpen,
  playlist,
  tempStation,
  selectedUrlKey,
  onSelectTrack,
  onPlayTrack,
  onRemoveTrack,
  onMoveTrack,
  onPrev,
  onNext,
  onTogglePlayPause,
  onStop,
  onVolumeChange,
  onBalanceChange,
  onToggleMute,
  onEqChange,
  onCycleVisMode,
  onToggleEqOpen,
  onTogglePlOpen,
}) => {
  const visCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const eqCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const marqueeBoxRef = useRef<HTMLDivElement | null>(null);
  const marqueeTextRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  // 60fps zero-copy spectrum/oscilloscope rendering; automatically pauses when window is hidden
  useEffect(() => {
    let disposed = false;
    let raf = 0;

    const paintOnce = () => {
      try {
        const c = visCanvasRef.current;
        if (c) {
          const ctx = c.getContext('2d');
          if (ctx) audioEngine.renderVisFrame(ctx, visMode, theme);
        }
      } catch {
        // keep rAF loop alive across transient frame errors
      }
    };

    const schedule = () => {
      if (disposed || raf !== 0 || document.hidden || visMode === 'off') return;
      raf = requestAnimationFrame(loop);
    };

    const loop = () => {
      raf = 0;
      if (disposed || document.hidden) return;
      paintOnce();
      const idle =
        (status === 'STOPPED' || status === 'PAUSED' || status === 'ERROR') &&
        !audioEngine.hasVisActivity();
      if (!idle) {
        raf = requestAnimationFrame(loop);
      }
    };

    const onVisChange = () => {
      if (document.hidden) {
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      } else {
        paintOnce();
        schedule();
      }
    };

    paintOnce();
    if (visMode !== 'off' && !document.hidden) {
      schedule();
    }
    document.addEventListener('visibilitychange', onVisChange);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisChange);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [visMode, theme, status]);

  // Draw EQ curve graph (113x19 authentic Winamp eqGraph canvas)
  useEffect(() => {
    const c = eqCanvasRef.current;
    if (!c || !eqOpen) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    const W = c.width;
    const H = c.height;
    ctx.fillStyle = '#07080b';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(0, Math.floor(H / 2), W, 1);

    const accent =
      theme === 'amber' ? '#f59e0b' : theme === 'cobalt' ? '#38bdf8' : '#23d18b';
    const pts = EQ_BANDS.map((b, idx) => {
      const val = eq.bands[b.key] ?? 50;
      const x = Math.round((idx / (EQ_BANDS.length - 1)) * (W - 6)) + 3;
      const y = Math.round(((100 - val) / 100) * (H - 4)) + 2;
      return { x, y };
    });

    ctx.strokeStyle = eq.on ? accent : '#5a5a66';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    pts.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();

    const py = Math.round(((100 - eq.preamp) / 100) * (H - 4)) + 2;
    ctx.fillStyle = eq.on ? '#e4e4e8' : '#5a5a66';
    ctx.fillRect(1, py - 1, 2, 2);
  }, [eq, eqOpen, theme]);

  const marqueeLabel = displaySub ? `${displayTitle}  ·  ${displaySub}` : displayTitle;
  useEffect(() => {
    const box = marqueeBoxRef.current;
    const txt = marqueeTextRef.current;
    if (!box || !txt) return;
    const diff = txt.scrollWidth - box.clientWidth;
    setOverflowPx(diff > 4 ? diff + 12 : 0);
  }, [marqueeLabel]);

  const activeKey = uk(currentStation);
  const combinedTracks: Array<{ station: Station; isTemp: boolean }> = [
    ...playlist.map((s) => ({ station: s, isTemp: false })),
    ...(tempStation ? [{ station: tempStation, isTemp: true }] : []),
  ];

  const handleBandChange = (key: EqBandKey, val: number) => {
    onEqChange({
      ...eq,
      bands: { ...eq.bands, [key]: val },
    });
  };

  const applyPreset = (presetId: string) => {
    const p = EQ_PRESETS[presetId];
    if (!p) return;
    onEqChange({
      ...eq,
      on: true,
      auto: false,
      preamp: p.preamp,
      bands: { ...p.bands },
    });
  };

  const bitrateDisplay = currentStation?.bitrate ? `${currentStation.bitrate}` : '—';
  const sampleRateKHz = audioEngine.getSampleRateKHz();
  const statusLabel =
    status === 'PLAYING'
      ? '播放中'
      : status === 'CONNECTING'
        ? '缓冲中'
        : status === 'RECONNECTING'
          ? '自愈重连'
          : status === 'ERROR'
            ? '连接失败'
            : status === 'PAUSED'
              ? '已暂停'
              : '待机';

  return (
    <div className="flex flex-col gap-1 w-full lg:w-[356px] xl:w-[344px] 2xl:w-[356px] shrink-0 select-none">
      {/* ============================================================
          MODULE 1: WINAMP MAIN PLAYER
         ============================================================ */}
      <section className="wa-bevel bg-[var(--wa-bg-surface)] flex flex-col">
        <div className="wa-titlebar-grad h-5 px-2 flex items-center justify-between border-b border-[var(--wa-bevel-dark)]">
          <div className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 bg-[var(--wa-accent)]" aria-hidden="true" />
            <span className="text-[10px] font-semibold tracking-wider text-[var(--wa-text-primary)]">
              WINAMP · 经典主控
            </span>
          </div>
          <span className="font-mono-tabular text-[10px] text-[var(--wa-text-secondary)]">
            {statusLabel}
          </span>
        </div>

        <div className="p-2.5 flex flex-col gap-2">
          <div className="grid grid-cols-[124px_1fr] gap-2">
            <div className="wa-bevel-in bg-[var(--wa-bg-recess)] p-1.5 flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span
                  className="text-[10px] font-mono-tabular font-semibold"
                  style={{
                    color:
                      status === 'PLAYING'
                        ? 'var(--wa-accent)'
                        : status === 'RECONNECTING'
                          ? '#f59e0b'
                          : status === 'ERROR'
                            ? '#f87171'
                            : 'var(--wa-text-secondary)',
                  }}
                >
                  {status === 'PLAYING'
                    ? '▶'
                    : status === 'PAUSED'
                      ? '❚❚'
                      : status === 'RECONNECTING'
                        ? '↻'
                        : status === 'ERROR'
                          ? '!'
                          : '■'}
                </span>
                <span className="font-mono-tabular text-[17px] leading-none font-bold tracking-wider text-[var(--wa-lcd-text)]">
                  {formatTime(elapsedSec)}
                </span>
              </div>

              <button
                type="button"
                onClick={onCycleVisMode}
                title={`切换频谱模式（当前：${visMode === 'spectrum' ? '柱状频谱' : visMode === 'osc' ? '示波器' : '关闭'}，点击切换）`}
                className="relative w-full block appearance-none p-0 border border-[#1a1a20] bg-[#050608] cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--wa-accent)]"
              >
                <canvas
                  ref={visCanvasRef}
                  width={76}
                  height={16}
                  className="w-full h-[26px] block"
                  style={{ imageRendering: 'pixelated' }}
                />
                {visMode === 'off' && (
                  <span className="absolute inset-0 flex items-center justify-center text-[10px] font-mono-tabular text-[var(--wa-text-secondary)] hover:text-[var(--wa-accent)] bg-black/55">
                    频谱已关 · 点此开启
                  </span>
                )}
              </button>
            </div>

            <div className="flex flex-col justify-between gap-1.5 min-w-0">
              <div
                ref={marqueeBoxRef}
                className="wa-bevel-in bg-[var(--wa-bg-recess)] px-2 py-1.5 overflow-hidden whitespace-nowrap"
                title={marqueeLabel}
              >
                <span
                  ref={marqueeTextRef}
                  className={`inline-block text-[13px] font-medium text-[var(--wa-lcd-text)] ${
                    overflowPx > 0 ? 'wa-marquee-active' : ''
                  }`}
                  style={
                    overflowPx > 0
                      ? ({ '--wa-marquee-dist': `-${overflowPx}px` } as React.CSSProperties)
                      : undefined
                  }
                >
                  {marqueeLabel || '准备就绪 · 双击右侧电台播放'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-1.5">
                <div className="wa-bevel-in bg-[var(--wa-bg-recess)] px-1.5 py-0.5 flex items-center gap-1.5 font-mono-tabular text-[11px]">
                  <span className="text-[var(--wa-lcd-text)] font-semibold">{bitrateDisplay}</span>
                  <span className="text-[var(--wa-text-secondary)] text-[10px]">kbps</span>
                  <span className="text-[#4a4a55]">·</span>
                  <span className="text-[var(--wa-lcd-text)] font-semibold">{sampleRateKHz}</span>
                  <span className="text-[var(--wa-text-secondary)] text-[10px]">kHz</span>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={onToggleEqOpen}
                    className={`wa-btn-surface px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold ${
                      eqOpen ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-secondary)]'
                    }`}
                    title="显示 / 隐藏 10段均衡器"
                  >
                    EQ
                  </button>
                  <button
                    type="button"
                    onClick={onTogglePlOpen}
                    className={`wa-btn-surface px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold ${
                      plOpen ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-secondary)]'
                    }`}
                    title="显示 / 隐藏 播放列表"
                  >
                    PL
                  </button>
                </div>
              </div>
            </div>
          </div>

          {statusNote && (
            <div className="text-[11px] px-1.5 py-0.5 bg-[var(--wa-bg-recess)] wa-bevel-in text-amber-400 truncate font-mono-tabular">
              {statusNote}
            </div>
          )}

          <div className="grid grid-cols-[1fr_92px] gap-2 items-center pt-0.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleMute}
                title={muted ? '取消静音' : '静音'}
                className="wa-btn-surface w-6 h-5 flex items-center justify-center text-[var(--wa-text-primary)] shrink-0"
              >
                {muted || volume === 0 ? <VolumeX className="w-3.5 h-3.5 text-amber-400" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={muted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                aria-label="音量"
                className="w-full h-1.5 accent-[var(--wa-accent)] cursor-pointer bg-[var(--wa-bg-recess)]"
              />
              <span className="font-mono-tabular text-[11px] text-[var(--wa-text-secondary)] w-7 text-right shrink-0">
                {muted ? '0%' : `${Math.round(volume)}%`}
              </span>
            </div>

            <div className="flex items-center gap-1.5" title={`声道平衡：${balance === 0 ? '居中' : balance < 0 ? `左 ${Math.abs(balance)}%` : `右 ${balance}%`}`}>
              <span className="font-mono-tabular text-[10px] text-[var(--wa-text-secondary)]">BAL</span>
              <input
                type="range"
                min={-100}
                max={100}
                value={balance}
                onChange={(e) => onBalanceChange(Number(e.target.value))}
                onDoubleClick={() => onBalanceChange(0)}
                aria-label="声道平衡"
                className="w-full h-1.5 accent-[var(--wa-accent)] cursor-pointer bg-[var(--wa-bg-recess)]"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 pt-0.5" title="表现力：频谱下落速度，越往右砸得越快（双击回默认 0.17s）">
            <span className="font-mono-tabular text-[10px] text-[var(--wa-text-secondary)] w-7 shrink-0">表现力</span>
            <input
              type="range"
              min={40}
              max={200}
              step={5}
              value={visFall}
              onChange={(e) => onVisFallChange(Number(e.target.value))}
              onDoubleClick={() => onVisFallChange(90)}
              aria-label="表现力（频谱下落速度）"
              className="w-full h-1.5 accent-[var(--wa-accent)] cursor-pointer bg-[var(--wa-bg-recess)]"
            />
            <span className="font-mono-tabular text-[11px] text-[var(--wa-text-secondary)] w-10 text-right shrink-0">
              {(15 / visFall).toFixed(2)}s
            </span>
          </div>

          <div className="flex items-center justify-between pt-0.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onPrev}
                title="播放列表上一台"
                className="wa-btn-surface w-8 h-6 flex items-center justify-center hover:text-[var(--wa-accent)]"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onTogglePlayPause}
                title={status === 'PLAYING' ? '暂停' : '播放'}
                className="wa-btn-surface w-9 h-6 flex items-center justify-center hover:text-[var(--wa-accent)]"
              >
                {status === 'PLAYING' ? (
                  <Pause className="w-3.5 h-3.5 text-[var(--wa-accent)]" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={onStop}
                title="停止"
                className="wa-btn-surface w-8 h-6 flex items-center justify-center hover:text-[var(--wa-accent)]"
              >
                <Square className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onNext}
                title="播放列表下一台"
                className="wa-btn-surface w-8 h-6 flex items-center justify-center hover:text-[var(--wa-accent)]"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="font-mono-tabular text-[10px] text-[var(--wa-text-secondary)] truncate max-w-[165px]">
              {currentStation ? currentStation.name : '未选择电台'}
            </div>
          </div>
        </div>
      </section>

      {/* ============================================================
          MODULE 2: 10-BAND GRAPHIC EQUALIZER
         ============================================================ */}
      {eqOpen && (
        <section className="wa-bevel bg-[var(--wa-bg-surface)] flex flex-col">
          <div className="wa-titlebar-grad h-5 px-2 flex items-center justify-between border-b border-[var(--wa-bevel-dark)]">
            <span className="text-[10px] font-semibold tracking-wider text-[var(--wa-text-primary)]">
              WINAMP EQUALIZER · 10段均衡器
            </span>
            <button
              type="button"
              onClick={onToggleEqOpen}
              className="text-[10px] text-[var(--wa-text-secondary)] hover:text-white px-1"
              title="收起均衡器"
            >
              —
            </button>
          </div>

          <div className="p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onEqChange({ ...eq, on: !eq.on })}
                  className={`wa-btn-surface px-2 py-0.5 text-[10px] font-mono-tabular font-semibold ${
                    eq.on ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-secondary)]'
                  }`}
                >
                  ON
                </button>
                <button
                  type="button"
                  onClick={() => onEqChange({ ...eq, auto: !eq.auto })}
                  className={`wa-btn-surface px-2 py-0.5 text-[10px] font-mono-tabular font-semibold ${
                    eq.auto ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-secondary)]'
                  }`}
                >
                  AUTO
                </button>
              </div>

              <canvas
                ref={eqCanvasRef}
                width={113}
                height={19}
                className="wa-bevel-in bg-[#07080b] shrink-0"
              />

              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) applyPreset(e.target.value);
                }}
                aria-label="均衡器预设"
                className="wa-btn-surface text-[10px] px-1.5 py-0.5 text-[var(--wa-text-primary)] bg-[var(--wa-bg-panel)] outline-none cursor-pointer"
              >
                <option value="" disabled>
                  预设…
                </option>
                {Object.entries(EQ_PRESETS).map(([id, p]) => (
                  <option key={id} value={id} className="bg-[#1b1b1f] text-[#e4e4e8]">
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-11 gap-1 pt-1 items-end">
              <div className="flex flex-col items-center gap-1 pr-1 border-r border-[var(--wa-bevel-dark)]">
                <div className="h-[68px] flex items-center justify-center">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={eq.preamp}
                    onChange={(e) => onEqChange({ ...eq, preamp: Number(e.target.value) })}
                    aria-label="前级增益"
                    className="w-[62px] -rotate-90 accent-[var(--wa-accent)] cursor-pointer"
                  />
                </div>
                <span className="font-mono-tabular text-[9px] text-[var(--wa-text-secondary)]">PRE</span>
              </div>

              {EQ_BANDS.map((b) => (
                <div key={b.key} className="flex flex-col items-center gap-1">
                  <div className="h-[68px] flex items-center justify-center">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={eq.bands[b.key] ?? 50}
                      onChange={(e) => handleBandChange(b.key, Number(e.target.value))}
                      onDoubleClick={() => handleBandChange(b.key, 50)}
                      aria-label={`${b.label} Hz`}
                      title={`${b.label}Hz（双击归零）`}
                      className="w-[62px] -rotate-90 accent-[var(--wa-accent)] cursor-pointer"
                    />
                  </div>
                  <span className="font-mono-tabular text-[9px] text-[var(--wa-text-secondary)]">
                    {b.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ============================================================
          MODULE 3: SINGLE-SOURCE PLAYLIST / FAVORITES
         ============================================================ */}
      {plOpen && (
        <section className="wa-bevel bg-[var(--wa-bg-surface)] flex flex-col flex-1 min-h-[210px]">
          <div className="wa-titlebar-grad h-5 px-2 flex items-center justify-between border-b border-[var(--wa-bevel-dark)]">
            <span className="text-[10px] font-semibold tracking-wider text-[var(--wa-text-primary)]">
              WINAMP PLAYLIST · 收藏列表 ({playlist.length})
            </span>
            <button
              type="button"
              onClick={onTogglePlOpen}
              className="text-[10px] text-[var(--wa-text-secondary)] hover:text-white px-1"
              title="收起播放列表"
            >
              —
            </button>
          </div>

          <div className="p-2 flex flex-col flex-1 min-h-0 gap-1.5">
            <div
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === 'Delete' || e.key === 'Backspace') && selectedUrlKey) {
                  e.preventDefault();
                  onRemoveTrack(selectedUrlKey);
                }
              }}
              className="wa-bevel-in bg-[#040507] flex-1 min-h-[160px] max-h-[260px] overflow-y-auto wa-scroll font-mono-tabular text-[12px] outline-none focus:ring-1 focus:ring-[var(--wa-accent-dim)]"
            >
              {combinedTracks.length === 0 ? (
                <div className="p-3 text-[11px] text-[var(--wa-text-secondary)] leading-relaxed">
                  收藏列表为空。在右侧电台列表点 <span className="text-[var(--wa-accent)] font-bold">+</span> 即可收藏；双击任意电台将临时载入这里播放。
                </div>
              ) : (
                combinedTracks.map(({ station, isTemp }, idx) => {
                  const k = uk(station);
                  const isPlayingThis = activeKey === k;
                  const isSelected = selectedUrlKey === k;
                  return (
                    <div
                      key={k + (isTemp ? '-tmp' : '')}
                      onClick={() => onSelectTrack(k)}
                      onDoubleClick={() => onPlayTrack(station)}
                      className={`group flex items-center gap-1.5 px-2 py-1 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[var(--wa-select-bg)] text-white'
                          : isPlayingThis
                            ? 'bg-[#0f241c] text-[var(--wa-accent)]'
                            : 'text-[var(--wa-lcd-text)] hover:bg-[#101815]'
                      }`}
                    >
                      <span className="text-[10px] text-[var(--wa-text-secondary)] w-4 shrink-0 text-right">
                        {isTemp ? '•' : `${idx + 1}.`}
                      </span>
                      <span className="flex-1 min-w-0 truncate">
                        {isPlayingThis && displayTitle !== station.name && displayTitle !== '准备就绪'
                          ? `${station.name} — ${displayTitle}`
                          : station.name}
                      </span>
                      {isTemp ? (
                        <span className="text-[10px] text-amber-400 shrink-0">临时</span>
                      ) : (
                        <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onMoveTrack(k, -1);
                            }}
                            title="上移"
                            className="p-0.5 hover:text-white text-[var(--wa-text-secondary)]"
                          >
                            <ChevronUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onMoveTrack(k, 1);
                            }}
                            title="下移"
                            className="p-0.5 hover:text-white text-[var(--wa-text-secondary)]"
                          >
                            <ChevronDown className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveTrack(k);
                        }}
                        title="从列表移除 (Delete)"
                        className="opacity-60 group-hover:opacity-100 hover:text-rose-400 p-0.5 shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between text-[10px] text-[var(--wa-text-secondary)] px-0.5">
              <span>双击播放 · Delete 删除选中</span>
              <span className="font-mono-tabular">
                {tempStation ? '含 1 条临时播单' : '单源同步'}
              </span>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
