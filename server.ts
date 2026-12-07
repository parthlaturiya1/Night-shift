import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createNightShiftApp } from './src/server/app.ts';

const PORT = Number(process.env.PORT || 3000);

async function startServer(): Promise<void> {
  const app = createNightShiftApp();

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Night Shift server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Night Shift server:', err);
  process.exit(1);
});
