import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { getUtcDateString, store } from './store.ts';
import type { FinishPayload, UserPrefs } from '../shared/types.ts';

export interface PlatformIdentity {
  userId?: string;
  username?: string;
}

export interface NightShiftAppOptions {
  resolvePlatformIdentity?: (
    req: express.Request
  ) => Promise<PlatformIdentity | null> | PlatformIdentity | null;
}

const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const COOKIE_NAME = 'ns_keeper';

function signId(id: string): string {
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(id)
    .digest('hex')
    .slice(0, 24);
  return `${id}.${sig}`;
}

function verifySignedId(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const id = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!/^[a-f0-9]{16,32}$/.test(id) || !/^[a-f0-9]{24}$/.test(sig)) {
    return null;
  }
  const expected = signId(id).slice(dot + 1);
  if (
    sig.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  ) {
    return null;
  }
  return id;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      const k = part.slice(0, eq).trim();
      const v = decodeURIComponent(part.slice(eq + 1).trim());
      out[k] = v;
    }
  }
  return out;
}

export function createNightShiftApp(
  options: NightShiftAppOptions = {}
): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      "frame-ancestors 'self' https://*.reddit.com https://*.devvit.net https://*.ai.studio https://*.google.com"
    );
    next();
  });
  app.use(express.json({ limit: '32kb' }));

  // Startup storm generation and fairness verification
  store.ensureDay(getUtcDateString());

  async function resolveKeeperId(
    req: express.Request,
    res: express.Response
  ): Promise<string> {
    if (options.resolvePlatformIdentity) {
      try {
        const plat = await options.resolvePlatformIdentity(req);
        const cleanPlatId = (plat?.userId ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        if (cleanPlatId.length >= 4 && cleanPlatId.length <= 48) {
          const scopedId = `rd_${cleanPlatId}`;
          store.getOrCreateUser(scopedId, plat?.username);
          return scopedId;
        }
      } catch {
        // Fall through to header/cookie fallback
      }
    }

    const rawRedditId =
      (typeof req.headers['x-devvit-user-id'] === 'string' &&
        req.headers['x-devvit-user-id']) ||
      (typeof req.headers['x-reddit-user-id'] === 'string' &&
        req.headers['x-reddit-user-id']) ||
      '';
    const cleanRedditId = rawRedditId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (cleanRedditId.length >= 4 && cleanRedditId.length <= 48) {
      const rawRedditHandle =
        (typeof req.headers['x-devvit-username'] === 'string' &&
          req.headers['x-devvit-username']) ||
        (typeof req.headers['x-reddit-username'] === 'string' &&
          req.headers['x-reddit-username']) ||
        undefined;
      const scopedId = `rd_${cleanRedditId}`;
      store.getOrCreateUser(scopedId, rawRedditHandle);
      return scopedId;
    }

    const cookies = parseCookies(req.headers.cookie);
    const verified = verifySignedId(cookies[COOKIE_NAME]);
    if (verified) return verified;

    const newId = crypto.randomBytes(12).toString('hex');
    const signed = signId(newId);
    const isHttps =
      req.secure || req.headers['x-forwarded-proto'] === 'https';

    const parts = [
      `${COOKIE_NAME}=${encodeURIComponent(signed)}`,
      'Path=/',
      'HttpOnly',
      'Max-Age=31536000',
    ];
    if (isHttps) {
      parts.push('SameSite=None', 'Secure', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
    return newId;
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, name: 'night-shift', version: '1.0.0' });
  });

  app.get('/api/thumbnail', (_req, res) => {
    const publicThumb = path.resolve(
      process.cwd(),
      'public',
      'night-shift-thumbnail.jpg'
    );
    res.download(publicThumb, 'night-shift-thumbnail.jpg', (err) => {
      if (err && !res.headersSent) {
        res.status(404).json({ error: 'Thumbnail not found.' });
      }
    });
  });

  app.get('/api/demo-video', (_req, res) => {
    const publicVideo = path.resolve(
      process.cwd(),
      'public',
      'night-shift-demo.mp4'
    );
    res.download(publicVideo, 'night-shift-demo.mp4', (err) => {
      if (err && !res.headersSent) {
        res.status(404).json({ error: 'Demo video not found.' });
      }
    });
  });

  app.get('/api/init', async (req, res) => {
    const userId = await resolveKeeperId(req, res);
    res.json(store.getInitPayload(userId));
  });

  app.post('/api/start', async (req, res) => {
    const userId = await resolveKeeperId(req, res);
    const practice = Boolean(req.body?.practice);
    const mode = req.body?.mode === 'watch' ? 'watch' : 'daily';
    const watchLevel =
      typeof req.body?.watchLevel === 'number' &&
      Number.isFinite(req.body.watchLevel)
        ? Math.max(1, Math.min(50, Math.floor(req.body.watchLevel)))
        : 1;
    const result = store.startShift(userId, practice, mode, watchLevel);
    if (!result.ok) {
      res.status(409).json({ error: result.error });
      return;
    }
    res.json({ ...result.payload, storm: result.storm });
  });

  app.post('/api/finish', async (req, res) => {
    const userId = await resolveKeeperId(req, res);
    const payload = req.body as FinishPayload;
    if (!payload || typeof payload.token !== 'string') {
      res.status(400).json({ error: 'Invalid shift payload.' });
      return;
    }
    const result = store.finishShift(userId, payload);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result.response);
  });

  app.get('/api/harbor', async (req, res) => {
    const userId = await resolveKeeperId(req, res);
    res.json(store.getHarborSummary(userId));
  });

  app.post('/api/storm-name', async (req, res) => {
    const userId = await resolveKeeperId(req, res);
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    const handle =
      typeof req.body?.handle === 'string' ? req.body.handle : undefined;
    const result = store.submitStormName(userId, name, handle);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/storm-name/vote', async (req, res) => {
    const userId = await resolveKeeperId(req, res);
    const candidateId =
      typeof req.body?.candidateId === 'string' ? req.body.candidateId : '';
    const result = store.toggleCandidateVote(userId, candidateId);
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/harbor-log', async (req, res) => {
    const userId = await resolveKeeperId(req, res);
    const line = typeof req.body?.line === 'string' ? req.body.line : '';
    res.json(store.addHarborLog(userId, line));
  });

  app.post('/api/prefs', async (req, res) => {
    const userId = await resolveKeeperId(req, res);
    const body = (req.body ?? {}) as Partial<UserPrefs>;
    res.json({ prefs: store.updatePrefs(userId, body) });
  });

  return app;
}
