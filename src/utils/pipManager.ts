import { audioEngine } from '../audio/engine';
import type { PlaybackStatus, ThemeId, VisMode } from '../types';

export interface PipStateSnapshot {
  status: PlaybackStatus;
  title: string;
  sub: string;
  theme: ThemeId;
  visMode: VisMode;
}

export interface PipCallbacks {
  getSnapshot: () => PipStateSnapshot;
  onPrev: () => void;
  onNext: () => void;
  onTogglePlayPause: () => void;
  onClosed: () => void;
}

interface DocumentPictureInPictureApi {
  requestWindow(opts?: { width?: number; height?: number }): Promise<Window>;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPictureApi;
  }
}

export class PipController {
  private docPipWin: Window | null = null;
  private docPipRaf = 0;

  private fallbackVideo: HTMLVideoElement | null = null;
  private fallbackCanvas: HTMLCanvasElement | null = null;
  private fallbackRaf = 0;

  private callbacks: PipCallbacks | null = null;

  isActive(): boolean {
    return Boolean(this.docPipWin && !this.docPipWin.closed) || Boolean(document.pictureInPictureElement);
  }

  async open(callbacks: PipCallbacks): Promise<{ ok: boolean; error?: string }> {
    this.callbacks = callbacks;
    if (this.isActive()) {
      this.close();
      return { ok: true };
    }

    // Path 1: Document Picture-in-Picture API (Chrome / Edge / Electron Chromium)
    if (window.documentPictureInPicture) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 368,
          height: 92,
        });
        this.mountDocumentPip(pipWin);
        return { ok: true };
      } catch {
        // Fall through to Video PiP fallback if Document PiP fails
      }
    }

    // Path 2: Canvas captureStream + Video Picture-in-Picture fallback
    return this.openVideoPipFallback();
  }

  private mountDocumentPip(pipWin: Window) {
    this.docPipWin = pipWin;
    const doc = pipWin.document;
    doc.title = '80后怀旧网络收音机 · 曲目浮窗';
    doc.body.style.cssText =
      'margin:0;padding:0;background:#101014;color:#e4e4e8;font-family:"Microsoft YaHei","Segoe UI",sans-serif;overflow:hidden;user-select:none;';

    const wrap = doc.createElement('div');
    wrap.style.cssText =
      'display:flex;align-items:center;gap:10px;height:100vh;padding:0 10px;background:#1e1e24;border:1px solid #3c3c44;box-sizing:border-box;';

    const visCanvas = doc.createElement('canvas');
    visCanvas.width = 76;
    visCanvas.height = 16;
    visCanvas.style.cssText =
      'width:84px;height:24px;background:#050608;border:1px solid #07070a;image-rendering:pixelated;flex:none;';

    const textCol = doc.createElement('div');
    textCol.style.cssText = 'flex:1;min-width:0;';

    const titleEl = doc.createElement('div');
    titleEl.style.cssText =
      'font-size:14px;font-weight:600;color:#23d18b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';

    const subEl = doc.createElement('div');
    subEl.style.cssText =
      'font-size:11px;color:#9a9aa4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;';

    textCol.append(titleEl, subEl);

    const btnCol = doc.createElement('div');
    btnCol.style.cssText = 'display:flex;gap:4px;flex:none;';

    const mkBtn = (label: string, onClick: () => void) => {
      const b = doc.createElement('button');
      b.textContent = label;
      b.style.cssText =
        'width:24px;height:24px;background:#2a2a32;color:#e4e4e8;border:1px solid #4a4a55;cursor:pointer;font-size:11px;padding:0;';
      b.addEventListener('click', onClick);
      return b;
    };

    const prevBtn = mkBtn('⏮', () => this.callbacks?.onPrev());
    const playBtn = mkBtn('▶', () => this.callbacks?.onTogglePlayPause());
    const nextBtn = mkBtn('⏭', () => this.callbacks?.onNext());
    btnCol.append(prevBtn, playBtn, nextBtn);

    wrap.append(visCanvas, textCol, btnCol);
    doc.body.appendChild(wrap);

    const visCtx = visCanvas.getContext('2d');
    const renderLoop = () => {
      if (!this.docPipWin || this.docPipWin.closed || !this.callbacks) return;
      const snap = this.callbacks.getSnapshot();
      titleEl.textContent = snap.title || '未在播放';
      subEl.textContent = snap.sub || '待机';
      playBtn.textContent = snap.status === 'PLAYING' ? '❚❚' : '▶';
      const accent =
        snap.theme === 'amber' ? '#fbbf24' : snap.theme === 'cobalt' ? '#7dd3fc' : '#23d18b';
      titleEl.style.color = accent;

      if (visCtx) {
        audioEngine.renderVisFrame(visCtx, snap.visMode, snap.theme);
      }
      this.docPipRaf = pipWin.requestAnimationFrame(renderLoop);
    };
    this.docPipRaf = pipWin.requestAnimationFrame(renderLoop);

    let closedNotified = false;
    pipWin.addEventListener('pagehide', () => {
      this.cleanupDocPip();
      if (!closedNotified) {
        closedNotified = true;
        this.callbacks?.onClosed();
      }
    });
  }

  private async openVideoPipFallback(): Promise<{ ok: boolean; error?: string }> {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 380;
      canvas.height = 96;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { ok: false, error: '浏览器不支持 Canvas 画中画' };

      const visBuf = document.createElement('canvas');
      visBuf.width = 76;
      visBuf.height = 16;
      const visCtx = visBuf.getContext('2d');

      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;';
      document.body.appendChild(video);

      const stream = canvas.captureStream(30);
      video.srcObject = stream;

      this.fallbackCanvas = canvas;
      this.fallbackVideo = video;

      const drawFrame = () => {
        if (!this.fallbackCanvas || !this.callbacks) return;
        const snap = this.callbacks.getSnapshot();
        const accent =
          snap.theme === 'amber' ? '#fbbf24' : snap.theme === 'cobalt' ? '#7dd3fc' : '#23d18b';

        ctx.fillStyle = '#18181e';
        ctx.fillRect(0, 0, 380, 96);
        ctx.strokeStyle = '#3e3e48';
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, 378, 94);

        if (visCtx) {
          audioEngine.renderVisFrame(visCtx, snap.visMode, snap.theme);
          ctx.imageSmoothingEnabled = false;
          ctx.fillStyle = '#050608';
          ctx.fillRect(14, 24, 114, 48);
          ctx.drawImage(visBuf, 16, 26, 110, 44);
        }

        ctx.fillStyle = accent;
        ctx.font = '600 18px "Microsoft YaHei", sans-serif';
        const title = snap.title.length > 16 ? snap.title.slice(0, 15) + '…' : snap.title;
        ctx.fillText(title || '未在播放', 142, 42);

        ctx.fillStyle = '#a0a0aa';
        ctx.font = '13px "Microsoft YaHei", sans-serif';
        const sub = snap.sub.length > 22 ? snap.sub.slice(0, 21) + '…' : snap.sub;
        ctx.fillText(sub || '待机中', 142, 68);

        this.fallbackRaf = requestAnimationFrame(drawFrame);
      };
      this.fallbackRaf = requestAnimationFrame(drawFrame);

      await video.play();
      if (!video.requestPictureInPicture) {
        this.cleanupFallbackPip();
        return { ok: false, error: '当前浏览器环境不支持画中画浮窗' };
      }

      video.addEventListener('leavepictureinpicture', () => {
        this.cleanupFallbackPip();
        this.callbacks?.onClosed();
      });

      await video.requestPictureInPicture();
      return { ok: true };
    } catch (err) {
      this.cleanupFallbackPip();
      return {
        ok: false,
        error: err instanceof Error ? err.message : '浏览器拦截了画中画浮窗',
      };
    }
  }

  private cleanupDocPip() {
    if (this.docPipRaf && this.docPipWin) {
      try {
        this.docPipWin.cancelAnimationFrame(this.docPipRaf);
      } catch {
        // ignore
      }
    }
    this.docPipRaf = 0;
    if (this.docPipWin && !this.docPipWin.closed) {
      try {
        this.docPipWin.close();
      } catch {
        // ignore
      }
    }
    this.docPipWin = null;
  }

  private cleanupFallbackPip() {
    if (this.fallbackRaf) {
      cancelAnimationFrame(this.fallbackRaf);
      this.fallbackRaf = 0;
    }
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    }
    if (this.fallbackVideo) {
      try {
        const mediaStream = this.fallbackVideo.srcObject as MediaStream | null;
        if (mediaStream && typeof mediaStream.getTracks === 'function') {
          for (const track of mediaStream.getTracks()) {
            track.stop();
          }
        }
        this.fallbackVideo.pause();
        this.fallbackVideo.srcObject = null;
        this.fallbackVideo.remove();
      } catch {
        // ignore
      }
      this.fallbackVideo = null;
    }
    this.fallbackCanvas = null;
  }

  close() {
    this.cleanupDocPip();
    this.cleanupFallbackPip();
  }
}

export const pipController = new PipController();
