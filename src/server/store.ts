import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  getWatchMeta,
  MIN_ACTIVE_FINISH_SEC,
  REGION_LABELS,
} from '../shared/config.ts';
import {
  sanitizePlainText,
  validateKeeperHandle,
  validateStormName,
} from '../shared/moderation.ts';
import { generateVerifiedStorm, getNightNumber } from '../shared/storm.ts';
import type {
  FinishPayload,
  FinishResponse,
  GameMode,
  HarborNightRecord,
  InitPayload,
  KeeperEntry,
  RegionId,
  StartPayload,
  StormData,
  StormNameCandidate,
  UserPrefs,
} from '../shared/types.ts';

interface StoredCandidate {
  id: string;
  name: string;
  authorId: string;
  authorHandle: string;
  voterIds: string[];
  createdAt: string;
}

interface StoredRun {
  userId: string;
  handle: string;
  saved: number;
  crashed: number;
  score?: number;
  buoysLitCount?: number;
  maxComboStreak?: number;
  shipOutcomes?: Array<'saved' | 'flare' | 'crashed'>;
  topCrashRegion: RegionId | null;
  finishedAt: string;
}

interface StoredDay {
  dateUtc: string;
  storm: StormData;
  crashCells: Record<string, number>;
  crashRegions: Record<string, number>;
  totalSaved: number;
  totalCrashed: number;
  runsByUser: Record<string, StoredRun>;
  commenterNames: string[];
  stormCandidates: StoredCandidate[];
  harborLogs: Array<{ handle: string; line: string; createdAt: string }>;
  rolledUp: boolean;
}

interface StoredUser {
  id: string;
  handle: string;
  streak: number;
  lastDay: string | null;
  bestScore: number;
  unlockedWatch: number;
  clearedWatches: number[];
  watchBests: Record<number, number>;
  prefs: UserPrefs;
  audioV2?: boolean;
}

interface ActiveToken {
  token: string;
  userId: string;
  dateUtc: string;
  practice: boolean;
  mode: GameMode;
  watchLevel: number;
  storm: StormData;
  startedAtMs: number;
  used: boolean;
}

interface StoreData {
  days: Record<string, StoredDay>;
  users: Record<string, StoredUser>;
  harbor: {
    totalSaved: number;
    windowsByNight: HarborNightRecord[];
  };
  activeTokens: Record<string, ActiveToken>;
}

const SCOPE_ID = 'night-shift-harbor';
const PRIMARY_DATA_DIR = path.resolve(process.cwd(), '.data');
const FALLBACK_DATA_DIR = '/tmp/.night-shift-data';
const STORE_FILENAME = 'night-shift-store.json';

function resolveInitialStorePath(): string {
  const primary = path.resolve(PRIMARY_DATA_DIR, STORE_FILENAME);
  if (fs.existsSync(primary)) return primary;
  const fallback = path.resolve(FALLBACK_DATA_DIR, STORE_FILENAME);
  if (fs.existsSync(fallback)) return fallback;
  return primary;
}

