import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';

export interface VisFrame {
  g: number;
  t: number;
  b: number[];
  w: number[];
}

const FFT_SIZE = 1024;
const HALF_FFT = FFT_SIZE / 2;
const HOP_SAMPLES = 800; // 25ms @ 32kHz = 40 fps
const SAMPLE_RATE = 32000;
const BARS = 19;
const SAMPLES = 76;
const SAMPLES_PER_BAR = 4;
const WAVE_POINTS = 76;
const MIN_DB = -95;
const MAX_DB = -25;

// Precompute Hann window, bit-reversal permutation, twiddle factors, and Winamp 2 19-band bin LUT
const hannWindow = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i += 1) {
  hannWindow[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
}

const bitRev = new Uint16Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i += 1) {
  let x = i;
  let r = 0;
  for (let b = 0; b < 10; b += 1) {
    r = (r << 1) | (x & 1);
    x >>= 1;
  }
  bitRev[i] = r;
}

const twCos = new Float32Array(HALF_FFT);
const twSin = new Float32Array(HALF_FFT);
for (let i = 0; i < HALF_FFT; i += 1) {
  const angle = (-2 * Math.PI * i) / FFT_SIZE;
  twCos[i] = Math.cos(angle);
  twSin[i] = Math.sin(angle);
}

// Exact Winamp 2 hybrid frequency axis (40Hz..16kHz at 32kHz sample rate => nyquist 16kHz)
const barBins: number[][] = (() => {
  const nyq = SAMPLE_RATE / 2;
  const origBin = (u: number) => (511 * 0.09 * u + 0.91 * Math.pow(512, u)) * (HALF_FFT / 512);
  const maxBin = (16000 / nyq) * HALF_FFT;
  let uLow = 0;
  let uHigh = 1;
  for (let k = 0; k < 40; k += 1) {
    const mid = (uLow + uHigh) / 2;
    if (origBin(mid) < maxBin) uLow = mid;
    else uHigh = mid;
  }
  const uEnd = (uLow + uHigh) / 2;

  const out: number[][] = [];
  for (let i = 0; i < BARS; i += 1) {
    const bins: number[] = [];
    for (let k = 0; k < SAMPLES_PER_BAR; k += 1) {
      const j = i * SAMPLES_PER_BAR + k;
      const u = (uEnd * j) / (SAMPLES - 1);
      const b = Math.max(1, Math.min(HALF_FFT - 1, Math.round(origBin(u))));
      bins.push(b);
    }
    out.push(bins);
  }
  return out;
})();

let ffmpegAvailable = true;
let resolvedFfmpegBin: string | null = null;

function getFfmpegBin(): string {
  if (resolvedFfmpegBin) return resolvedFfmpegBin;
  const macCandidates = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'];
  for (const p of macCandidates) {
    if (fs.existsSync(p)) {
      resolvedFfmpegBin = p;
      return p;
    }
  }
  resolvedFfmpegBin = 'ffmpeg';
  return 'ffmpeg';
}

function formatHintFromContentType(ctype: string): string[] {
  const lower = (ctype || '').toLowerCase();
  if (lower.includes('aac')) return ['-f', 'aac'];
  if (lower.includes('mpeg') || lower.includes('mp3')) return ['-f', 'mp3'];
  if (lower.includes('ogg') || lower.includes('opus')) return ['-f', 'ogg'];
  if (lower.includes('flac')) return ['-f', 'flac'];
  return [];
}

export class StreamSpectrumSession {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private closed = false;
  private leftoverByte: number | null = null;
  private sampleRing = new Float32Array(FFT_SIZE * 4);
  private bufferedSamples = 0;
  private totalDecodedSamples = 0;

  private readonly fftRe = new Float32Array(FFT_SIZE);
  private readonly fftIm = new Float32Array(FFT_SIZE);

  private readonly gen: number;
  private readonly isAlive: () => boolean;
  private readonly onFrame: (frame: VisFrame) => void;

  constructor(opts: {
    gen: number;
    ctype: string;
    isAlive: () => boolean;
    onFrame: (frame: VisFrame) => void;
  }) {
    this.gen = opts.gen;
    this.isAlive = opts.isAlive;
    this.onFrame = opts.onFrame;

    if (!ffmpegAvailable) {
      this.closed = true;
      return;
    }

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      'nobuffer',
      '-flags',
      'low_delay',
      '-analyzeduration',
      '100000',
      '-probesize',
      '8192',
      ...formatHintFromContentType(opts.ctype),
      '-i',
      'pipe:0',
      '-vn',
      '-sn',
      '-dn',
      '-f',
      's16le',
      '-ac',
      '1',
      '-ar',
      String(SAMPLE_RATE),
      'pipe:1',
    ];

