import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import type { Response } from 'express';
import { StreamSpectrumSession, type VisFrame } from './spectrum.ts';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) WinampRadio/3.0';

export interface NowPlayingSnapshot {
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

let activeGen = 0;
let activeAbort: (() => void) | null = null;
const nowState: NowPlayingSnapshot = {
  url: '',
  station_name: '',
  raw: '',
  artist: '',
  title: '',
  ok: false,
  err: '',
  ts: Date.now(),
  reconnecting: false,
  retryCount: 0,
};

const sseClients = new Set<Response>();
const visSseClients = new Set<Response>();

export function shutdownStreams() {
  activeGen += 1;
  if (activeAbort) {
    const abortPrev = activeAbort;
    activeAbort = null;
    try {
      abortPrev();
    } catch {
      // ignore
    }
  }
  for (const res of Array.from(sseClients)) {
    try {
      res.end();
    } catch {
      // ignore
    }
  }
  sseClients.clear();
  for (const res of Array.from(visSseClients)) {
    try {
      res.end();
    } catch {
      // ignore
    }
  }
  visSseClients.clear();
}

export function nextStreamGen(): number {
  activeGen += 1;
  if (activeAbort) {
    const abortPrev = activeAbort;
    activeAbort = null;
    try {
      abortPrev();
    } catch {
      // ignore
    }
  }
  return activeGen;
}

export function setActiveAbort(gen: number, fn: (() => void) | null) {
  if (gen !== activeGen) {
    if (fn) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
    return;
  }
  activeAbort = fn;
}

export function getActiveGen(): number {
  return activeGen;
}

export function resetNowForStation(gen: number, url: string, stationName: string) {
  if (gen !== activeGen) return;
  updateNow({
    url,
    station_name: stationName,
    raw: '',
    artist: '',
    title: '',
    ok: false,
    err: '',
    reconnecting: false,
    retryCount: 0,
  });
}

export function getSnapshot(): NowPlayingSnapshot {
  return { ...nowState };
}

function broadcastNow() {
  const payload = `data: ${JSON.stringify(nowState)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

export function registerSseClient(res: Response) {
  sseClients.add(res);
  try {
    res.write(`data: ${JSON.stringify(nowState)}\n\n`);
  } catch {
    sseClients.delete(res);
  }
}

export function unregisterSseClient(res: Response) {
  sseClients.delete(res);
}

export function registerVisSseClient(res: Response) {
  visSseClients.add(res);
}

export function unregisterVisSseClient(res: Response) {
  visSseClients.delete(res);
}

function broadcastVisFrame(frame: VisFrame) {
  if (visSseClients.size === 0) return;
  const payload = `data: ${JSON.stringify(frame)}\n\n`;
  for (const res of visSseClients) {
    try {
      res.write(payload);
    } catch {
      visSseClients.delete(res);
    }
  }
}

function updateNow(patch: Partial<NowPlayingSnapshot>) {
  Object.assign(nowState, patch, { ts: Date.now() });
  broadcastNow();
}

export function markError(msg: string) {
  updateNow({ ok: false, err: msg.slice(0, 300), reconnecting: false });
}

export function decodeIcyText(buf: Buffer): string {
  if (!buf.length) return '';
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('gb18030', { fatal: true }).decode(buf);
    } catch {
      return buf.toString('latin1');
    }
  }
}

export function parseStreamTitle(rawBlock: string): { artist: string; title: string; raw: string } | null {
  const input = rawBlock || '';
  const m =
    /StreamTitle='([\s\S]*?)';(?=\s*(?:StreamUrl=|$|\0))/i.exec(input) ||
    /StreamTitle="([\s\S]*?)";(?=\s*(?:StreamUrl=|$|\0))/i.exec(input) ||
    /StreamTitle='([\s\S]*?)';/i.exec(input) ||
    /StreamTitle="([\s\S]*?)";/i.exec(input);
  if (!m) return null;
  const raw = m[1].trim();
  if (!raw) return null;
  const idx = raw.indexOf(' - ');
  if (idx >= 0) {
    return {
      artist: raw.slice(0, idx).trim(),
      title: raw.slice(idx + 3).trim(),
      raw,
    };
  }
  return { artist: '', title: raw, raw };
}

interface OpenedStream {
  res: IncomingMessage;
  metaint: number;
  ctype: string;
  finalUrl: string;
}

function makeFatalError(msg: string, code?: number): Error & { fatal?: boolean; statusCode?: number } {
  const err = new Error(msg) as Error & { fatal?: boolean; statusCode?: number };
  err.fatal = true;
  if (code !== undefined) err.statusCode = code;
  return err;
}

function requestOnce(
  targetUrl: string,
  timeoutMs: number,
  method = 'GET',
  icyMeta = true,
  signal?: AbortSignal
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('ABORTED'));
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch (e) {
      reject(e);
      return;
    }
    const mod = parsed.protocol === 'https:' ? https : http;
    const headers: Record<string, string> = {
      'User-Agent': UA,
      Accept: '*/*',
    };
    if (icyMeta) {
      headers['Icy-MetaData'] = '1';
    }
    let settled = false;
    const req = mod.request(
      parsed,
      {
        method,
        headers,
        insecureHTTPParser: true, // Handles Shoutcast "ICY 200 OK" responses cleanly
        timeout: timeoutMs,
      },
      (res) => {
        if (settled) {
          res.destroy();
          return;
        }
        settled = true;
        cleanupAbort();
        resolve(res);
      }
    );
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      req.destroy(new Error('ABORTED'));
      reject(new Error('ABORTED'));
    };
    const cleanupAbort = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('timeout', () => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      req.destroy(new Error('ETIMEDOUT'));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      reject(err);
    });
    req.end();
  });
}

async function resolvePlaylistIfNeeded(
  res: IncomingMessage,
  ctype: string,
  baseUrl: string
): Promise<string | null> {
  const lower = ctype.toLowerCase();
  const isKnownPlaylistCtype =
    lower.includes('mpegurl') || lower.includes('scpls') || lower.includes('pls');
  const looksLikePlaylistUrl = /\.(m3u8?|pls)(\?|$)/i.test(baseUrl);
  if (!isKnownPlaylistCtype && !(lower.includes('text/plain') && looksLikePlaylistUrl)) {
    return null;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    chunks.push(b);
    total += b.length;
    if (total > 32768) break;
  }
  const text = Buffer.concat(chunks).toString('utf8');
  // PLS format: File1=http...
  const plsMatch = /^File\d+=(https?:\/\/\S+)/im.exec(text);
  if (plsMatch) return plsMatch[1].trim();
  // Reject HLS .m3u8 playlists cleanly
  if (text.includes('#EXT-X-')) {
    throw makeFatalError('该电台为 HLS (.m3u8) 切片流，浏览器原生音频不支持', 422);
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    try {
      const resolved = new URL(line, baseUrl).toString();
      if (/^https?:\/\//i.test(resolved)) return resolved;
    } catch {
      // ignore invalid lines
    }
  }
  throw makeFatalError('播放列表内未找到有效音频流地址', 422);
}

export async function openAudio(
  url: string,
  timeoutMs = 16000,
  depth = 0,
  signal?: AbortSignal
): Promise<OpenedStream> {
  if (depth > 5) throw new Error('Too many redirects');
  if (signal?.aborted) throw new Error('ABORTED');
  const res = await requestOnce(url, timeoutMs, 'GET', true, signal);
  const status = res.statusCode || 200;

  if (status >= 300 && status < 400 && res.headers.location) {
    const nextUrl = new URL(res.headers.location, url).toString();
    res.resume();
    return openAudio(nextUrl, timeoutMs, depth + 1, signal);
  }

  if (status >= 400) {
    res.resume();
    if (status === 404 || status === 410) {
      throw makeFatalError(`HTTP ${status}`, status);
    }
    throw new Error(`HTTP ${status}`);
  }

  const ctype = String(res.headers['content-type'] || 'audio/mpeg');
  const redirectedFromPlaylist = await resolvePlaylistIfNeeded(res, ctype, url);
  if (redirectedFromPlaylist) {
    return openAudio(redirectedFromPlaylist, timeoutMs, depth + 1, signal);
  }

  const rawMetaint = Number(res.headers['icy-metaint'] || 0);
  const metaint = Number.isFinite(rawMetaint) && rawMetaint > 0 ? rawMetaint : 0;

  return { res, metaint, ctype, finalUrl: url };
}

class IcyDemuxer {
  private metaint: number;
  private mode: 'audio' | 'meta_len' | 'meta_body' = 'audio';
  private remainingAudio: number;
  private metaLen = 0;
  private metaChunks: Buffer[] = [];
  private metaReceived = 0;
  private lastRaw = '';
  private onAudio: (chunk: Buffer) => void;
  private onTitle: (parsed: { artist: string; title: string; raw: string }) => void;

  constructor(
    metaint: number,
    onAudio: (chunk: Buffer) => void,
    onTitle: (parsed: { artist: string; title: string; raw: string }) => void
  ) {
    this.metaint = metaint;
    this.remainingAudio = metaint;
    this.onAudio = onAudio;
    this.onTitle = onTitle;
  }

  push(buf: Buffer) {
    if (this.metaint <= 0) {
      if (buf.length > 0) this.onAudio(buf);
      return;
    }

    let offset = 0;
    while (offset < buf.length) {
      if (this.mode === 'audio') {
        const take = Math.min(this.remainingAudio, buf.length - offset);
        if (take > 0) {
          this.onAudio(buf.subarray(offset, offset + take));
          offset += take;
          this.remainingAudio -= take;
        }
        if (this.remainingAudio === 0) {
          this.mode = 'meta_len';
        }
      } else if (this.mode === 'meta_len') {
        const lenByte = buf[offset];
        offset += 1;
        this.metaLen = lenByte * 16;
        if (this.metaLen === 0) {
          this.mode = 'audio';
          this.remainingAudio = this.metaint;
        } else {
          this.metaChunks = [];
          this.metaReceived = 0;
          this.mode = 'meta_body';
        }
      } else {
        const need = this.metaLen - this.metaReceived;
        const take = Math.min(need, buf.length - offset);
        if (take > 0) {
          this.metaChunks.push(buf.subarray(offset, offset + take));
          offset += take;
          this.metaReceived += take;
        }
        if (this.metaReceived === this.metaLen) {
          const full = Buffer.concat(this.metaChunks);
          const text = decodeIcyText(full).replace(/\0+$/g, '');
          const parsed = parseStreamTitle(text);
          if (parsed && parsed.raw !== this.lastRaw) {
            this.lastRaw = parsed.raw;
            this.onTitle(parsed);
          }
          this.mode = 'audio';
          this.remainingAudio = this.metaint;
        }
      }
    }
  }
}

async function interruptibleSleep(ms: number, isAlive: () => boolean) {
  let left = ms;
  while (left > 0 && isAlive()) {
    const step = Math.min(250, left);
    await new Promise((r) => setTimeout(r, step));
    left -= step;
  }
}

async function writeWithBackpressure(
  clientRes: Response,
  chunk: Buffer,
  isAlive: () => boolean
): Promise<boolean> {
  if (!isAlive() || clientRes.writableEnded) return false;
  let ok = false;
  try {
    ok = clientRes.write(chunk);
  } catch {
    return false;
  }
  if (ok) return true;

  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (resOk: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(drainTimer);
      clearInterval(alivePoll);
      clientRes.off('drain', onDrain);
      clientRes.off('close', onClose);
      clientRes.off('error', onClose);
      resolve(resOk);
    };
    const onDrain = () => finish(isAlive() && !clientRes.writableEnded);
    const onClose = () => finish(false);
    const drainTimer = setTimeout(() => finish(false), 20000);
    const alivePoll = setInterval(() => {
      if (!isAlive() || clientRes.writableEnded) finish(false);
    }, 250);
    clientRes.once('drain', onDrain);
    clientRes.once('close', onClose);
    clientRes.once('error', onClose);
  });
}

export async function pipeSelfHealingStream(opts: {
  url: string;
  stationName: string;
  initialOpened: OpenedStream;
  gen: number;
  clientRes: Response;
  isAlive: () => boolean;
  signal?: AbortSignal;
}) {
  const { url, stationName, gen, clientRes, isAlive, signal } = opts;
  let opened: OpenedStream | null = opts.initialOpened;
  let attempt = 0;
  let bytesSent = 0;
  let activeUpstream: IncomingMessage | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const clearIdleTimer = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const armIdleTimer = () => {
    clearIdleTimer();
    idleTimer = setTimeout(() => {
      if (activeUpstream) {
        try {
          activeUpstream.destroy(new Error('UPSTREAM_IDLE_TIMEOUT'));
        } catch {
          // ignore
        }
      }
    }, 25000);
  };

  const cleanupUpstream = () => {
    clearIdleTimer();
    if (activeUpstream) {
      try {
        activeUpstream.destroy();
      } catch {
        // ignore
      }
      activeUpstream = null;
    }
  };

  const onAbort = () => {
    cleanupUpstream();
    if (opened?.res) {
      try {
        opened.res.destroy();
      } catch {
        // ignore
      }
      opened = null;
    }
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  const streamStartedAt = Date.now();
  let spectrumSession: StreamSpectrumSession | null = null;
  const closeSpectrum = () => {
    if (spectrumSession) {
      spectrumSession.close();
      spectrumSession = null;
    }
  };

  try {
    while (isAlive()) {
      if (!opened) {
        try {
          opened = await openAudio(url, 15000, 0, signal);
        } catch (err) {
          if (!isAlive()) break;
          if ((err as { fatal?: boolean })?.fatal) {
            if (getActiveGen() === gen) {
              markError(err instanceof Error ? err.message : '无法播放该电台');
            }
            break;
          }
          attempt += 1;
          const waitMs = Math.min(1200 * attempt, 15000);
          if (getActiveGen() === gen) {
            updateNow({
              url,
              station_name: stationName,
              ok: false,
              reconnecting: true,
              retryCount: attempt,
              err: `${err instanceof Error ? err.message : '连接失败'}（自动重连 #${attempt}）`,
            });
          }
          await interruptibleSleep(waitMs, isAlive);
          continue;
        }
      }

      const currentStream = opened;
      opened = null;
      activeUpstream = currentStream.res;
      armIdleTimer();

      if (!spectrumSession && (visSseClients.size > 0 || Date.now() - streamStartedAt < 4000)) {
        spectrumSession = new StreamSpectrumSession({
          gen,
          ctype: currentStream.ctype,
          isAlive,
          onFrame: (frame) => {
            if (getActiveGen() === gen && isAlive()) {
              broadcastVisFrame(frame);
            }
          },
        });
      }

      if (getActiveGen() === gen) {
        updateNow({
          url,
          station_name: stationName,
          ok: true,
          err: '',
          reconnecting: false,
          retryCount: 0,
        });
      }

      let pendingAudioChunks: Buffer[] = [];
      const demuxer = new IcyDemuxer(
        currentStream.metaint,
        (audioChunk) => {
          if (audioChunk.length > 0) {
            pendingAudioChunks.push(audioChunk);
          }
        },
        (parsed) => {
          if (getActiveGen() === gen) {
            updateNow({
              url,
              station_name: stationName,
              artist: parsed.artist,
              title: parsed.title,
              raw: parsed.raw,
              ok: true,
              err: '',
              reconnecting: false,
              retryCount: 0,
            });
          }
        }
      );

      let streamErr: unknown = null;
      let backpressureClosed = false;
      try {
        for await (const chunk of currentStream.res) {
          if (!isAlive()) break;
          armIdleTimer();
          const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          pendingAudioChunks = [];
          demuxer.push(b);
          for (const outChunk of pendingAudioChunks) {
            if (!spectrumSession && visSseClients.size > 0) {
              spectrumSession = new StreamSpectrumSession({
                gen,
                ctype: currentStream.ctype,
                isAlive,
                onFrame: (frame) => {
                  if (getActiveGen() === gen && isAlive()) {
                    broadcastVisFrame(frame);
                  }
                },
              });
            }
            if (spectrumSession) {
              if (visSseClients.size === 0 && Date.now() - streamStartedAt > 4500) {
                closeSpectrum();
              } else {
                spectrumSession.pushAudio(outChunk);
              }
            }
            const wrote = await writeWithBackpressure(clientRes, outChunk, isAlive);
            if (!wrote) {
              backpressureClosed = true;
              break;
            }
            bytesSent += outChunk.length;
            attempt = 0;
          }
          if (backpressureClosed || !isAlive()) break;
        }
      } catch (err) {
        streamErr = err;
      }

      cleanupUpstream();
      if (backpressureClosed || !isAlive()) break;

      // Once audio bytes have been delivered to the HTTP response, end cleanly rather than
      // splicing a brand-new upstream TCP connection mid-frame (prevents AAC/MP3 decoder corruption).
      if (bytesSent > 0) {
        if (getActiveGen() === gen) {
          updateNow({
            url,
            station_name: stationName,
            ok: false,
            reconnecting: true,
            retryCount: 1,
            err: streamErr ? '音频流中断，正在重连…' : '上游流结束，正在重连…',
          });
        }
        break;
      }

      closeSpectrum();
      attempt += 1;
      if (attempt >= 3) {
        if (getActiveGen() === gen) {
          markError(streamErr instanceof Error ? streamErr.message : '音频流无数据');
        }
        break;
      }
      const waitMs = Math.min(1200 * attempt, 15000);
      if (getActiveGen() === gen) {
        updateNow({
          url,
          station_name: stationName,
          ok: false,
          reconnecting: true,
          retryCount: attempt,
          err: streamErr
            ? `音频流中断，正在自愈重连 #${attempt}…`
            : `上游流结束，正在自愈重连 #${attempt}…`,
        });
      }
      await interruptibleSleep(waitMs, isAlive);
    }
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
    closeSpectrum();
    cleanupUpstream();
    if (opened?.res) {
      try {
        opened.res.destroy();
      } catch {
        // ignore
      }
    }
    if (getActiveGen() === gen) {
      updateNow({
        url: '',
        raw: '',
        artist: '',
        title: '',
        ok: false,
        err: '',
        reconnecting: false,
        retryCount: 0,
      });
    }
  }
}