export function getUtcDateString(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function getYesterdayUtc(dateUtc: string): string {
  const ms = Date.parse(`${dateUtc}T00:00:00Z`);
  return new Date(ms - 86_400_000).toISOString().slice(0, 10);
}

export function getNextUtcRolloverMs(dateUtc: string): number {
  const ms = Date.parse(`${dateUtc}T00:00:00Z`);
  return ms + 86_400_000;
}

function createInitialStore(): StoreData {
  return {
    days: {},
    users: {},
    harbor: {
      totalSaved: 0,
      windowsByNight: [{ dateUtc: 'baseline', windowsLit: 18 }],
    },
    activeTokens: {},
  };
}

class NightShiftStore {
  private data: StoreData;

  constructor() {
    this.data = this.loadFromDisk();
  }

  private loadFromDisk(): StoreData {
    try {
      const storePath = resolveInitialStorePath();
      if (fs.existsSync(storePath)) {
        const raw = fs.readFileSync(storePath, 'utf8');
        const parsed = JSON.parse(raw) as StoreData;
        if (parsed && typeof parsed === 'object' && parsed.days && parsed.users) {
          return {
            days: parsed.days,
            users: parsed.users,
            harbor: parsed.harbor ?? {
              totalSaved: 0,
              windowsByNight: [{ dateUtc: 'baseline', windowsLit: 18 }],
            },
            activeTokens: parsed.activeTokens ?? {},
          };
        }
      }
    } catch {
      // Fallback to fresh store
    }
    return createInitialStore();
  }

  private persist(): void {
    const serialized = JSON.stringify(this.data, null, 2);
    for (const dir of [PRIMARY_DATA_DIR, FALLBACK_DATA_DIR]) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        const targetPath = path.resolve(dir, STORE_FILENAME);
        const tmpPath = `${targetPath}.${process.pid}.tmp`;
        fs.writeFileSync(tmpPath, serialized, 'utf8');
        fs.renameSync(tmpPath, targetPath);
        return;
      } catch {
        // Try next writable directory or stay in-memory
      }
    }
  }

  public getOrCreateUser(userId: string, preferredHandle?: string): StoredUser {
    let user = this.data.users[userId];
    const cleanPreferred =
      typeof preferredHandle === 'string' && preferredHandle.trim().length > 0
        ? validateKeeperHandle(preferredHandle)
        : null;
    if (!user) {
      const suffix = userId.slice(0, 4).toLowerCase();
      user = {
        id: userId,
        handle: cleanPreferred || `keeper-${suffix}`,
        streak: 0,
        lastDay: null,
        bestScore: 0,
        unlockedWatch: 5,
        clearedWatches: [],
        watchBests: {},
        prefs: {
          muted: false,
          reducedMotion: false,
          highContrast: false,
          seenBriefing: false,
        },
        audioV2: true,
      };
      this.data.users[userId] = user;
      this.persist();
    } else {
      let dirty = false;
      if (cleanPreferred && user.handle.startsWith('keeper-') && user.handle !== cleanPreferred) {
        user.handle = cleanPreferred;
        dirty = true;
      }
      // Ensure Watches 1-5 are all directly accessible; clearing Watch 5 unlocks Deep Watch 6+
      if (typeof user.unlockedWatch !== 'number' || user.unlockedWatch < 5) {
        user.unlockedWatch = 5;
        dirty = true;
      }
      if (!Array.isArray(user.clearedWatches)) {
        user.clearedWatches = [];
        dirty = true;
      }
      if (!user.watchBests || typeof user.watchBests !== 'object') {
        user.watchBests = {};
        dirty = true;
      }
      if (typeof user.prefs.seenBriefing !== 'boolean') {
        user.prefs.seenBriefing = false;
        dirty = true;
      }
      if (!user.audioV2) {
        user.prefs.muted = false;
        user.audioV2 = true;
        dirty = true;
      }
      if (dirty) {
        this.persist();
      }
    }
    return user;
  }

  public ensureDay(dateUtc = getUtcDateString()): StoredDay {
    const existing = this.data.days[dateUtc];
    if (
      existing &&
      typeof existing.storm.gustyWind === 'boolean' &&
      typeof existing.storm.maxWrecks === 'number' &&
      typeof existing.storm.dailyFeatureName === 'string' &&
      Array.isArray(existing.storm.buoys) &&
      existing.storm.buoys.length === 2 &&
      existing.storm.buoys[0] &&
      existing.storm.buoys[0].radius <= 40 &&
      Array.isArray(existing.storm.rocks) &&
      existing.storm.rocks.length >= 7 &&
      existing.storm.spawns[0] &&
      typeof existing.storm.spawns[0].initialOffset === 'number' &&
      typeof existing.storm.spawns[0].hasFlare === 'boolean' &&
      Array.isArray(existing.storm.currents)
    ) {
      return existing;
    }

    const yesterdayUtc = getYesterdayUtc(dateUtc);
    const yesterday = this.data.days[yesterdayUtc];

    let yesterdayCrashDigest = 'initial';
    let topCrashCells: string[] = [];
    let yesterdaySaveRate: number | null = null;
    let stormNameOverride: string | null = null;
    let stormCreditOverride: string | null = null;

    if (yesterday) {
      yesterday.rolledUp = true;
      const sortedCells = Object.entries(yesterday.crashCells)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 5);
      if (sortedCells.length > 0) {
        topCrashCells = sortedCells.map(([cell]) => cell);
        yesterdayCrashDigest = sortedCells
          .map(([cell, count]) => `${cell}:${count}`)
          .join(',');
      }

      const totalAttempts = yesterday.totalSaved + yesterday.totalCrashed;
      if (totalAttempts > 0) {
        yesterdaySaveRate = yesterday.totalSaved / totalAttempts;
      }

      if (yesterday.stormCandidates.length > 0) {
        const sortedCandidates = [...yesterday.stormCandidates].sort(
          (a, b) =>
            b.voterIds.length - a.voterIds.length ||
            a.createdAt.localeCompare(b.createdAt)
        );
        const winner = sortedCandidates[0];
        const check = validateStormName(winner.name);
        if (check.ok && check.cleaned) {
          stormNameOverride = check.cleaned;
          stormCreditOverride = winner.authorHandle;
        }
      }
    }

    const { storm, fairness } = generateVerifiedStorm({
      scopeId: SCOPE_ID,
      dateUtc,
      yesterdayCrashDigest,
      topCrashCells,
      yesterdaySaveRate,
      stormNameOverride,
      stormCreditOverride,
      mode: 'daily',
      watchLevel: 1,
    });

    console.info(
      `[night-shift] Generated Night ${storm.nightNumber} (${dateUtc}) "${storm.name}" · fairness ${(fairness.averageSaveRate * 100).toFixed(1)}% · fallback=${storm.fallbackUsed ?? 'none'}`
    );

    const day: StoredDay = existing
      ? { ...existing, storm }
      : {
          dateUtc,
          storm,
          crashCells: {},
          crashRegions: {},
          totalSaved: 0,
          totalCrashed: 0,
          runsByUser: {},
          commenterNames: [],
          stormCandidates: [],
          harborLogs: [],
          rolledUp: false,
        };

    this.data.days[dateUtc] = day;
    this.persist();
    return day;
  }

  private getTopCrashRegion(regions: Record<string, number>): RegionId | null {
    const entries = Object.entries(regions);
    if (entries.length === 0) return null;
    entries.sort((a, b) => b[1] - a[1]);
    return entries[0][0] as RegionId;
  }

  private getYesterdayRecap(dateUtc: string): string | null {
    const yesterdayUtc = getYesterdayUtc(dateUtc);
    const yesterday = this.data.days[yesterdayUtc];
    if (!yesterday) return null;
    const topRegion = this.getTopCrashRegion(yesterday.crashRegions);
    if (topRegion) {
      return `Most ships were lost off ${REGION_LABELS[topRegion]} on Night ${yesterday.storm.nightNumber}.`;
    }
    if (yesterday.totalSaved > 0) {
      return `${yesterday.totalSaved} ships reached the harbor on Night ${yesterday.storm.nightNumber}.`;
    }
    return null;
  }

  private buildKeepersStrip(day: StoredDay, userId: string): KeeperEntry[] {
    const runs = Object.values(day.runsByUser).sort(
      (a, b) => b.saved - a.saved || a.finishedAt.localeCompare(b.finishedAt)
    );
    return runs.slice(0, 5).map((r) => ({
      handle: r.handle,
      saved: r.saved,
      isSelf: r.userId === userId,
    }));
  }

  private buildCandidates(day: StoredDay, userId: string): StormNameCandidate[] {
    return [...day.stormCandidates]
      .sort(
        (a, b) =>
          b.voterIds.length - a.voterIds.length ||
          a.createdAt.localeCompare(b.createdAt)
      )
      .slice(0, 8)
      .map((c) => ({
        id: c.id,
        name: c.name,
        author: c.authorHandle,
        votes: c.voterIds.length,
        votedByMe: c.voterIds.includes(userId),
      }));
  }

  public getInitPayload(userId: string): InitPayload {
    const dateUtc = getUtcDateString();
    const day = this.ensureDay(dateUtc);
    const user = this.getOrCreateUser(userId);
    const existingRun = day.runsByUser[userId] ?? null;

    const yesterdayUtc = getYesterdayUtc(dateUtc);
    let effectiveStreak = user.streak;
    if (user.lastDay && user.lastDay !== dateUtc && user.lastDay !== yesterdayUtc) {
      effectiveStreak = 0;
    }

    return {
      dateUtc,
      nightNumber: getNightNumber(dateUtc),
      nextUtcRolloverMs: getNextUtcRolloverMs(dateUtc),
      storm: day.storm,
      userHandle: user.handle,
      streak: effectiveStreak,
      bestScore: user.bestScore,
      unlockedWatch: user.unlockedWatch,
      clearedWatches: user.clearedWatches,
      watchBests: user.watchBests,
      playedToday: Boolean(existingRun),
      todayRun: existingRun
        ? {
            saved: existingRun.saved,
            crashed: existingRun.crashed,
            score: existingRun.score,
            buoysLitCount: existingRun.buoysLitCount,
            maxComboStreak: existingRun.maxComboStreak,
            shipOutcomes: existingRun.shipOutcomes,
            topCrashRegion: existingRun.topCrashRegion,
            finishedAt: existingRun.finishedAt,
          }
        : null,
      harborTotalSaved: this.data.harbor.totalSaved,
      harborWindows: this.data.harbor.windowsByNight.slice(-14),
      keepersTonight: this.buildKeepersStrip(day, userId),
      commenterNames: day.commenterNames.slice(0, 40),
      stormCandidates: this.buildCandidates(day, userId),
      yesterdayRecap: this.getYesterdayRecap(dateUtc),
      prefs: user.prefs,
    };
  }

  public startShift(
    userId: string,
    requestedPractice: boolean,
    mode: GameMode = 'daily',
    requestedWatchLevel = 1
  ):
    | { ok: true; payload: StartPayload; storm: StormData }
    | { ok: false; error: string } {
    const dateUtc = getUtcDateString();
    const day = this.ensureDay(dateUtc);
    const user = this.getOrCreateUser(userId);

    const safeLevel = Math.max(1, Math.floor(requestedWatchLevel));
    let storm: StormData;

    if (mode === 'watch') {
      if (safeLevel > user.unlockedWatch) {
        return {
          ok: false,
          error: `Clear Watch ${user.unlockedWatch} first to unlock Watch ${safeLevel}.`,
        };
      }
      const generated = generateVerifiedStorm({
        scopeId: SCOPE_ID,
        dateUtc,
        yesterdayCrashDigest: day.storm.crashDigest,
        topCrashCells: [],
        mode: 'watch',
        watchLevel: safeLevel,
      });
      storm = generated.storm;
    } else {
      const alreadyPlayed = Boolean(day.runsByUser[userId]);
      if (!requestedPractice && alreadyPlayed) {
        return {
          ok: false,
          error: 'Today’s scored shift is already complete.',
        };
      }
      storm = day.storm;
    }

    const now = Date.now();
    for (const [key, tok] of Object.entries(this.data.activeTokens)) {
      if (now - tok.startedAtMs > 10_800_000) {
        delete this.data.activeTokens[key];
      }
    }

    const token = crypto.randomBytes(18).toString('hex');
    this.data.activeTokens[token] = {
      token,
      userId,
      dateUtc,
      practice: mode === 'watch' ? true : requestedPractice,
      mode,
      watchLevel: safeLevel,
      storm,
      startedAtMs: now,
      used: false,
    };
    this.persist();

    return {
      ok: true,
      payload: {
        token,
        startedAtMs: now,
        dateUtc,
        practice: mode === 'watch' ? true : requestedPractice,
        mode,
        watchLevel: safeLevel,
      },
      storm,
    };
  }

  public finishShift(
    userId: string,
    body: FinishPayload
  ): { ok: true; response: FinishResponse } | { ok: false; error: string } {
    const tokenRecord = this.data.activeTokens[body.token];
    if (!tokenRecord || tokenRecord.userId !== userId || tokenRecord.used) {
      return { ok: false, error: 'Shift token is missing or expired.' };
    }

    const day = this.ensureDay(tokenRecord.dateUtc);
    const user = this.getOrCreateUser(userId);
    const storm = tokenRecord.storm;
    const crashCount = Array.isArray(body.crashCells) ? body.crashCells.length : 0;
    const failedByWrecks =
      tokenRecord.mode === 'watch' &&
      storm.maxWrecks > 0 &&
      crashCount >= storm.maxWrecks;
    const minDuration = failedByWrecks
      ? 4
      : tokenRecord.mode === 'watch'
      ? Math.max(20, getWatchMeta(tokenRecord.watchLevel).durationSec - 4)
      : MIN_ACTIVE_FINISH_SEC;

    if (
      typeof body.activeElapsedSec !== 'number' ||
      !Number.isFinite(body.activeElapsedSec) ||
      body.activeElapsedSec < minDuration
    ) {
      return { ok: false, error: 'Shift ended before full watch duration.' };
    }

    const maxShips = storm.spawns.length;
    if (
      typeof body.savedCount !== 'number' ||
      !Number.isInteger(body.savedCount) ||
      body.savedCount < 0 ||
      body.savedCount > maxShips
    ) {
      return { ok: false, error: 'Invalid saved ship count.' };
    }

    const crashCells = Array.isArray(body.crashCells) ? body.crashCells : [];
    if (crashCells.length > maxShips) {
      return { ok: false, error: 'Invalid crash count.' };
    }
    for (const cell of crashCells) {
      if (typeof cell !== 'string' || !/^c([0-9]|1[0-1])_[0-7]$/.test(cell)) {
        return { ok: false, error: 'Crash cell out of bounds.' };
      }
    }

    const crashRegions = Array.isArray(body.crashRegions) ? body.crashRegions : [];
    const validRegionSet = new Set<RegionId>([
      'the-teeth',
      'the-shallows',
      'the-bell-rocks',
      'the-outer-shoal',
    ]);

    tokenRecord.used = true;

    const runRegionCounts: Record<string, number> = {};
    for (const r of crashRegions) {
      if (validRegionSet.has(r)) {
        runRegionCounts[r] = (runRegionCounts[r] ?? 0) + 1;
      }
    }
    const topCrashRegion = this.getTopCrashRegion(runRegionCounts);

    let watchCleared = false;
    if (tokenRecord.mode === 'watch') {
      const level = tokenRecord.watchLevel;
      watchCleared =
        body.savedCount >= storm.requiredSaves &&
        (storm.maxWrecks <= 0 || crashCells.length < storm.maxWrecks);
      const prevBest = user.watchBests[level] ?? 0;
      user.watchBests[level] = Math.max(prevBest, body.savedCount);
      if (watchCleared) {
        if (!user.clearedWatches.includes(level)) {
          user.clearedWatches.push(level);
          user.clearedWatches.sort((a, b) => a - b);
        }
        if (level >= user.unlockedWatch) {
          user.unlockedWatch = level + 1;
        }
      }
      this.data.harbor.totalSaved += body.savedCount;
    } else if (!tokenRecord.practice && !day.runsByUser[userId]) {
      const finishedAt = new Date().toISOString();
      const safeOutcomes = Array.isArray(body.shipOutcomes)
        ? body.shipOutcomes
            .filter(
              (o): o is 'saved' | 'flare' | 'crashed' =>
                o === 'saved' || o === 'flare' || o === 'crashed'
            )
            .slice(0, maxShips)
        : undefined;
      day.runsByUser[userId] = {
        userId,
        handle: user.handle,
        saved: body.savedCount,
        crashed: crashCells.length,
        score:
          typeof body.score === 'number' && Number.isFinite(body.score)
            ? Math.max(0, Math.floor(body.score))
            : undefined,
        buoysLitCount:
          typeof body.buoysLitCount === 'number' && Number.isFinite(body.buoysLitCount)
            ? Math.max(0, Math.floor(body.buoysLitCount))
            : undefined,
        maxComboStreak:
          typeof body.maxComboStreak === 'number' && Number.isFinite(body.maxComboStreak)
            ? Math.max(0, Math.floor(body.maxComboStreak))
            : undefined,
        shipOutcomes: safeOutcomes,
        topCrashRegion,
        finishedAt,
      };
      day.totalSaved += body.savedCount;
      day.totalCrashed += crashCells.length;

      for (const cell of crashCells) {
        day.crashCells[cell] = (day.crashCells[cell] ?? 0) + 1;
      }
      for (const r of crashRegions) {
        if (validRegionSet.has(r)) {
          day.crashRegions[r] = (day.crashRegions[r] ?? 0) + 1;
        }
      }

      const yesterdayUtc = getYesterdayUtc(day.dateUtc);
      if (user.lastDay === yesterdayUtc) {
        user.streak += 1;
      } else if (user.lastDay !== day.dateUtc) {
        user.streak = 1;
      }
      user.lastDay = day.dateUtc;
      user.bestScore = Math.max(user.bestScore, body.savedCount);

      this.data.harbor.totalSaved += body.savedCount;
      const existingNight = this.data.harbor.windowsByNight.find(
        (w) => w.dateUtc === day.dateUtc
      );
      if (existingNight) {
        existingNight.windowsLit += body.savedCount;
      } else {
        this.data.harbor.windowsByNight.push({
          dateUtc: day.dateUtc,
          windowsLit: body.savedCount,
        });
      }
      if (this.data.harbor.windowsByNight.length > 24) {
        this.data.harbor.windowsByNight = this.data.harbor.windowsByNight.slice(-24);
      }

      if (!day.commenterNames.includes(user.handle) && day.commenterNames.length < 40) {
        day.commenterNames.push(user.handle);
      }
    }

    this.persist();

    return {
      ok: true,
      response: {
        ok: true,
        mode: tokenRecord.mode,
        watchLevel: tokenRecord.watchLevel,
        watchCleared,
        unlockedWatch: user.unlockedWatch,
        clearedWatches: user.clearedWatches,
        watchBests: user.watchBests,
        savedCount: body.savedCount,
        crashedCount: crashCells.length,
        streak: user.streak,
        bestScore: user.bestScore,
        playedToday: Boolean(day.runsByUser[userId]),
        topCrashRegion,
        harborTotalSaved: this.data.harbor.totalSaved,
        harborWindows: this.data.harbor.windowsByNight.slice(-14),
        keepersTonight: this.buildKeepersStrip(day, userId),
        stormCandidates: this.buildCandidates(day, userId),
      },
    };
  }

  public submitStormName(
    userId: string,
    rawName: string,
    rawHandle?: string
  ):
    | { ok: true; candidates: StormNameCandidate[]; handle: string }
    | { ok: false; error: string } {
    const check = validateStormName(rawName);
    if (!check.ok || !check.cleaned) {
      return { ok: false, error: check.reason ?? 'Invalid storm name.' };
    }

    const dateUtc = getUtcDateString();
    const day = this.ensureDay(dateUtc);
    const user = this.getOrCreateUser(userId);

    if (typeof rawHandle === 'string' && rawHandle.trim().length > 0) {
      const nextHandle = validateKeeperHandle(rawHandle);
      user.handle = nextHandle;
      if (day.runsByUser[userId]) {
        day.runsByUser[userId].handle = nextHandle;
      }
    }

    const existingSame = day.stormCandidates.find(
      (c) => c.name.toLowerCase() === check.cleaned!.toLowerCase()
    );
    if (existingSame) {
      if (!existingSame.voterIds.includes(userId)) {
        existingSame.voterIds.push(userId);
      }
    } else {
      const userCount = day.stormCandidates.filter(
        (c) => c.authorId === userId
      ).length;
      if (userCount >= 3) {
        return {
          ok: false,
          error: 'You have already proposed three names tonight.',
        };
      }
      day.stormCandidates.push({
        id: crypto.randomBytes(8).toString('hex'),
        name: check.cleaned,
        authorId: userId,
        authorHandle: user.handle,
        voterIds: [userId],
        createdAt: new Date().toISOString(),
      });
    }

    if (!day.commenterNames.includes(user.handle) && day.commenterNames.length < 40) {
      day.commenterNames.push(user.handle);
    }

    this.persist();
    return {
      ok: true,
      candidates: this.buildCandidates(day, userId),
      handle: user.handle,
    };
  }

  public toggleCandidateVote(
    userId: string,
    candidateId: string
  ): { ok: true; candidates: StormNameCandidate[] } | { ok: false; error: string } {
    const dateUtc = getUtcDateString();
    const day = this.ensureDay(dateUtc);
    const candidate = day.stormCandidates.find((c) => c.id === candidateId);
    if (!candidate) {
      return { ok: false, error: 'Candidate not found.' };
    }

    const idx = candidate.voterIds.indexOf(userId);
    if (idx >= 0) {
      candidate.voterIds.splice(idx, 1);
    } else {
      candidate.voterIds.push(userId);
    }

    this.persist();
    return {
      ok: true,
      candidates: this.buildCandidates(day, userId),
    };
  }

  public addHarborLog(userId: string, rawLine: string): { ok: true } {
    const dateUtc = getUtcDateString();
    const day = this.ensureDay(dateUtc);
    const user = this.getOrCreateUser(userId);
    const cleaned = sanitizePlainText(rawLine).slice(0, 120);
    if (cleaned.length > 0) {
      day.harborLogs.push({
        handle: user.handle,
        line: cleaned,
        createdAt: new Date().toISOString(),
      });
      if (day.harborLogs.length > 100) {
        day.harborLogs = day.harborLogs.slice(-100);
      }
    }
    if (!day.commenterNames.includes(user.handle) && day.commenterNames.length < 40) {
      day.commenterNames.push(user.handle);
    }
    this.persist();
    return { ok: true };
  }

  public updatePrefs(
    userId: string,
    partial: Partial<UserPrefs>
  ): UserPrefs {
    const user = this.getOrCreateUser(userId);
    if (typeof partial.muted === 'boolean') user.prefs.muted = partial.muted;
    if (typeof partial.reducedMotion === 'boolean') {
      user.prefs.reducedMotion = partial.reducedMotion;
    }
    if (typeof partial.highContrast === 'boolean') {
      user.prefs.highContrast = partial.highContrast;
    }
    if (typeof partial.seenBriefing === 'boolean') {
      user.prefs.seenBriefing = partial.seenBriefing;
    }
    this.persist();
    return user.prefs;
  }

  public getHarborSummary(userId: string): {
    harborTotalSaved: number;
    harborWindows: HarborNightRecord[];
    keepersTonight: KeeperEntry[];
  } {
    const day = this.ensureDay(getUtcDateString());
    return {
      harborTotalSaved: this.data.harbor.totalSaved,
      harborWindows: this.data.harbor.windowsByNight.slice(-14),
      keepersTonight: this.buildKeepersStrip(day, userId),
    };
  }
}

export const store = new NightShiftStore();
