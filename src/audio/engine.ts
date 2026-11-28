import type { EqState, PlaybackStatus, Station, VisMode } from '../types';
import { EQ_BANDS, streamProxyUrl } from '../utils/station';

export interface AudioEnergy {
  intensity: number;
  low: number;
  mid: number;
  high: number;
  src: 'freq' | 'time' | 'none';
}

interface RemoteVisFrame {
  g: number;
  t: number;
  b: number[];
  w: number[];
}

class RadioAudioEngine {
  private audio: HTMLAudioElement;
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private preampNode: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private volumeNode: GainNode | null = null;
  private balanceNode: StereoPannerNode | null = null;
  private analyser: AnalyserNode | null = null;

  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private timeBuf: Uint8Array<ArrayBuffer> | null = null;

  // v2.3: Winamp 2 经典 19 柱（3px 柱 + 1px 缝），原版混合频率轴
  private readonly BARS = 19;
  private readonly SAMPLES = 76;
  private readonly SAMPLES_PER_BAR = 4;
  private readonly VIS_PITCH = 4; // 3px 柱 + 1px 缝 = 76px
  private readonly VIS_BAR_W = 3;
  private readonly ANALYSIS_INTERVAL_MS = 12;
  private saTargets = new Float32Array(19);
  private saDisplay = new Float32Array(19);
  private saPeaks = new Float32Array(19);
  private saPeakHold = new Float32Array(19);
  private saPeakVel = new Float32Array(19);
  private lastAnalysisTs = 0;
  private lastRenderTs = 0;
  private visFall = 90;

  private currentStation: Station | null = null;
  private status: PlaybackStatus = 'STOPPED';
  private volume = 80;
  private balance = 0;
  private muted = false;
  private eqState: EqState | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private readonly MAX_RECONNECT_ATTEMPTS = 6;
  private playGen = 0;
  private shouldPlay = false;
  private lastResumeAttemptTs = 0;
  private cachedUEndKey = '';
  private cachedUEnd = 1;
  private bgCanvas: HTMLCanvasElement | null = null;
  private listeners = new Set<() => void>();

  private visEs: EventSource | null = null;
  private remoteVisFrames: RemoteVisFrame[] = [];
  private remoteGen = -1;
  private remoteBaseTimeOffset: number | null = null;
  private localSignalFrames = 0;
  private localSignalConfirmed = false;

