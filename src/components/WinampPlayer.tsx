import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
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

  // Compute deterministic dial needle angle (-42deg to +42deg) from station URL
  const dialNeedleDeg = useMemo(() => {
    if (!currentStation?.url) return -28;
    let hash = 0;
    for (let i = 0; i < currentStation.url.length; i += 1) {
      hash = (hash * 31 + currentStation.url.charCodeAt(i)) % 1000;
    }
    return -40 + (hash / 1000) * 80;
  }, [currentStation?.url]);

  // 60fps spectrum/oscilloscope rendering; pauses automatically when hidden
  useEffect(() => {
    let disposed = false;
    let raf = 0;

    const paintOnce = () => {
      try {
        const c = visCanvasRef.current;
        if (c) {
          const ctx = c.getContext('2d');
          if (ctx) audioEngine.renderVisFrame(ctx, visMode);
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
  }, [visMode, status]);

  // Draw EQ curve graph in Aurora Teal & Brass
  useEffect(() => {
    const c = eqCanvasRef.current;
    if (!c || !eqOpen) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    const W = c.width;
    const H = c.height;
    ctx.fillStyle = '#070c19';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(212, 180, 117, 0.22)';
    ctx.fillRect(0, Math.floor(H / 2), W, 1);

    const pts = EQ_BANDS.map((b, idx) => {
      const val = eq.bands[b.key] ?? 50;
      const x = Math.round((idx / (EQ_BANDS.length - 1)) * (W - 6)) + 3;
      const y = Math.round(((100 - val) / 100) * (H - 4)) + 2;
      return { x, y };
    });

    ctx.strokeStyle = eq.on ? '#2ee6b8' : '#5b6782';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    pts.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();

    const py = Math.round(((100 - eq.preamp) / 100) * (H - 4)) + 2;
    ctx.fillStyle = eq.on ? '#ff9f2e' : '#5b6782';
    ctx.fillRect(1, py - 1, 3, 3);
  }, [eq, eqOpen]);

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
  const isPlaying = status === 'PLAYING';
  const isWarm = isPlaying || status === 'CONNECTING' || status === 'RECONNECTING';

  const statusLabel =
    status === 'PLAYING'
      ? '直播调谐中'
      : status === 'CONNECTING'
        ? '载波缓冲'
        : status === 'RECONNECTING'
          ? '自愈重连'
          : status === 'ERROR'
            ? '信号中断'
            : status === 'PAUSED'
              ? '已静音暂停'
              : '电子管待机';

  return (
    <div className="flex flex-col gap-3 w-full lg:w-[368px] xl:w-[356px] 2xl:w-[372px] shrink-0 select-none">
      {/* ============================================================
          MODULE 1: COSMIC VACUUM-TUBE TUNER DECK
         ============================================================ */}
      <section className="cr-chassis rounded-2xl p-3.5 flex flex-col gap-3">
        {/* Top Hardware Header */}
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            {/* Miniature Vacuum Tube Filament Indicator */}
            <span
              aria-hidden="true"
              className={`w-2.5 h-3.5 rounded-t-full rounded-b-[2px] border border-[var(--cr-brass-border-hi)] flex items-end justify-center p-[2px] bg-[#070b16] transition-all ${
                isWarm ? 'cr-tube-active shadow-[0_0_10px_rgba(255,159,46,0.6)]' : ''
              }`}
            >
              <span
                className={`w-full h-1.5 rounded-t-full transition-colors ${
                  isWarm ? 'bg-[var(--cr-amber)]' : 'bg-[#354059]'
                }`}
              />
            </span>
            <h2 className="font-display text-[13px] font-semibold tracking-wide text-[var(--cr-text-primary)]">
              电子管调谐主机
            </h2>
          </div>

          <span
            className={`font-mono-tabular text-[11px] font-medium ${
              status === 'PLAYING'
                ? 'text-[var(--cr-teal)]'
                : status === 'RECONNECTING' || status === 'CONNECTING'
                  ? 'text-[var(--cr-amber)]'
                  : status === 'ERROR'
                    ? 'text-rose-400'
                    : 'text-[var(--cr-text-secondary)]'
            }`}
          >
            {statusLabel}
          </span>
        </div>

        {/* Arched Dial Glass Window */}
        <div className="cr-glass-well rounded-xl p-3 flex flex-col gap-2.5 relative overflow-hidden">
          {/* Subtle Arched Scale & Sweeping Brass Needle Backdrop */}
          <svg
            viewBox="0 0 280 54"
            className="w-full h-11 block opacity-90 pointer-events-none select-none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="dialArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#2ee6b8" stopOpacity="0.5" />
                <stop offset="50%" stopColor="#d4b475" stopOpacity="0.65" />
                <stop offset="100%" stopColor="#ff9f2e" stopOpacity="0.55" />
              </linearGradient>
            </defs>
            {/* Outer & Inner Brass Orbital Arcs */}
            <path
              d="M 24 50 A 118 92 0 0 1 256 50"
              fill="none"
              stroke="url(#dialArcGrad)"
              strokeWidth="1.2"
            />
            <path
              d="M 48 50 A 94 72 0 0 1 232 50"
              fill="none"
              stroke="rgba(212, 180, 117, 0.16)"
              strokeWidth="1"
              strokeDasharray="2 4"
            />
            {/* Frequency Tick Marks */}
            {Array.from({ length: 13 }).map((_, idx) => {
              const angleDeg = -54 + idx * 9;
              const rad = ((angleDeg - 90) * Math.PI) / 180;
              const cx = 140;
              const cy = 96;
              const r1 = 84;
              const r2 = idx % 3 === 0 ? 91 : 88;
              return (
                <line
                  key={idx}
                  x1={cx + r1 * Math.cos(rad)}
                  y1={cy + r1 * Math.sin(rad)}
                  x2={cx + r2 * Math.cos(rad)}
                  y2={cy + r2 * Math.sin(rad)}
                  stroke={idx % 3 === 0 ? '#d4b475' : 'rgba(212,180,117,0.42)'}
                  strokeWidth={idx % 3 === 0 ? '1.3' : '0.8'}
                />
              );
            })}
            {/* Sweeping Warm Amber Dial Needle */}
            <g
              style={{
                transformOrigin: '140px 96px',
                transform: `rotate(${dialNeedleDeg}deg)`,
                transition: 'transform 650ms cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            >
              <line
                x1="140"
                y1="96"
                x2="140"
                y2="14"
                stroke={isWarm ? '#ff9f2e' : '#8d9ab3'}
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </g>
            {/* Center Saturn / Pivot Accent */}
            <circle cx="140" cy="49" r="3" fill="#d4b475" opacity="0.85" />
          </svg>

          {/* Clock & Quality Readout Row inside Dial Glass */}
          <div className="flex items-center justify-between gap-3 pt-0.5">
            <div className="flex items-baseline gap-2">
              <span
                className="text-[11px] font-mono-tabular font-semibold"
                style={{
                  color:
                    status === 'PLAYING'
                      ? 'var(--cr-teal)'
                      : isWarm
                        ? 'var(--cr-amber)'
                        : status === 'ERROR'
                          ? '#f87171'
                          : 'var(--cr-text-secondary)',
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
              <span className="font-mono-tabular text-[22px] leading-none font-bold tracking-wider text-[var(--cr-amber-bright)]">
                {formatTime(elapsedSec)}
              </span>
            </div>

            <div className="font-mono-tabular text-[11px] text-[var(--cr-text-secondary)]">
              <span className="text-[var(--cr-text-primary)] font-medium">{bitrateDisplay}</span> kbps
              <span className="mx-1.5 text-[var(--cr-text-muted)]">·</span>
              <span className="text-[var(--cr-text-primary)] font-medium">{sampleRateKHz}</span> kHz
            </div>
          </div>

          {/* Dedicated Full-Width 19-Band Spectrum / Oscilloscope Analyzer */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[10px] font-medium tracking-wide text-[var(--cr-brass)]">
                实时频谱仪
              </span>
              <button
                type="button"
                onClick={onCycleVisMode}
                title="点击切换频谱显示模式（19柱频谱 / 示波器 / 关闭）"
                className="text-[10px] font-mono-tabular text-[var(--cr-text-secondary)] hover:text-[var(--cr-teal)] transition-colors cursor-pointer"
              >
                {visMode === 'spectrum' ? '19柱频谱 · 切换' : visMode === 'osc' ? '示波器 · 切换' : '已关闭 · 开启'}
              </button>
            </div>
            <button
              type="button"
              onClick={onCycleVisMode}
              title={`切换频谱模式（当前：${visMode === 'spectrum' ? '19柱频谱' : visMode === 'osc' ? '示波器' : '已关闭'}，点击切换）`}
              className="relative w-full block rounded-lg overflow-hidden border border-[var(--cr-brass-border)] bg-[#050914] p-1.5 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--cr-amber)]"
            >
              <canvas
                ref={visCanvasRef}
                width={76}
                height={16}
                className="w-full h-[46px] block"
                style={{ imageRendering: 'pixelated' }}
              />
              {visMode === 'off' && (
                <span className="absolute inset-0 flex items-center justify-center text-[11px] font-mono-tabular text-[var(--cr-text-secondary)] hover:text-[var(--cr-teal)] bg-[#050914]/90">
                  频谱仪已关闭 · 点击开启
                </span>
              )}
            </button>
          </div>

          {/* Marquee Track Display */}
          <div
            ref={marqueeBoxRef}
            className="rounded-lg bg-[#040812] border border-white/[0.06] px-2.5 py-1.5 overflow-hidden whitespace-nowrap"
            title={marqueeLabel}
          >
            <span
              ref={marqueeTextRef}
              className={`inline-block text-[13px] font-medium text-[var(--cr-amber-bright)] ${
                overflowPx > 0 ? 'wa-marquee-active' : ''
              }`}
              style={
                overflowPx > 0
                  ? ({ '--wa-marquee-dist': `-${overflowPx}px` } as React.CSSProperties)
                  : undefined
              }
            >
              {marqueeLabel || '电子管已预热 · 双击右侧电台开始调频'}
            </span>
          </div>

          {statusNote && (
            <div className="text-[11px] px-2.5 py-1 rounded-md bg-[rgba(255,159,46,0.08)] border border-[rgba(255,159,46,0.25)] text-[var(--cr-amber-bright)] truncate font-mono-tabular">
              {statusNote}
            </div>
          )}
        </div>

        {/* Transport Deck & Module Toggles */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onPrev}
              title="播放列表上一台"
              className="cr-hw-btn w-8 h-8 rounded-lg flex items-center justify-center text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)]"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onTogglePlayPause}
              title={isPlaying ? '暂停' : '播放'}
              className={`w-10 h-8 rounded-lg flex items-center justify-center transition-all ${
                isPlaying
                  ? 'cr-hw-btn-amber text-[var(--cr-amber-bright)]'
                  : 'cr-hw-btn text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)]'
              }`}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onStop}
              title="停止"
              className="cr-hw-btn w-8 h-8 rounded-lg flex items-center justify-center text-[var(--cr-text-primary)] hover:text-rose-300"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onNext}
              title="播放列表下一台"
              className="cr-hw-btn w-8 h-8 rounded-lg flex items-center justify-center text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)]"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleEqOpen}
              className={`cr-hw-btn px-2.5 h-8 rounded-lg text-[11px] font-medium whitespace-nowrap ${
                eqOpen
                  ? 'text-[var(--cr-teal)] border-[rgba(46,230,184,0.38)]'
                  : 'text-[var(--cr-text-secondary)]'
              }`}
              title="展开 / 收起 10段均衡器"
            >
              均衡器
            </button>
            <button
              type="button"
              onClick={onTogglePlOpen}
              className={`cr-hw-btn px-2.5 h-8 rounded-lg text-[11px] font-medium whitespace-nowrap ${
                plOpen
                  ? 'text-[var(--cr-amber-bright)] border-[var(--cr-brass-border-hi)]'
                  : 'text-[var(--cr-text-secondary)]'
              }`}
              title="展开 / 收起 收藏播单"
            >
              播单 ({playlist.length})
            </button>
          </div>
        </div>

        {/* Precision Champagne-Brass Sliders */}
        <div className="flex flex-col gap-2 pt-1 border-t border-[var(--cr-hairline)]">
          <div className="grid grid-cols-[1fr_98px] gap-3 items-center">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleMute}
                title={muted ? '取消静音' : '静音'}
                className="cr-hw-btn w-7 h-6 rounded-md flex items-center justify-center text-[var(--cr-text-primary)] shrink-0"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-3.5 h-3.5 text-[var(--cr-amber)]" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-[var(--cr-brass)]" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={muted ? 0 : volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                aria-label="音量"
                className="cr-slider w-full"
              />
              <span className="font-mono-tabular text-[11px] text-[var(--cr-text-secondary)] w-8 text-right shrink-0">
                {muted ? '0%' : `${Math.round(volume)}%`}
              </span>
            </div>

            <div
              className="flex items-center gap-1.5"
              title={`声道平衡：${balance === 0 ? '居中' : balance < 0 ? `左 ${Math.abs(balance)}%` : `右 ${balance}%`}（双击居中）`}
            >
              <span className="font-mono-tabular text-[10px] text-[var(--cr-text-secondary)]">平衡</span>
              <input
                type="range"
                min={-100}
                max={100}
                value={balance}
                onChange={(e) => onBalanceChange(Number(e.target.value))}
                onDoubleClick={() => onBalanceChange(0)}
                aria-label="声道平衡"
                className="cr-slider w-full"
              />
            </div>
          </div>

          <div
            className="flex items-center gap-2"
            title="频谱回落速度（双击恢复默认 0.17s）"
          >
            <span className="text-[11px] text-[var(--cr-text-secondary)] w-10 shrink-0">表现力</span>
            <input
              type="range"
              min={40}
              max={200}
              step={5}
              value={visFall}
              onChange={(e) => onVisFallChange(Number(e.target.value))}
              onDoubleClick={() => onVisFallChange(90)}
              aria-label="表现力（频谱下落速度）"
              className="cr-slider w-full"
            />
            <span className="font-mono-tabular text-[11px] text-[var(--cr-text-secondary)] w-10 text-right shrink-0">
              {(15 / visFall).toFixed(2)}s
            </span>
          </div>
        </div>
      </section>

      {/* ============================================================
          MODULE 2: 10-BAND STUDIO CONSOLE EQUALIZER
         ============================================================ */}
      {eqOpen && (
        <section className="cr-chassis rounded-2xl p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--cr-brass)]" />
              <h2 className="font-display text-[12px] font-semibold tracking-wide text-[var(--cr-text-primary)]">
                10段均衡器
              </h2>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onEqChange({ ...eq, on: !eq.on })}
                className={`cr-hw-btn px-2 py-0.5 rounded-md text-[10px] font-mono-tabular font-semibold ${
                  eq.on
                    ? 'text-[var(--cr-teal)] border-[rgba(46,230,184,0.4)]'
                    : 'text-[var(--cr-text-secondary)]'
                }`}
              >
                {eq.on ? '已开启' : '已旁通'}
              </button>
              <button
                type="button"
                onClick={() => onEqChange({ ...eq, auto: !eq.auto })}
                className={`cr-hw-btn px-2 py-0.5 rounded-md text-[10px] font-mono-tabular font-semibold ${
                  eq.auto
                    ? 'text-[var(--cr-amber-bright)] border-[var(--cr-brass-border-hi)]'
                    : 'text-[var(--cr-text-secondary)]'
                }`}
                title="根据电台类型自动匹配最佳 EQ 曲线"
              >
                自动
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <canvas
              ref={eqCanvasRef}
              width={148}
              height={24}
              className="cr-glass-well rounded-md shrink-0"
            />

            <select
              value=""
              onChange={(e) => {
                if (e.target.value) applyPreset(e.target.value);
              }}
              aria-label="均衡器预设"
              className="cr-hw-btn flex-1 rounded-md text-[11px] px-2 py-1 text-[var(--cr-text-primary)] bg-[#172033] outline-none cursor-pointer"
            >
              <option value="" disabled>
                选择音效预设…
              </option>
              {Object.entries(EQ_PRESETS).map(([id, p]) => (
                <option key={id} value={id} className="bg-[#141c2d] text-[#eef2f8]">
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-11 gap-1 pt-1 items-end">
            <div className="flex flex-col items-center gap-1 pr-1 border-r border-[var(--cr-hairline)]">
              <div className="h-[68px] flex items-center justify-center">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={eq.preamp}
                  onChange={(e) => onEqChange({ ...eq, preamp: Number(e.target.value) })}
                  aria-label="前级增益"
                  className="cr-fader w-[62px] -rotate-90"
                />
              </div>
              <span className="font-mono-tabular text-[9px] text-[var(--cr-brass)]">前级</span>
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
                    className="cr-fader w-[62px] -rotate-90"
                  />
                </div>
                <span className="font-mono-tabular text-[9px] text-[var(--cr-text-secondary)]">
                  {b.label}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ============================================================
          MODULE 3: FAVORITES & TEMP QUEUE
         ============================================================ */}
      {plOpen && (
        <section className="cr-chassis rounded-2xl p-3.5 flex flex-col flex-1 min-h-[200px] gap-2">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h2 className="font-display text-[12px] font-semibold tracking-wide text-[var(--cr-text-primary)]">
              收藏播单
            </h2>
            <span className="font-mono-tabular text-[11px] text-[var(--cr-brass)]">
              {playlist.length} 台{tempStation ? ' · 含临时' : ''}
            </span>
          </div>

          <div
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Delete' || e.key === 'Backspace') && selectedUrlKey) {
                e.preventDefault();
                onRemoveTrack(selectedUrlKey);
              }
            }}
            className="cr-glass-well rounded-xl flex-1 min-h-[150px] max-h-[250px] overflow-y-auto wa-scroll text-[12px] outline-none focus:border-[var(--cr-brass-border-hi)]"
          >
            {combinedTracks.length === 0 ? (
              <div className="p-3.5 text-[12px] text-[var(--cr-text-secondary)] leading-relaxed">
                播单暂无收藏。在右侧电台目录点击 <span className="text-[var(--cr-amber-bright)] font-semibold">+</span> 即可收入这里；双击任意电台将临时载入播放。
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
                    className={`group flex items-center gap-2 px-2.5 py-1.5 cursor-pointer border-b border-white/[0.04] transition-colors ${
                      isSelected
                        ? 'bg-[var(--cr-bg-selected)] text-white'
                        : isPlayingThis
                          ? 'bg-[rgba(255,159,46,0.11)] text-[var(--cr-amber-bright)]'
                          : 'text-[var(--cr-text-primary)] hover:bg-[var(--cr-bg-hover)]'
                    }`}
                  >
                    <span className="font-mono-tabular text-[10px] text-[var(--cr-text-secondary)] w-4 shrink-0 text-right">
                      {isTemp ? '•' : `${idx + 1}.`}
                    </span>
                    <span className="flex-1 min-w-0 truncate">
                      {isPlayingThis && displayTitle !== station.name && displayTitle !== '准备就绪'
                        ? `${station.name} — ${displayTitle}`
                        : station.name}
                    </span>
                    {isTemp ? (
                      <span className="text-[10px] text-[var(--cr-amber)] shrink-0">临时</span>
                    ) : (
                      <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onMoveTrack(k, -1);
                          }}
                          title="上移"
                          className="p-0.5 hover:text-white text-[var(--cr-text-secondary)]"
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
                          className="p-0.5 hover:text-white text-[var(--cr-text-secondary)]"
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
                      title="移除 (Delete)"
                      className="opacity-55 group-hover:opacity-100 hover:text-rose-400 p-0.5 shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between text-[11px] text-[var(--cr-text-muted)] px-0.5">
            <span>双击播放 · Delete 删除选中</span>
            <span>点击标题旁按钮可收起面板</span>
          </div>
        </section>
      )}
    </div>
  );
};
