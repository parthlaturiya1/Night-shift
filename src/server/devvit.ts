import {
  context,
  createServer,
  getServerPort,
  reddit,
} from '@devvit/web/server';
import { createNightShiftApp } from './app.ts';

const app = createNightShiftApp({
  resolvePlatformIdentity: async () => {
    try {
      const userId = context.userId;
      if (!userId) return null;
      let username: string | undefined;
      try {
        username = await reddit.getCurrentUsername();
      } catch {
        username = undefined;
      }
      return { userId, username };
    } catch {
      return null;
    }
  },
});

async function submitHarborPost() {
  const { subredditName } = context;
  if (!subredditName) {
    throw new Error('Missing subredditName in Devvit context.');
  }
  return await reddit.submitCustomPost({
    subredditName,
    title: 'Night Shift — Daily Lighthouse Watch',
    entry: 'default',
  });
}

app.post('/internal/on-app-install', async (_req, res) => {
  try {
    const post = await submitHarborPost();
    res.json({
      status: 'success',
      message: `Night Shift harbor post created in r/${context.subredditName}: ${post.id}`,
    });
  } catch (err) {
    console.error('Error creating post on install:', err);
    res.status(400).json({
      status: 'error',
      message: 'Failed to create initial Night Shift post.',
    });
  }
});

app.post('/internal/menu/post-create', async (_req, res) => {
  try {
    const post = await submitHarborPost();
    res.json({
      navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
    });
  } catch (err) {
    console.error('Error creating post from menu:', err);
    res.status(400).json({
      status: 'error',
      message: 'Failed to create Night Shift post.',
    });
  }
});

const port = getServerPort();
const server = createServer(app);
server.on('error', (err) => {
  console.error('Devvit server error:', err);
});
server.listen(port);