    try {
      const proc = spawn(getFfmpegBin(), args, { stdio: ['pipe', 'pipe', 'pipe'] });
      this.proc = proc;

      proc.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') {
          ffmpegAvailable = false;
        }
        this.close();
      });

      proc.stdin.on('error', () => {
        // Ignore EPIPE when ffmpeg exits or closes early
      });

      proc.stdout.on('error', () => {
        // Ignore pipe errors
      });

      proc.stderr.on('error', () => {
        // Ignore pipe errors
      });

      proc.stderr.on('data', () => {
        // Keep stderr drained so ffmpeg never blocks on stderr pipe
      });

      proc.stdout.on('data', (chunk: Buffer) => {
        if (this.closed || !this.isAlive()) return;
        this.handlePcmChunk(chunk);
      });

      proc.on('close', () => {
        this.proc = null;
        this.closed = true;
      });
    } catch {
      this.closed = true;
      this.proc = null;
    }
  }

  pushAudio(chunk: Buffer) {
    if (this.closed || !this.proc || !chunk.length || !this.isAlive()) return;
    const stdin = this.proc.stdin;
    if (!stdin.writable || stdin.destroyed || stdin.writableNeedDrain) return;
    try {
      stdin.write(chunk);
    } catch {
      // Ignore write errors on closing stream
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    const proc = this.proc;
    this.proc = null;
    if (proc) {
      try {
        if (!proc.stdin.destroyed) proc.stdin.end();
      } catch {
        // ignore
      }
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  }

  private handlePcmChunk(raw: Buffer) {
    let data = raw;
    if (this.leftoverByte !== null) {
      const merged = Buffer.allocUnsafe(raw.length + 1);
      merged[0] = this.leftoverByte;
      raw.copy(merged, 1);
      this.leftoverByte = null;
      data = merged;
    }
    const usableBytes = data.length & ~1;
    if (data.length > usableBytes) {
      this.leftoverByte = data[data.length - 1];
    }

    for (let off = 0; off < usableBytes; off += 2) {
      const sample = data.readInt16LE(off) / 32768;
      if (this.bufferedSamples >= this.sampleRing.length) {
        this.sampleRing.copyWithin(0, HOP_SAMPLES, this.bufferedSamples);
        this.bufferedSamples -= HOP_SAMPLES;
      }
      this.sampleRing[this.bufferedSamples] = sample;
      this.bufferedSamples += 1;

      if (this.bufferedSamples >= FFT_SIZE) {
        this.emitFrame();
        this.sampleRing.copyWithin(0, HOP_SAMPLES, this.bufferedSamples);
        this.bufferedSamples -= HOP_SAMPLES;
        this.totalDecodedSamples += HOP_SAMPLES;
      }
    }
  }

  private emitFrame() {
    const re = this.fftRe;
    const im = this.fftIm;

    for (let i = 0; i < FFT_SIZE; i += 1) {
      const rev = bitRev[i];
      re[rev] = this.sampleRing[i] * hannWindow[i];
      im[rev] = 0;
    }

    // Iterative Cooley-Tukey Radix-2 FFT
    for (let size = 2; size <= FFT_SIZE; size <<= 1) {
      const half = size >> 1;
      const step = FFT_SIZE / size;
      for (let i = 0; i < FFT_SIZE; i += size) {
        for (let j = 0; j < half; j += 1) {
          const twIdx = j * step;
          const wr = twCos[twIdx];
          const wi = twSin[twIdx];
          const k = i + j;
          const l = k + half;
          const tr = re[l] * wr - im[l] * wi;
          const ti = re[l] * wi + im[l] * wr;
          re[l] = re[k] - tr;
          im[l] = im[k] - ti;
          re[k] += tr;
          im[k] += ti;
        }
      }
    }

    const dbSpan = MAX_DB - MIN_DB;
    const normFactor = FFT_SIZE * 0.25; // Hann coherent gain compensation for real signal
    const bands = new Array<number>(BARS);

    for (let i = 0; i < BARS; i += 1) {
      let mxByte = 0;
      const bins = barBins[i];
      for (let k = 0; k < bins.length; k += 1) {
        const b = bins[k];
        const mag = Math.hypot(re[b], im[b]) / normFactor;
        const db = 20 * Math.log10(Math.max(1e-7, mag));
        const byteVal = Math.max(0, Math.min(255, ((db - MIN_DB) / dbSpan) * 255));
        if (byteVal > mxByte) mxByte = byteVal;
      }
      bands[i] = Math.min(15, Math.round((mxByte / 255) * 15));
    }

    // Rising zero-crossing triggered 76-point waveform for oscilloscope mode
    let trigger = 0;
    const searchLimit = Math.min(FFT_SIZE - WAVE_POINTS * 3, 512);
    for (let i = 1; i < searchLimit; i += 1) {
      if (this.sampleRing[i - 1] < 0 && this.sampleRing[i] >= 0) {
        trigger = i;
        break;
      }
    }
    const wave = new Array<number>(WAVE_POINTS);
    const wStep = Math.min(FFT_SIZE - trigger, WAVE_POINTS * 3) / WAVE_POINTS;
    for (let x = 0; x < WAVE_POINTS; x += 1) {
      const s = this.sampleRing[trigger + Math.floor(x * wStep)] ?? 0;
      wave[x] = Math.max(-127, Math.min(127, Math.round(s * 127)));
    }

    const t = Math.round(((this.totalDecodedSamples + FFT_SIZE / 2) / SAMPLE_RATE) * 1000) / 1000;
    this.onFrame({ g: this.gen, t, b: bands, w: wave });
  }
}