  constructor() {
    this.audio = new Audio();
    this.audio.preload = 'none';
    this.audio.setAttribute('playsinline', 'true');

    const onStreamFlowing = () => {
      this.ensureGraph();
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    };

    this.audio.addEventListener('loadeddata', onStreamFlowing);
    this.audio.addEventListener('canplay', onStreamFlowing);
    this.audio.addEventListener('playing', () => {
      this.reconnectAttempt = 0;
      this.clearReconnect();
      onStreamFlowing();
      this.setStatus('PLAYING');
    });
    this.audio.addEventListener('timeupdate', () => {
      if (
        this.shouldPlay &&
        !this.audio.paused &&
        !this.audio.ended &&
        this.audio.readyState >= 2 &&
        this.status !== 'PLAYING'
      ) {
        this.reconnectAttempt = 0;
        this.clearReconnect();
        onStreamFlowing();
        this.setStatus('PLAYING');
      }
    });
    this.audio.addEventListener('waiting', () => {
      if (this.status === 'PLAYING') this.setStatus('CONNECTING');
    });
    this.audio.addEventListener('pause', () => {
      if (this.status !== 'STOPPED' && this.status !== 'RECONNECTING' && !this.shouldPlay) {
        this.setStatus('PAUSED');
      }
    });
    this.audio.addEventListener('error', () => {
      if (this.currentStation && this.shouldPlay) {
        this.scheduleClientReconnect();
      }
    });
    this.audio.addEventListener('ended', () => {
      if (this.currentStation && this.shouldPlay) {
        this.scheduleClientReconnect();
      }
    });

    if (typeof window !== 'undefined') {
      const unlockAudio = () => {
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx
            .resume()
            .then(() => {
              this.applyVolumeToNodes();
            })
            .catch(() => {});
        }
        if (
          this.shouldPlay &&
          this.currentStation &&
          this.audio.paused &&
          this.status !== 'CONNECTING' &&
          this.status !== 'RECONNECTING' &&
          this.status !== 'ERROR' &&
          Boolean(this.audio.getAttribute('src'))
        ) {
          this.audio.play().catch(() => {});
        }
      };
      window.addEventListener('pointerdown', unlockAudio, { passive: true });
      window.addEventListener('touchstart', unlockAudio, { passive: true });
      window.addEventListener('click', unlockAudio, { passive: true });
      window.addEventListener('keydown', unlockAudio, { passive: true });
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  private setStatus(s: PlaybackStatus) {
    if (this.status === s) return;
    this.status = s;
    this.emit();
  }

  private clearReconnect() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleClientReconnect() {
    if (!this.currentStation || !this.shouldPlay) return;
    this.clearReconnect();
    if (this.reconnectAttempt >= this.MAX_RECONNECT_ATTEMPTS) {
      this.shouldPlay = false;
      this.setStatus('ERROR');
      return;
    }
    this.reconnectAttempt += 1;
    this.setStatus('RECONNECTING');
    const delay = Math.min(1500 * this.reconnectAttempt, 15000);
    const target = this.currentStation;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shouldPlay || !this.currentStation || this.currentStation.url !== target.url) return;
      this.startAudioElement(target);
    }, delay);
  }

  private ensureGraph() {
    if (this.ctx && this.ctx.state !== 'closed') {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (!this.analyser && this.source) {
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 1024;
        this.analyser.minDecibels = -95;
        this.analyser.maxDecibels = -25;
        this.analyser.smoothingTimeConstant = 0.05;
        this.freqBuf = new Uint8Array(this.analyser.frequencyBinCount);
        this.timeBuf = new Uint8Array(this.analyser.fftSize);
        const tailSource: AudioNode = this.balanceNode || this.preampNode || this.source;
        tailSource.connect(this.analyser);
        this.analyser.connect(this.volumeNode || this.ctx.destination);
      }
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;

    this.ctx = new AC();
    this.ctx.addEventListener('statechange', () => {
      if (this.ctx?.state === 'running') {
        this.applyVolumeToNodes();
        this.applyBalanceToNodes();
        if (this.eqState) this.applyEqToNodes(this.eqState);
      }
    });

    if (!this.source) {
      this.source = this.ctx.createMediaElementSource(this.audio);
    }
    this.preampNode = this.ctx.createGain();

    this.filters = EQ_BANDS.map((b, i) => {
      const f = this.ctx!.createBiquadFilter();
      f.type = i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = b.freq;
      f.Q.value = 1.4;
      f.gain.value = 0;
      return f;
    });

    this.volumeNode = this.ctx.createGain();
    this.balanceNode = this.ctx.createStereoPanner();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.minDecibels = -95;
    this.analyser.maxDecibels = -25;
    this.analyser.smoothingTimeConstant = 0.05;

    let prev: AudioNode = this.source;
    prev.connect(this.preampNode);
    prev = this.preampNode;
    for (const f of this.filters) {
      prev.connect(f);
      prev = f;
    }
    prev.connect(this.balanceNode);
    this.balanceNode.connect(this.analyser);
    this.analyser.connect(this.volumeNode);
    this.volumeNode.connect(this.ctx.destination);

    this.freqBuf = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeBuf = new Uint8Array(this.analyser.fftSize);

    this.audio.muted = false;
    this.audio.volume = 1;
    const v = this.muted ? 0 : this.volume / 100;
    this.volumeNode.gain.value = v;

    this.applyVolumeToNodes();
    this.applyBalanceToNodes();
    if (this.eqState) this.applyEqToNodes(this.eqState);

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private openVisStream() {
    if (typeof EventSource === 'undefined' || this.localSignalConfirmed) return;
    if (this.visEs) {
      if (this.visEs.readyState !== EventSource.CLOSED) return;
      this.closeVisStream();
    }
    try {
      const es = new EventSource('/api/vis-events');
      this.visEs = es;
      es.onmessage = (ev) => {
        try {
          const frame = JSON.parse(ev.data) as Partial<RemoteVisFrame>;
          if (
            typeof frame.g !== 'number' ||
            typeof frame.t !== 'number' ||
            !Array.isArray(frame.b)
          ) {
            return;
          }
          if (frame.g < this.remoteGen) return;
          if (frame.g > this.remoteGen) {
            this.remoteGen = frame.g;
            this.remoteVisFrames = [];
            this.remoteBaseTimeOffset = null;
          }
          this.remoteVisFrames.push({
            g: frame.g,
            t: frame.t,
            b: frame.b,
            w: Array.isArray(frame.w) ? frame.w : [],
          });
          if (this.remoteVisFrames.length > 480) {
            this.remoteVisFrames.splice(0, this.remoteVisFrames.length - 480);
          }
        } catch {
          // ignore malformed vis frame
        }
      };
      es.onerror = () => {
        if (this.visEs === es && !this.shouldPlay) {
          this.closeVisStream();
        }
      };
    } catch {
      // ignore EventSource errors
    }
  }

  private closeVisStream() {
    if (this.visEs) {
      try {
        this.visEs.close();
      } catch {
        // ignore
      }
      this.visEs = null;
    }
    this.remoteVisFrames = [];
    this.remoteBaseTimeOffset = null;
  }

  private getAlignedRemoteFrame(): RemoteVisFrame | null {
    const frames = this.remoteVisFrames;
    if (frames.length === 0) return null;

    const rawCur = this.getElapsedSeconds();
    if (this.remoteBaseTimeOffset === null && rawCur > 0) {
      const latestT = frames[frames.length - 1].t;
      this.remoteBaseTimeOffset = rawCur - latestT > 5 ? rawCur - frames[0].t : 0;
    }
    const targetSec = Math.max(0, rawCur - (this.remoteBaseTimeOffset || 0));

    // Prune stale frames older than 3s behind playback cursor
    while (frames.length > 2 && frames[1].t < targetSec - 3) {
      frames.shift();
    }

    if (targetSec <= frames[0].t) {
      return frames[0];
    }
    const last = frames[frames.length - 1];
    if (targetSec >= last.t) {
      return targetSec - last.t > 2.2 ? null : last;
    }

    let lo = 0;
    let hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t < targetSec) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(frames[lo - 1].t - targetSec) <= Math.abs(frames[lo].t - targetSec)) {
      return frames[lo - 1];
    }
    return frames[lo];
  }

  private startAudioElement(station: Station) {
    const gen = ++this.playGen;
    this.ensureGraph();
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.remoteGen = -1;
    this.remoteVisFrames = [];
    this.remoteBaseTimeOffset = null;
    this.localSignalFrames = 0;
    this.localSignalConfirmed = false;
    this.openVisStream();

    this.audio.muted = false;
    const proxyUrl = `${streamProxyUrl(station)}&_t=${Date.now()}`;
    this.audio.src = proxyUrl;
    this.audio.play().catch((err: unknown) => {
      if (gen !== this.playGen || !this.shouldPlay || this.currentStation?.url !== station.url) return;
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        this.shouldPlay = false;
        this.closeVisStream();
        this.setStatus('PAUSED');
        return;
      }
      this.scheduleClientReconnect();
    });
  }

  unlockContext() {
    this.ensureGraph();
  }

  playStation(station: Station) {
    this.clearReconnect();
    this.reconnectAttempt = 0;
    this.shouldPlay = true;
    this.currentStation = station;
    this.setStatus('CONNECTING');
    this.startAudioElement(station);
  }

  pause() {
    this.playGen += 1;
    this.shouldPlay = false;
    this.clearReconnect();
    this.closeVisStream();
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.saTargets.fill(0);
    this.saDisplay.fill(0);
    this.saPeaks.fill(0);
    this.saPeakHold.fill(0);
    this.saPeakVel.fill(0);
    if (this.currentStation) {
      this.setStatus('PAUSED');
    }
  }

  resume() {
    if (!this.currentStation) return;
    this.clearReconnect();
    this.reconnectAttempt = 0;
    this.shouldPlay = true;
    this.ensureGraph();
    this.setStatus('CONNECTING');
    this.startAudioElement(this.currentStation);
  }

  markFatalError() {
    this.playGen += 1;
    this.shouldPlay = false;
    this.clearReconnect();
    this.closeVisStream();
    this.reconnectAttempt = 0;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.saTargets.fill(0);
    this.saDisplay.fill(0);
    this.saPeaks.fill(0);
    this.saPeakHold.fill(0);
    this.saPeakVel.fill(0);
    this.setStatus('ERROR');
  }

  stop() {
    this.playGen += 1;
    this.shouldPlay = false;
    this.clearReconnect();
    this.closeVisStream();
    this.reconnectAttempt = 0;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.saTargets.fill(0);
    this.saDisplay.fill(0);
    this.saPeaks.fill(0);
    this.saPeakHold.fill(0);
    this.saPeakVel.fill(0);
    this.setStatus('STOPPED');
  }

  setVisFall(fall: number) {
    const v = Number(fall);
    this.visFall = Number.isFinite(v) ? Math.min(200, Math.max(40, v)) : 90;
  }

  setVolume(vol0to100: number) {
    this.volume = Math.max(0, Math.min(100, vol0to100));
    this.applyVolumeToNodes();
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.applyVolumeToNodes();
  }

  setBalance(balNeg100to100: number) {
    this.balance = Math.max(-100, Math.min(100, balNeg100to100));
    this.applyBalanceToNodes();
  }

  setEq(eq: EqState) {
    this.eqState = eq;
    this.applyEqToNodes(eq);
  }

  private applyVolumeToNodes() {
    const safeVol = Number.isFinite(this.volume) ? Math.max(0, Math.min(100, this.volume)) : 80;
    const v = this.muted ? 0 : safeVol / 100;
    if (this.volumeNode && this.ctx) {
      this.audio.muted = false;
      this.audio.volume = 1;
      if (this.ctx.state === 'running') {
        this.volumeNode.gain.setTargetAtTime(v, this.ctx.currentTime, 0.015);
      } else {
        this.volumeNode.gain.value = v;
      }
    } else {
      this.audio.volume = v;
    }
  }

  private applyBalanceToNodes() {
    if (this.balanceNode && this.ctx) {
      const safeBal = Number.isFinite(this.balance) ? Math.max(-100, Math.min(100, this.balance)) : 0;
      this.balanceNode.pan.setTargetAtTime(safeBal / 100, this.ctx.currentTime, 0.015);
    }
  }

  private applyEqToNodes(eq: EqState) {
    if (!this.ctx || !this.preampNode || !this.filters.length) return;
    const t = this.ctx.currentTime;
    const toDb = (val: number) => {
      const safe = Number.isFinite(val) ? val : 50;
      return ((Math.max(0, Math.min(100, safe)) - 50) / 50) * 12;
    };
    this.preampNode.gain.setTargetAtTime(
      eq.on ? Math.pow(10, toDb(eq.preamp) / 20) : 1,
      t,
      0.02
    );
    EQ_BANDS.forEach((b, i) => {
      const node = this.filters[i];
      if (!node) return;
      node.gain.setTargetAtTime(eq.on ? toDb(eq.bands?.[b.key] ?? 50) : 0, t, 0.02);
    });
  }

  getStatus(): PlaybackStatus {
    return this.status;
  }

  getSampleRateKHz(): number {
    return Math.round((this.ctx?.sampleRate || 48000) / 1000);
  }

  hasVisActivity(): boolean {
    if (this.isStreamActive()) return true;
    for (let i = 0; i < this.BARS; i += 1) {
      if (this.saDisplay[i] > 0.05 || this.saPeaks[i] > 0.05) return true;
    }
    return false;
  }

  getElapsedSeconds(): number {
    return Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
  }

  getBufferedLagMs(): number {
    try {
      const b = this.audio.buffered;
      if (!b || b.length === 0) return 2800;
      const end = b.end(b.length - 1);
      const cur = this.audio.currentTime || 0;
      const lag = end - cur;
      if (!Number.isFinite(lag) || lag < 0 || lag > 15) return 2800;
      return Math.round(lag * 1000);
    } catch {
      return 2800;
    }
  }

  private isStreamActive(): boolean {
    return (
      this.status === 'PLAYING' ||
      (this.shouldPlay && !this.audio.paused && !this.audio.ended && this.audio.readyState >= 2)
    );
  }

  getAudioEnergy(): AudioEnergy {
    if (!this.isStreamActive()) {
      return { intensity: 0, low: 0, mid: 0, high: 0, src: 'none' };
    }
    if (this.analyser && this.freqBuf) {
      this.analyser.getByteFrequencyData(this.freqBuf);
      const n = this.freqBuf.length;
      const a = Math.max(1, Math.floor(n * 0.08));
      const b = Math.max(a + 1, Math.floor(n * 0.4));
      let sl = 0;
      let sm = 0;
      let sh = 0;
      for (let i = 0; i < a; i += 1) sl += this.freqBuf[i];
      for (let i = a; i < b; i += 1) sm += this.freqBuf[i];
      for (let i = b; i < n; i += 1) sh += this.freqBuf[i];
      const low = sl / a / 255;
      const mid = sm / (b - a) / 255;
      const high = sh / (n - b) / 255;
      if (low + mid + high >= 0.003) {
        const intensity = Math.min(1, Math.max(0, (low * 1.5 + mid * 1.2 + high * 0.8) * 1.6));
        return { intensity, low, mid, high, src: 'freq' };
      }
    }
    if (this.analyser && this.timeBuf) {
      this.analyser.getByteTimeDomainData(this.timeBuf);
      let sq = 0;
      for (let i = 0; i < this.timeBuf.length; i += 1) {
        const v = (this.timeBuf[i] - 128) / 128;
        sq += v * v;
      }
      const rms = Math.sqrt(sq / this.timeBuf.length);
      if (rms > 0.002) {
        return { intensity: Math.min(1, rms * 3.2), low: rms, mid: rms, high: rms, src: 'time' };
      }
    }
    const remote = this.getAlignedRemoteFrame();
    if (remote && remote.b.length >= 19) {
      let low = 0;
      let mid = 0;
      let high = 0;
      for (let i = 0; i < 4; i += 1) low += remote.b[i];
      for (let i = 4; i < 13; i += 1) mid += remote.b[i];
      for (let i = 13; i < 19; i += 1) high += remote.b[i];
      low /= 4 * 15;
      mid /= 9 * 15;
      high /= 6 * 15;
      const intensity = Math.min(1, Math.max(0, (low * 1.5 + mid * 1.2 + high * 0.8) * 1.1));
      return { intensity, low, mid, high, src: 'freq' };
    }
    return { intensity: 0, low: 0, mid: 0, high: 0, src: 'none' };
  }

  private stepSpectrumState(now: number) {
    if (this.lastRenderTs > 0 && now >= this.lastRenderTs && now - this.lastRenderTs < 6) {
      return;
    }
    const dt =
      this.lastRenderTs > 0 && now > this.lastRenderTs
        ? Math.min(0.05, Math.max(0.008, (now - this.lastRenderTs) / 1000))
        : 0.016;
    this.lastRenderTs = now;

    const active = this.isStreamActive();
    if (active && this.ctx && this.ctx.state === 'suspended' && now - this.lastResumeAttemptTs > 500) {
      this.lastResumeAttemptTs = now;
      this.ctx.resume().catch(() => {});
    }

    if (!active) {
      this.saTargets.fill(0);
    } else if (now < this.lastAnalysisTs || now - this.lastAnalysisTs >= this.ANALYSIS_INTERVAL_MS) {
      this.lastAnalysisTs = now;

      let freqPeak = 0;
      if (this.analyser && this.freqBuf) {
        this.analyser.getByteFrequencyData(this.freqBuf);
        for (let b = 0; b < this.freqBuf.length; b += 1) {
          if (this.freqBuf[b] > freqPeak) freqPeak = this.freqBuf[b];
        }
      }

      if (this.analyser && this.freqBuf && freqPeak > 0) {
        this.localSignalFrames += 1;
        if (this.localSignalFrames >= 15 && !this.localSignalConfirmed) {
          this.localSignalConfirmed = true;
          this.closeVisStream();
        }
        const n = this.freqBuf.length;
        const sr = this.ctx?.sampleRate || 44100;
        const nyq = sr / 2;
        const origBin = (u: number) => (511 * 0.09 * u + 0.91 * Math.pow(512, u)) * (n / 512);
        const uEndKey = `${n}:${sr}`;
        let uEnd = this.cachedUEnd;
        if (this.cachedUEndKey !== uEndKey) {
          const maxBin = (16000 / nyq) * n;
          let uLow = 0;
          let uHigh = 1;
          for (let k = 0; k < 40; k += 1) {
            const mid = (uLow + uHigh) / 2;
            if (origBin(mid) < maxBin) uLow = mid;
            else uHigh = mid;
          }
          uEnd = (uLow + uHigh) / 2;
          this.cachedUEnd = uEnd;
          this.cachedUEndKey = uEndKey;
        }
        for (let i = 0; i < this.BARS; i += 1) {
          let mx = 0;
          for (let k = 0; k < this.SAMPLES_PER_BAR; k += 1) {
            const j = i * this.SAMPLES_PER_BAR + k;
            const u = (uEnd * j) / (this.SAMPLES - 1);
            const b = Math.max(1, Math.min(n - 1, Math.round(origBin(u))));
            if (this.freqBuf[b] > mx) mx = this.freqBuf[b];
          }
          this.saTargets[i] = Math.min(15, Math.round((mx / 255) * 15));
        }
      } else {
        let usedLocalTime = false;
        if (this.analyser && this.timeBuf) {
          this.analyser.getByteTimeDomainData(this.timeBuf);
          const N = Math.min(256, this.timeBuf.length);
          let sqSum = 0;
          for (let k = 0; k < N; k += 1) {
            const s = (this.timeBuf[k] - 128) / 128;
            sqSum += s * s;
          }
          const timeRms = Math.sqrt(sqSum / N);
          if (timeRms > 0.0015) {
            usedLocalTime = true;
            this.localSignalFrames += 1;
            if (this.localSignalFrames >= 15 && !this.localSignalConfirmed) {
              this.localSignalConfirmed = true;
              this.closeVisStream();
            }
            const n = this.freqBuf?.length || 512;
            const sr = this.ctx?.sampleRate || 44100;
            const nyq = sr / 2;
            const origBin = (u: number) => (511 * 0.09 * u + 0.91 * Math.pow(512, u)) * (n / 512);
            const uEndKey = `${n}:${sr}`;
            let uEnd = this.cachedUEnd;
            if (this.cachedUEndKey !== uEndKey) {
              const maxBin = (16000 / nyq) * n;
              let uLow = 0;
              let uHigh = 1;
              for (let k = 0; k < 40; k += 1) {
                const mid = (uLow + uHigh) / 2;
                if (origBin(mid) < maxBin) uLow = mid;
                else uHigh = mid;
              }
              uEnd = (uLow + uHigh) / 2;
              this.cachedUEnd = uEnd;
              this.cachedUEndKey = uEndKey;
            }
            for (let i = 0; i < this.BARS; i += 1) {
              const j = i * this.SAMPLES_PER_BAR + this.SAMPLES_PER_BAR / 2;
              const u = (uEnd * j) / (this.SAMPLES - 1);
              const fc = (origBin(u) / n) * nyq;
              const omega = (2 * Math.PI * fc) / sr;
              const coeff = 2 * Math.cos(omega);
              let q1 = 0;
              let q2 = 0;
              for (let k = 0; k < N; k += 1) {
                const x = (this.timeBuf[k] - 128) / 128;
                const q0 = coeff * q1 - q2 + x;
                q2 = q1;
                q1 = q0;
              }
              const mag = Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff)) / (N * 0.25);
              this.saTargets[i] = Math.min(15, Math.max(0, Math.pow(Math.min(1, mag * 2.2), 0.9) * 15));
            }
          }
        }

        if (!usedLocalTime) {
          this.localSignalFrames = 0;
          const remote = this.getAlignedRemoteFrame();
          if (remote && remote.b.length >= this.BARS) {
            for (let i = 0; i < this.BARS; i += 1) {
              const v = Number(remote.b[i]);
              this.saTargets[i] = Number.isFinite(v) ? Math.min(15, Math.max(0, v)) : 0;
            }
          } else {
            this.saTargets.fill(0);
          }
        }
      }
    }

    const decayStep = dt * this.visFall;
    for (let i = 0; i < this.BARS; i += 1) {
      const target = this.saTargets[i];
      const cur = this.saDisplay[i];
      if (target >= cur) {
        this.saDisplay[i] = target;
      } else {
        this.saDisplay[i] = Math.max(target, cur - decayStep);
      }

      if (this.saDisplay[i] >= this.saPeaks[i]) {
        this.saPeaks[i] = this.saDisplay[i];
        this.saPeakHold[i] = 0.06;
        this.saPeakVel[i] = 0;
      } else if (this.saPeakHold[i] > 0) {
        this.saPeakHold[i] = Math.max(0, this.saPeakHold[i] - dt);
      } else {
        this.saPeakVel[i] += dt * 34;
        this.saPeaks[i] = Math.max(0, this.saPeaks[i] - this.saPeakVel[i] * dt);
      }
    }
  }

  private getBgCanvas(): HTMLCanvasElement | null {
    if (this.bgCanvas) return this.bgCanvas;
    if (typeof document === 'undefined') return null;
    const W = 76;
    const H = 16;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const bctx = c.getContext('2d');
    if (bctx) {
      bctx.fillStyle = '#050914';
      bctx.fillRect(0, 0, W, H);
      bctx.fillStyle = 'rgba(212, 180, 117, 0.08)';
      for (let y = 1; y < H; y += 2) {
        for (let x = 0; x < W; x += 2) {
          bctx.fillRect(x, y, 1, 1);
        }
      }
    }
    this.bgCanvas = c;
    return c;
  }

  renderVisFrame(ctx: CanvasRenderingContext2D, mode: VisMode) {
    const W = 76;
    const H = 16;
    const now = performance.now();

    const bg = this.getBgCanvas();
    if (bg) {
      ctx.drawImage(bg, 0, 0);
    } else {
      ctx.fillStyle = '#050914';
      ctx.fillRect(0, 0, W, H);
    }

    if (mode === 'off') return;

    const palette = {
      low: '#2ee6b8',
      mid: '#d4b475',
      high: '#ff9f2e',
      peak: '#fff4d6',
      osc: '#2ee6b8',
    };

    if (mode === 'osc') {
      if (!this.isStreamActive()) {
        ctx.fillStyle = 'rgba(46, 230, 184, 0.55)';
        ctx.fillRect(0, 8, W, 1);
        return;
      }
      let hasLocalWave = false;
      if (this.analyser && this.timeBuf) {
        this.analyser.getByteTimeDomainData(this.timeBuf);
        for (let i = 0; i < Math.min(256, this.timeBuf.length); i += 1) {
          if (Math.abs(this.timeBuf[i] - 128) > 1) {
            hasLocalWave = true;
            break;
          }
        }
      }

      if (hasLocalWave && this.timeBuf) {
        let trigger = 0;
        const searchLimit = Math.min(this.timeBuf.length - W * 4, 512);
        for (let i = 1; i < searchLimit; i += 1) {
          if (this.timeBuf[i - 1] < 128 && this.timeBuf[i] >= 128) {
            trigger = i;
            break;
          }
        }
        ctx.fillStyle = palette.osc;
        const span = Math.min(this.timeBuf.length - trigger, W * 4);
        const step = span / W;
        let prevY = 8;
        for (let x = 0; x < W; x += 1) {
          const sample = this.timeBuf[trigger + Math.floor(x * step)] ?? 128;
          const y = Math.max(1, Math.min(H - 2, Math.round(((sample - 128) / 128) * 6 + 8)));
          const top = Math.min(prevY, y);
          const h = Math.max(1, Math.abs(y - prevY) + 1);
          ctx.fillRect(x, top, 1, h);
          prevY = y;
        }
        return;
      }

      const remote = this.getAlignedRemoteFrame();
      if (remote && remote.w.length >= W) {
        ctx.fillStyle = palette.osc;
        let prevY = 8;
        for (let x = 0; x < W; x += 1) {
          const sample = remote.w[x] ?? 0;
          const y = Math.max(1, Math.min(H - 2, Math.round((sample / 127) * 6 + 8)));
          const top = Math.min(prevY, y);
          const h = Math.max(1, Math.abs(y - prevY) + 1);
          ctx.fillRect(x, top, 1, h);
          prevY = y;
        }
        return;
      }

      ctx.fillStyle = 'rgba(46, 230, 184, 0.55)';
      ctx.fillRect(0, 8, W, 1);
      return;
    }

    this.stepSpectrumState(now);
    this.paintSpectrumBars(ctx, palette);
  }

  private paintSpectrumBars(
    ctx: CanvasRenderingContext2D,
    palette: { low: string; mid: string; high: string; peak: string }
  ) {
    const H = 16;
    for (let i = 0; i < this.BARS; i += 1) {
      const x = i * this.VIS_PITCH;
      const val = this.saDisplay[i];
      const peak = this.saPeaks[i];
      const h = Math.round(val);

      if (h === 0) {
        ctx.fillStyle = 'rgba(46, 230, 184, 0.28)';
        ctx.fillRect(x, H - 1, this.VIS_BAR_W, 1);
      } else {
        for (let row = 0; row < h; row += 1) {
          const y = H - 1 - row;
          ctx.fillStyle = row >= 12 ? palette.high : row >= 7 ? palette.mid : palette.low;
          ctx.fillRect(x, y, this.VIS_BAR_W, 1);
        }
      }

      if (peak > 0.5) {
        const py = Math.max(0, Math.min(H - 1, H - 1 - Math.round(peak)));
        ctx.fillStyle = palette.peak;
        ctx.fillRect(x, py, this.VIS_BAR_W, 1);
      }
    }
  }
}

export const audioEngine = new RadioAudioEngine();
