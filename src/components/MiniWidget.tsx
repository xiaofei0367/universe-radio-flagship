import React, { useEffect, useRef } from 'react';
import { Pause, PictureInPicture2, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { audioEngine } from '../audio/engine';
import type { PlaybackStatus, Station, VisMode } from '../types';

interface MiniWidgetProps {
  visible: boolean;
  pipActive: boolean;
  status: PlaybackStatus;
  currentStation: Station | null;
  displayTitle: string;
  displaySub: string;
  visMode: VisMode;
  onPrev: () => void;
  onNext: () => void;
  onTogglePlayPause: () => void;
  onCloseMini: () => void;
  onOpenPip: () => void;
}

export const MiniWidget: React.FC<MiniWidgetProps> = ({
  visible,
  pipActive,
  status,
  currentStation,
  displayTitle,
  displaySub,
  visMode,
  onPrev,
  onNext,
  onTogglePlayPause,
  onCloseMini,
  onOpenPip,
}) => {
  const miniCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!visible) return;
    let disposed = false;
    let raf = 0;

    const paintOnce = () => {
      try {
        const c = miniCanvasRef.current;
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
  }, [visible, visMode, status]);

  if (!visible) return null;

  const titleText =
    status === 'PLAYING' && displayTitle
      ? displayTitle
      : currentStation?.name || '未在播放';
  const subText =
    status === 'PLAYING'
      ? [displaySub, currentStation?.name].filter(Boolean).join(' · ') || '正在播放'
      : status === 'RECONNECTING'
        ? '断流自愈重连中…'
        : status === 'ERROR'
          ? '连接失败 · 请点重连'
          : '待机 · 点主窗电台开始收听';

  return (
    <div className="fixed bottom-4 right-4 z-50 w-[376px] max-w-[calc(100vw-2rem)] cr-chassis rounded-2xl p-3 shadow-[0_20px_50px_rgba(0,0,0,0.85)]">
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--cr-hairline)]">
        <span className="font-display text-[11px] font-semibold tracking-wide text-[var(--cr-brass)]">
          宇宙电台 · 迷你挂件
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenPip}
            title="弹出浏览器独立置顶画中画浮窗"
            className={`text-[11px] px-1.5 py-0.5 rounded-md flex items-center gap-1 transition-colors ${
              pipActive
                ? 'text-[var(--cr-teal)]'
                : 'text-[var(--cr-text-secondary)] hover:text-white'
            }`}
          >
            <PictureInPicture2 className="w-3 h-3" />
            <span>{pipActive ? '浮窗已开' : '浮窗'}</span>
          </button>
          <button
            type="button"
            onClick={onCloseMini}
            title="收起迷你挂件"
            className="text-[var(--cr-text-secondary)] hover:text-white p-0.5 rounded-md"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        <div className="cr-glass-well rounded-lg p-1 shrink-0">
          <canvas
            ref={miniCanvasRef}
            width={76}
            height={16}
            className="w-[84px] h-[22px] block"
            style={{ imageRendering: 'pixelated' }}
          />
        </div>

        <div className="flex-1 min-w-0">
          <div
            className="text-[13px] font-medium text-[var(--cr-amber-bright)] truncate"
            title={titleText}
          >
            {titleText}
          </div>
          <div className="text-[11px] text-[var(--cr-text-secondary)] truncate" title={subText}>
            {subText}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onPrev}
            title="上一台"
            className="cr-hw-btn rounded-md w-7 h-7 flex items-center justify-center text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)]"
          >
            <SkipBack className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onTogglePlayPause}
            title={status === 'PLAYING' ? '暂停' : '播放'}
            className="cr-hw-btn rounded-md w-7 h-7 flex items-center justify-center text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)]"
          >
            {status === 'PLAYING' ? (
              <Pause className="w-3 h-3 text-[var(--cr-amber-bright)]" />
            ) : (
              <Play className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            title="下一台"
            className="cr-hw-btn rounded-md w-7 h-7 flex items-center justify-center text-[var(--cr-text-primary)] hover:text-[var(--cr-amber-bright)]"
          >
            <SkipForward className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
};
