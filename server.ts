import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  captureProxyPageSnapshot,
  clearProxyBuffer,
  createProxySession,
  deleteProxySession,
  getProxySession,
  handleProxyRequest,
  subscribeToProxySession,
} from './server/proxyManager.ts';
import { validatePublicTargetUrl } from './server/urlGuard.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();

  // Reverse-proxy route handles raw bodies directly without JSON parsing interference
  app.all('/api/proxy', express.raw({ type: '*/*', limit: '5mb' }), (req, res) => {
    void handleProxyRequest(req, res);
  });

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/session', (_req, res) => {
    const session = createProxySession();
    res.status(201).json({ sessionId: session.id });
  });

  app.get('/api/session/:id/events', (req, res) => {
    const session = getProxySession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const unsubscribe = subscribeToProxySession(session, res);
    req.on('close', unsubscribe);
  });

  app.post('/api/session/:id/validate', async (req, res) => {
    const session = getProxySession(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const check = await validatePublicTargetUrl(rawUrl);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    res.json({ url: check.url.toString() });
  });

  app.post('/api/session/:id/clear', (req, res) => {
    const ok = clearProxyBuffer(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/session/:id/capture', (req, res) => {
    const pageName = typeof req.body?.pageName === 'string' ? req.body.pageName : undefined;
    const url = typeof req.body?.url === 'string' ? req.body.url : undefined;
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const loadTimeMs = typeof req.body?.loadTimeMs === 'number' ? req.body.loadTimeMs : null;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
    const clearAfter = req.body?.clearAfter !== false;

    const result = captureProxyPageSnapshot(req.params.id, {
      pageName,
      url,
      title,
      loadTimeMs,
      clearAfter,
      notes,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ capturedPage: result.capturedPage });
  });

  app.delete('/api/session/:id', (req, res) => {
    deleteProxySession(req.params.id);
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
