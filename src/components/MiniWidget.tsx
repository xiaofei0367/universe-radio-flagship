import React, { useEffect, useRef } from 'react';
import { Pause, PictureInPicture2, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { audioEngine } from '../audio/engine';
import type { PlaybackStatus, Station, ThemeId, VisMode } from '../types';

interface MiniWidgetProps {
  visible: boolean;
  pipActive: boolean;
  status: PlaybackStatus;
  currentStation: Station | null;
  displayTitle: string;
  displaySub: string;
  theme: ThemeId;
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
  theme,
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
  }, [visible, visMode, theme, status]);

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
    <div className="fixed bottom-4 right-4 z-50 w-[368px] max-w-[calc(100vw-2rem)] wa-bevel bg-[var(--wa-bg-surface)] shadow-2xl">
      <div className="wa-titlebar-grad h-5 px-2 flex items-center justify-between border-b border-[var(--wa-bevel-dark)]">
        <span className="text-[10px] font-semibold tracking-wider text-[var(--wa-text-primary)]">
          迷你曲目挂件
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenPip}
            title="弹出浏览器独立置顶画中画浮窗"
            className={`text-[10px] px-1 flex items-center gap-1 ${
              pipActive ? 'text-[var(--wa-accent)]' : 'text-[var(--wa-text-secondary)] hover:text-white'
            }`}
          >
            <PictureInPicture2 className="w-3 h-3" />
            <span>{pipActive ? '浮窗已开' : '浮窗'}</span>
          </button>
          <button
            type="button"
            onClick={onCloseMini}
            title="收起迷你挂件"
            className="text-[var(--wa-text-secondary)] hover:text-white p-0.5"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="p-2.5 flex items-center gap-2.5">
        <div className="wa-bevel-in bg-[#050608] p-0.5 shrink-0">
          <canvas
            ref={miniCanvasRef}
            width={76}
            height={16}
            className="w-[84px] h-[22px] block"
            style={{ imageRendering: 'pixelated' }}
          />
        </div>

        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-medium text-[var(--wa-text-primary)] truncate" title={titleText}>
            {titleText}
          </div>
          <div className="text-[11px] text-[var(--wa-text-secondary)] truncate" title={subText}>
            {subText}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onPrev}
            title="上一台"
            className="wa-btn-surface w-6 h-6 flex items-center justify-center hover:text-[var(--wa-accent)]"
          >
            <SkipBack className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onTogglePlayPause}
            title={status === 'PLAYING' ? '暂停' : '播放'}
            className="wa-btn-surface w-6 h-6 flex items-center justify-center hover:text-[var(--wa-accent)]"
          >
            {status === 'PLAYING' ? (
              <Pause className="w-3 h-3 text-[var(--wa-accent)]" />
            ) : (
              <Play className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            title="下一台"
            className="wa-btn-surface w-6 h-6 flex items-center justify-center hover:text-[var(--wa-accent)]"
          >
            <SkipForward className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
};
