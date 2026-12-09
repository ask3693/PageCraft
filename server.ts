import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  buildPageState,
  capturePageSnapshot,
  clearSessionBuffer,
  closeSession,
  createSession,
  getSession,
  navigateSession,
  performSessionAction,
  setSessionViewport,
  subscribeToSession,
} from './server/browserManager.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/session', async (_req, res) => {
    try {
      const session = await createSession();
      res.status(201).json({ state: buildPageState(session) });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to start browser session.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/session/:id', (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Browser session not found.' });
      return;
    }
    res.json({
      state: buildPageState(session),
      liveRequests: session.liveRequests,
      screenshotDataUrl: session.lastScreenshotDataUrl,
    });
  });

  app.get('/api/session/:id/events', (req, res) => {
    const session = getSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Browser session not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const unsubscribe = subscribeToSession(session, res);
    req.on('close', unsubscribe);
  });

  app.post('/api/session/:id/navigate', async (req, res) => {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    const clearBuffer = Boolean(req.body?.clearBuffer);
    const result = await navigateSession(req.params.id, url, clearBuffer);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ state: result.state });
  });

  app.post('/api/session/:id/action', async (req, res) => {
    const allowedTypes = new Set(['click', 'dblclick', 'type', 'key', 'scroll', 'back', 'forward', 'reload']);
    const type = typeof req.body?.type === 'string' ? req.body.type : '';
    if (!allowedTypes.has(type)) {
      res.status(400).json({ error: 'Invalid browser action type.' });
      return;
    }

    const result = await performSessionAction(req.params.id, {
      type: type as 'click' | 'dblclick' | 'type' | 'key' | 'scroll' | 'back' | 'forward' | 'reload',
      x: typeof req.body?.x === 'number' ? req.body.x : undefined,
      y: typeof req.body?.y === 'number' ? req.body.y : undefined,
      text: typeof req.body?.text === 'string' ? req.body.text : undefined,
      key: typeof req.body?.key === 'string' ? req.body.key : undefined,
      deltaY: typeof req.body?.deltaY === 'number' ? req.body.deltaY : undefined,
    });

    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ state: result.state });
  });

  app.post('/api/session/:id/viewport', async (req, res) => {
    const width = Number(req.body?.width);
    const height = Number(req.body?.height);
    if (!Number.isFinite(width) || !Number.isFinite(height)) {
      res.status(400).json({ error: 'Valid numeric width and height are required.' });
      return;
    }
    const result = await setSessionViewport(req.params.id, width, height);
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }
    res.json({ state: result.state });
  });

  app.post('/api/session/:id/clear', (req, res) => {
    const ok = clearSessionBuffer(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Browser session not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/session/:id/capture', async (req, res) => {
    const pageName = typeof req.body?.pageName === 'string' ? req.body.pageName : undefined;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
    const clearAfter = req.body?.clearAfter !== false;
    const result = await capturePageSnapshot(req.params.id, { pageName, clearAfter, notes });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ capturedPage: result.capturedPage });
  });

  app.delete('/api/session/:id', async (req, res) => {
    await closeSession(req.params.id);
    res.json({ ok: true });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NetCraft server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
