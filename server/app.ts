import express from 'express';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import dotenv from 'dotenv';
import {
  featuredStations,
  fetchCategoryStations,
  fetchCountries,
  fetchMusicPool,
  fetchTags,
  getCuratedCategories,
  searchStations,
  topStations,
} from './radios.ts';
import {
  getActiveGen,
  getSnapshot,
  markError,
  nextStreamGen,
  openAudio,
  pipeSelfHealingStream,
  probeAlive,
  registerSseClient,
  registerVisSseClient,
  resetNowForStation,
  setActiveAbort,
  shutdownStreams,
  unregisterSseClient,
  unregisterVisSseClient,
} from './icy.ts';
import { fetchLyrics } from './lyrics.ts';
import { getExtrasForUrl } from './extras.ts';
import { fetchAlbumCover } from './cover.ts';
import {
  getDirectoryMeta,
  getReclassifyStatus,
  setDataDir,
  startReclassify,
} from './classify.ts';

export interface StartRadioServerOptions {
  port?: number;
  host?: string;
  isProd?: boolean;
  distDir?: string;
  dataDir?: string;
}

export interface RunningRadioServer {
  app: express.Express;
  server: http.Server;
  port: number;
  url: string;
  close: () => Promise<void>;
}

export async function startRadioServer(
  options: StartRadioServerOptions = {}
): Promise<RunningRadioServer> {
  dotenv.config();

  if (options.dataDir) {
    setDataDir(options.dataDir);
  }

  const isProd = options.isProd ?? process.env.NODE_ENV === 'production';
  const host = options.host ?? '0.0.0.0';
  const requestedPort = options.port ?? Number(process.env.PORT || 3000);
  const distDir = options.distDir ?? path.resolve(process.cwd(), 'dist');

  const app = express();
  app.use(express.json());

  // ------------------------------------------------------------------ Radio Directory API
  app.get('/api/stations', async (req, res) => {
    const mode = String(req.query.mode || 'cn');
    try {
      if (mode === 'featured') {
        res.json({ ok: true, items: featuredStations() });
        return;
      }
      if (mode === 'categories') {
        res.json({ ok: true, items: getCuratedCategories() });
        return;
      }
      if (mode === 'category') {
        const cat = String(req.query.cat || 'pop');
        const items = await fetchCategoryStations(cat);
        res.json({ ok: true, items });
        return;
      }
      if (mode === 'music-pool') {
        const items = await fetchMusicPool();
        res.json({ ok: true, items });
        return;
      }
      if (mode === 'tags') {
        const items = await fetchTags(60);
        res.json({ ok: true, items });
        return;
      }
      if (mode === 'countries') {
        const items = await fetchCountries(200);
        res.json({ ok: true, items });
        return;
      }
      if (mode === 'search') {
        const items = await searchStations({
          keyword: String(req.query.q || ''),
          countrycode: String(req.query.cc || ''),
          tag: String(req.query.tag || ''),
          limit: Number(req.query.limit || 120),
        });
        res.json({ ok: true, items });
        return;
      }
      if (mode === 'cn') {
        const items = await searchStations({
          countrycode: 'CN',
          limit: Number(req.query.limit || 120),
        });
        res.json({ ok: true, items });
        return;
      }
      const items = await topStations(Number(req.query.limit || 120));
      res.json({ ok: true, items });
    } catch (err) {
      res.json({
        ok: false,
        error: err instanceof Error ? err.message : '电台目录加载失败',
        items: mode === 'cn' || mode === 'top' ? featuredStations() : [],
      });
    }
  });

  // ------------------------------------------------------------------ Health Check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'cosmic-tube-radio', version: '3.0.0' });
  });

  // ------------------------------------------------------------------ Local directory (manual reclassify)
  app.get('/api/directory', (_req, res) => {
    res.json({ ok: true, meta: getDirectoryMeta(), reclassify: getReclassifyStatus() });
  });

  app.post('/api/reclassify/start', (req, res) => {
    const reset = Boolean((req.body as { reset?: boolean } | undefined)?.reset);
    res.json({ ok: true, reclassify: startReclassify(reset) });
  });

  // ------------------------------------------------------------------ NowPlaying & SSE
  app.get('/api/nowplaying', (_req, res) => {
    const now = getSnapshot();
    res.json({ ok: Boolean(now.ok), now });
  });

  app.get('/api/events', (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    registerSseClient(res);
    let cleaned = false;
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        cleanup();
      }
    }, 20000);

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      unregisterSseClient(res);
    };

    res.on('close', cleanup);
    res.on('error', cleanup);
  });

  app.get('/api/vis-events', (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    registerVisSseClient(res);
    let cleaned = false;
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        cleanup();
      }
    }, 20000);

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(heartbeat);
      unregisterVisSseClient(res);
    };

    res.on('close', cleanup);
    res.on('error', cleanup);
  });

  // ------------------------------------------------------------------ Lyrics & Extras & Probe
  app.get('/api/lyrics', async (req, res) => {
    const artist = String(req.query.artist || '').trim();
    const title = String(req.query.title || '').trim();
    try {
      const got = await fetchLyrics(artist, title);
      res.json({ ok: Boolean(got), lyrics: got });
    } catch (err) {
      res.json({ ok: false, error: err instanceof Error ? err.message : '歌词请求失败', lyrics: null });
    }
  });

  app.get('/api/extras', async (req, res) => {
    const url = String(req.query.u || getSnapshot().url || '').trim();
    if (!url) {
      res.json({ ok: false, reason: 'no-url' });
      return;
    }
    const result = await getExtrasForUrl(url);
    res.json(result);
  });

  app.get('/api/cover', async (req, res) => {
    const artist = String(req.query.artist || '').trim();
    const title = String(req.query.title || '').trim();
    try {
      const cover = await fetchAlbumCover(artist, title);
      res.json({ ok: Boolean(cover), cover });
    } catch {
      res.json({ ok: false, cover: null });
    }
  });

  app.get('/api/probe-alive', async (req, res) => {
    const url = String(req.query.u || '').trim();
    if (!url) {
      res.json({ ok: false, r: { ok: false, err: 'missing url', ms: 0 } });
      return;
    }
    const timeout = Math.min(8000, Math.max(1000, Number(req.query.timeout || 3500)));
    const r = await probeAlive(url, timeout);
    res.json({ ok: true, r });
  });

  // ------------------------------------------------------------------ Self-Healing Audio Stream Proxy
  app.get('/api/stream/live.mp3', async (req, res) => {
    const url = String(req.query.u || '').trim();
    const name = String(req.query.n || '').trim();
    if (!url || !/^https?:\/\//i.test(url)) {
      res.status(400).send('Invalid stream URL');
      return;
    }

    const gen = nextStreamGen();
    const ac = new AbortController();
    let clientClosed = false;
    setActiveAbort(gen, () => ac.abort());
    res.on('close', () => {
      clientClosed = true;
      ac.abort();
    });

    resetNowForStation(gen, url, name);

    try {
      const opened = await openAudio(url, 16000, 0, ac.signal);
      if (clientClosed || getActiveGen() !== gen) {
        try {
          opened.res.destroy();
        } catch {
          // ignore
        }
        return;
      }

      const rawCtype = String(opened.ctype || 'audio/mpeg').trim();
      const safeCtype = rawCtype.toLowerCase().includes('aacp') ? 'audio/aac' : rawCtype;
      res.status(200);
      res.setHeader('Content-Type', safeCtype);
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Accept-Ranges', 'none');

      await pipeSelfHealingStream({
        url,
        stationName: name,
        initialOpened: opened,
        gen,
        clientRes: res,
        isAlive: () => !clientClosed && !res.writableEnded && getActiveGen() === gen,
        signal: ac.signal,
      });

      if (!res.writableEnded) res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '流连接失败';
      const fatalErr = err as Error & { fatal?: boolean; statusCode?: number };
      if (getActiveGen() === gen && !clientClosed && msg !== 'ABORTED') {
        markError(msg);
      }
      if (!res.headersSent) {
        if (fatalErr?.fatal) {
          res.setHeader('X-Stream-Fatal', '1');
          res.status(fatalErr.statusCode || 422).send('Stream fatal: ' + msg);
        } else {
          res.status(502).send('Stream open failed: ' + msg);
        }
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      if (getActiveGen() === gen) {
        setActiveAbort(gen, null);
      }
    }
  });

  // ------------------------------------------------------------------ Vite / Static
  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const actualPort = addr.port;
  const url = `http://127.0.0.1:${actualPort}`;

  const close = () =>
    new Promise<void>((resolve) => {
      shutdownStreams();
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      server.close(() => resolve());
    });

  return { app, server, port: actualPort, url, close };
}