export async function probeAlive(
  url: string,
  timeoutMs = 5000,
  depth = 0
): Promise<{ ok: boolean; code?: number; ms: number; err?: string }> {
  const t0 = Date.now();
  if (depth > 3) {
    return { ok: false, ms: Date.now() - t0, err: 'Too many redirects' };
  }
  try {
    const res = await requestOnce(url, timeoutMs, 'HEAD', false);
    const code = res.statusCode || 200;
    if (code >= 300 && code < 400 && res.headers.location) {
      const nextUrl = new URL(res.headers.location, url).toString();
      res.resume();
      return probeAlive(nextUrl, timeoutMs, depth + 1);
    }
    res.resume();
    if (code === 400 || code === 405 || code === 501) {
      const getRes = await requestOnce(url, timeoutMs, 'GET', false);
      const getCode = getRes.statusCode || 200;
      getRes.destroy();
      const ok = getCode < 400;
      return { ok, code: getCode, ms: Date.now() - t0, err: ok ? undefined : `HTTP ${getCode}` };
    }
    const ok = code < 400 || code === 401 || code === 403;
    return { ok, code, ms: Date.now() - t0, err: ok ? undefined : `HTTP ${code}` };
  } catch {
    try {
      const getRes = await requestOnce(url, timeoutMs, 'GET', false);
      const getCode = getRes.statusCode || 200;
      if (getCode >= 300 && getCode < 400 && getRes.headers.location) {
        const nextUrl = new URL(getRes.headers.location, url).toString();
        getRes.destroy();
        return probeAlive(nextUrl, timeoutMs, depth + 1);
      }
      getRes.destroy();
      const ok = getCode < 400 || getCode === 401 || getCode === 403;
      return { ok, code: getCode, ms: Date.now() - t0, err: ok ? undefined : `HTTP ${getCode}` };
    } catch (err2) {
      return {
        ok: false,
        ms: Date.now() - t0,
        err: err2 instanceof Error ? err2.message.slice(0, 120) : '连接失败',
      };
    }
  }
}
