import { runFairnessCheck } from './bot.ts';
import {
  BUOY_LIGHT_RADIUS,
  DAILY_BEACON_NAMES,
  DAILY_FEATURES,
  EPOCH_DATE_UTC,
  FIELD_WIDTH,
  getWatchMeta,
  HARBOR_MOUTH_X,
  HARBOR_MOUTH_Y,
  LIGHTHOUSE_X,
  LIGHTHOUSE_Y,
  MAX_CRASH_HAZARD_RATIO,
  MAX_DIFFICULTY,
  MIN_DIFFICULTY,
  NEAR_MISS,
  PALETTE,
  RUN_DURATION,
  SEA_TOP_Y,
  SHORE_TOP_Y,
} from './config.ts';
import { STORM_NAME_FALLBACKS } from './moderation.ts';
import { hashString32, mulberry32 } from './prng.ts';
import {
  cellKeyToPoint,
  clamp,
  evaluateLanePosition,
  getRegionForPoint,
} from './sim.ts';
import type {
  ChannelBuoy,
  DailyFeatureModifiers,
  FogBank,
  GameMode,
  Rock,
  ShipKind,
  SpawnSide,
  SpawnSpec,
  StormData,
  TideCurrent,
  Vec2,
} from './types.ts';

export interface GenerateStormOptions {
  scopeId: string;
  dateUtc: string;
  yesterdayCrashDigest: string;
  topCrashCells: string[];
  yesterdaySaveRate?: number | null;
  stormNameOverride?: string | null;
  stormCreditOverride?: string | null;
  mode?: GameMode;
  watchLevel?: number;
}

const SKY_TINTS = [
  PALETTE.night950,
  '#080F24',
  '#060C1D',
  '#091128',
  '#070E22',
] as const;

const ALL_SIDES: readonly SpawnSide[] = [
  'west',
  'east',
  'northwest',
  'northeast',
  'southwest',
  'southeast',
];

export function getNightNumber(dateUtc: string): number {
  const epochMs = Date.parse(`${EPOCH_DATE_UTC}T00:00:00Z`);
  const curMs = Date.parse(`${dateUtc}T00:00:00Z`);
  if (!Number.isFinite(epochMs) || !Number.isFinite(curMs)) return 1;
  const diffDays = Math.floor((curMs - epochMs) / 86_400_000);
  return Math.max(1, diffDays + 1);
}

const NEUTRAL_FEATURE_MODIFIERS: DailyFeatureModifiers = {
  beamMult: 1,
  focusRegenMult: 1,
  windMult: 1,
  currentMult: 1,
  fogExtra: 0,
  clipperBonus: 0,
};

function computeRawDifficulty(dateUtc: string, yesterdaySaveRate?: number | null): number {
  const dt = new Date(`${dateUtc}T00:00:00Z`);
  const day = Number.isNaN(dt.getUTCDay()) ? 1 : dt.getUTCDay();
  const nightNumber = getNightNumber(dateUtc);
  // Oscillating weekly wave so difficulty alternates between breather nights and surge nights
  const oscillatingCurve: Record<number, number> = {
    1: 0.30, // Mon: calm breather
    2: 0.70, // Tue: sharp surge
    3: 0.40, // Wed: dip
    4: 0.64, // Thu: climb
    5: 0.80, // Fri: peak gale
    6: 0.44, // Sat: easing off
    0: 0.68, // Sun: evening swell
  };
  let diff = oscillatingCurve[day] ?? 0.5;
  diff += Math.sin(nightNumber * 1.9) * 0.05;
  if (typeof yesterdaySaveRate === 'number' && Number.isFinite(yesterdaySaveRate)) {
    diff += (yesterdaySaveRate - 0.84) * 0.28;
  }
  return clamp(diff, MIN_DIFFICULTY, MAX_DIFFICULTY);
}

export function getDifficultyMeta(
  dateUtc: string,
  yesterdaySaveRate?: number | null
): {
  difficulty: number;
  difficultyLabel: string;
  difficultyTrend: 'up' | 'down' | 'steady';
} {
  const difficulty = computeRawDifficulty(dateUtc, yesterdaySaveRate);
  const ms = Date.parse(`${dateUtc}T00:00:00Z`);
  const prevUtc = Number.isFinite(ms)
    ? new Date(ms - 86_400_000).toISOString().slice(0, 10)
    : dateUtc;
  const prevDiff = computeRawDifficulty(prevUtc, null);
  const delta = difficulty - prevDiff;

  const difficultyTrend: 'up' | 'down' | 'steady' =
    delta > 0.05 ? 'up' : delta < -0.05 ? 'down' : 'steady';

  const difficultyLabel =
    difficulty < 0.42
      ? 'Calm Watch'
      : difficulty < 0.58
      ? 'Moderate Swell'
      : difficulty < 0.72
      ? 'Rough Seas'
      : 'Gale Warning';

  return { difficulty, difficultyLabel, difficultyTrend };
}

export function getDifficultyForDate(
  dateUtc: string,
  yesterdaySaveRate?: number | null
): number {
  return computeRawDifficulty(dateUtc, yesterdaySaveRate);
}

function buildRockVertices(rng: () => number, radius: number): Vec2[] {
  const count = 7 + Math.floor(rng() * 3);
  const verts: Vec2[] = [];
  for (let i = 0; i < count; i++) {
    const theta = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.25;
    const r = radius * (0.78 + rng() * 0.32);
    verts.push({
      x: Math.cos(theta) * r,
      y: Math.sin(theta) * r,
    });
  }
  return verts;
}

function makeCourseForSide(
  side: SpawnSide,
  rng: () => number,
  timeRemaining: number,
  speedMult: number
): {
  startX: number;
  startY: number;
  controlX: number;
  controlY: number;
  endX: number;
  endY: number;
} {
  let startX = 10;
  let startY = 210;
  let controlX = 140;
  let controlY = 290;

  // All incoming vessels enter from open lateral/upper-flank sea channels (y = 134..274)
  // within normal beam reach, never from the front/southern shore opposite the lighthouse.
  if (side === 'west') {
    startX = 6;
    startY = 182 + rng() * 62;
    controlX = 98 + rng() * 44;
    controlY = clamp(startY + 62 + (rng() - 0.5) * 32, 210, 358);
  } else if (side === 'east') {
    startX = FIELD_WIDTH - 6;
    startY = 182 + rng() * 62;
    controlX = FIELD_WIDTH - (98 + rng() * 44);
    controlY = clamp(startY + 62 + (rng() - 0.5) * 32, 210, 358);
  } else if (side === 'northwest') {
    startX = 34 + rng() * 64;
    startY = 134 + rng() * 42;
    controlX = clamp(startX + 48 + (rng() - 0.5) * 26, 68, 178);
    controlY = 248 + rng() * 56;
  } else if (side === 'northeast') {
    startX = FIELD_WIDTH - (34 + rng() * 64);
    startY = 134 + rng() * 42;
    controlX = clamp(startX - 48 + (rng() - 0.5) * 26, 262, FIELD_WIDTH - 68);
    controlY = 248 + rng() * 56;
  } else if (side === 'southwest') {
    startX = 6;
    startY = 238 + rng() * 34;
    controlX = 104 + rng() * 36;
    controlY = clamp(startY + 54 + (rng() - 0.5) * 24, 275, 368);
  } else {
    startX = FIELD_WIDTH - 6;
    startY = 238 + rng() * 34;
    controlX = FIELD_WIDTH - (104 + rng() * 36);
    controlY = clamp(startY + 54 + (rng() - 0.5) * 24, 275, 368);
  }

  const endX = HARBOR_MOUTH_X + (rng() - 0.5) * 14;
  const endY = HARBOR_MOUTH_Y;

  const maxDist = Math.max(150, (timeRemaining - 0.9) * 28 * speedMult);
  const fullDist = Math.hypot(endX - startX, endY - startY);
  if (fullDist > maxDist) {
    const tSkip = clamp(1 - maxDist / fullDist, 0.1, 0.36);
    const inv = 1 - tSkip;
    const nx =
      inv * inv * startX + 2 * inv * tSkip * controlX + tSkip * tSkip * endX;
    const ny =
      inv * inv * startY + 2 * inv * tSkip * controlY + tSkip * tSkip * endY;
    startX = nx;
    startY = Math.min(ny, 274);
    controlX = (startX + endX) * 0.5;
    controlY = Math.max(startY + 34, (startY + endY) * 0.5);
  }

  return { startX, startY, controlX, controlY, endX, endY };
}

function chooseShipKind(
  rng: () => number,
  tRatio: number,
  difficulty: number,
  mode: GameMode,
  watchLevel: number,
  clipperBonus = 0
): { kind: ShipKind; speedMult: number } {
  if (tRatio < 0.16 && watchLevel <= 2) {
    return rng() < 0.35
      ? { kind: 'trawler', speedMult: 0.85 }
      : { kind: 'sloop', speedMult: 1.0 };
  }
  if (mode === 'watch' && watchLevel === 1) {
    const r = rng();
    if (r < 0.36) return { kind: 'trawler', speedMult: 0.85 };
    if (r < 0.82) return { kind: 'sloop', speedMult: 1.0 };
    return { kind: 'clipper', speedMult: 1.2 };
  }
  if (mode === 'watch' && watchLevel === 2) {
    const r = rng();
    if (r < 0.38) return { kind: 'trawler', speedMult: 0.85 };
    if (r < 0.78) return { kind: 'sloop', speedMult: 1.0 };
    return { kind: 'clipper', speedMult: 1.22 };
  }
  if (mode === 'watch' && watchLevel === 4) {
    // Watch 4 Clipper Squall: nimble high-value small craft dominate mid-watch
    if (rng() < 0.45) return { kind: 'clipper', speedMult: 1.26 };
    return rng() < 0.25 ? { kind: 'trawler', speedMult: 0.85 } : { kind: 'sloop', speedMult: 1.02 };
  }
  const clipperChance = clamp(
    0.18 + difficulty * 0.18 + (watchLevel - 1) * 0.045 + clipperBonus,
    0.14,
    0.45
  );
  const trawlerChance = 0.28;
  const r = rng();
  if (r < clipperChance) {
    return { kind: 'clipper', speedMult: 1.24 };
  }
  if (r < clipperChance + trawlerChance) {
    return { kind: 'trawler', speedMult: 0.85 };
  }
  return { kind: 'sloop', speedMult: 1.0 };
}

function buildMultiSideSchedule(
  rng: () => number,
  difficulty: number,
  durationSec: number,
  mode: GameMode,
  watchLevel: number,
  clipperBonus = 0
): { spawns: SpawnSpec[]; ghostSpawns: SpawnSpec[] } {
  const spawns: SpawnSpec[] = [];
  const lastSpawn = Math.max(24, durationSec - 9.2);
  let t = 0.7;
  let idx = 0;

  const firstSide: SpawnSide = rng() > 0.5 ? 'west' : 'east';
  const firstStartX = firstSide === 'west' ? 92 : FIELD_WIDTH - 92;
  const firstDrift: 1 | -1 = rng() > 0.5 ? 1 : -1;
  spawns.push({
    id: `ship-${idx}`,
    spawnTime: t,
    side: firstSide,
    kind: 'sloop',
    speedMult: 1.0,
    startX: firstStartX,
    startY: 266,
    controlX: firstSide === 'west' ? 148 : FIELD_WIDTH - 148,
    controlY: 356,
    endX: HARBOR_MOUTH_X,
    endY: HARBOR_MOUTH_Y,
    initialOffset: firstDrift * 32,
    driftDir: firstDrift,
    nameSlot: idx,
    isGhost: false,
    hasFlare: false,
  });
  idx++;
  t = 3.1;

  // Watch 1 uses West/East/NW/NE; Watch 2 focuses on East/West opposing cross-traffic; Watch 3-5 open all 6 approaches
  const sidePool: readonly SpawnSide[] =
    mode === 'watch' && watchLevel === 2
      ? ['west', 'east', 'southwest', 'southeast']
      : mode === 'watch' && watchLevel === 4
      ? ['northwest', 'northeast', 'west', 'east', 'southwest', 'southeast']
      : watchLevel === 1 && mode === 'watch'
      ? ['west', 'east', 'northwest', 'northeast']
      : ALL_SIDES;

  let prevSide: SpawnSide = firstSide;

  while (t <= lastSpawn && spawns.length < 34) {
    const tRatio = t / durationSec;
    const isCalm = tRatio < 0.25;
    const isPeak = tRatio >= 0.25 && tRatio < 0.76;

    let side: SpawnSide = sidePool[Math.floor(rng() * sidePool.length)];
    if (side === prevSide) {
      const oppIdx: number =
        (sidePool.indexOf(prevSide) + 1 + Math.floor(rng() * 2)) %
        sidePool.length;
      side = sidePool[oppIdx];
    }
    prevSide = side;

    const { kind, speedMult } = chooseShipKind(
      rng,
      tRatio,
      difficulty,
      mode,
      watchLevel,
      clipperBonus
    );
    const course = makeCourseForSide(side, rng, durationSec - t, speedMult);
    const driftDir: 1 | -1 = rng() > 0.5 ? 1 : -1;
    const offsetMag =
      38 + rng() * 20 + Math.min(12, (watchLevel - 1) * 2.5);

    spawns.push({
      id: `ship-${idx}`,
      spawnTime: Number(t.toFixed(2)),
      side,
      kind,
      speedMult,
      ...course,
      initialOffset: Number((driftDir * offsetMag).toFixed(1)),
      driftDir,
      nameSlot: idx,
      isGhost: false,
      hasFlare: false,
    });
    idx++;

    let interval: number;
    if (isCalm) {
      interval = 2.25 + rng() * 0.35;
    } else if (isPeak) {
      const tight =
        1.74 - difficulty * 0.42 - Math.min(0.22, (watchLevel - 1) * 0.045);
      interval = clamp(tight - 0.1 + rng() * 0.28, 1.15, 1.8);
    } else {
      interval = 1.85 + rng() * 0.35;
    }
    t += interval;
  }

  // Flag priority SOS flare vessels mid-shift for bonus score & Focus recharge
  if (mode === 'watch' && watchLevel <= 2) {
    const flareIdx = Math.floor(spawns.length * 0.5);
    if (spawns[flareIdx]) spawns[flareIdx].hasFlare = true;
  } else {
    const f1 = Math.floor(spawns.length * 0.35);
    const f2 = Math.floor(spawns.length * 0.72);
    if (spawns[f1]) spawns[f1].hasFlare = true;
    if (spawns[f2] && f2 !== f1) spawns[f2].hasFlare = true;
  }

  const ghostSpawns: SpawnSpec[] = [];
  for (let g = 0; g < 6; g++) {
    const gt = 1.8 + g * 8.5 + rng() * 2.5;
    if (gt > durationSec - 6) break;
    const fromWest = g % 2 === 0;
    const gy = SEA_TOP_Y + 52 + rng() * 145;
    ghostSpawns.push({
      id: `ghost-${g}`,
      spawnTime: Number(gt.toFixed(2)),
      side: fromWest ? 'west' : 'east',
      kind: 'sloop',
      speedMult: 0.9,
      startX: fromWest ? -12 : FIELD_WIDTH + 12,
      startY: gy,
      controlX: FIELD_WIDTH * 0.5,
      controlY: gy + (rng() - 0.5) * 32,
      endX: fromWest ? FIELD_WIDTH + 14 : -14,
      endY: clamp(gy + (rng() - 0.5) * 40, SEA_TOP_Y + 42, 290),
      initialOffset: 0,
      driftDir: 1,
      nameSlot: -1,
      isGhost: true,
      hasFlare: false,
    });
  }

  return { spawns, ghostSpawns };
}

function isTooCloseToProtectedZones(
  x: number,
  y: number,
  minClearance: number,
  spawns: SpawnSpec[]
): boolean {
  if (Math.hypot(x - LIGHTHOUSE_X, y - LIGHTHOUSE_Y) < 64) return true;
  if (Math.hypot(x - HARBOR_MOUTH_X, y - HARBOR_MOUTH_Y) < 62) return true;

  for (let i = 0; i < Math.min(2, spawns.length); i++) {
    const spec = spawns[i];
    for (let s = 0; s <= 10; s++) {
      const p = evaluateLanePosition(spec, s / 10);
      if (Math.hypot(x - p.x, y - p.y) < minClearance) return true;
    }
  }
  return false;
}

function buildStormCandidate(
  options: GenerateStormOptions,
  seed: number,
  fallbackUsed: string | null
): StormData {
  const rng = mulberry32(seed);
  const mode: GameMode = options.mode ?? 'daily';
  const watchLevel = options.watchLevel ?? 1;
  const watchMeta = getWatchMeta(watchLevel);
  const durationSec = mode === 'watch' ? watchMeta.durationSec : RUN_DURATION;

  const nightNumber = getNightNumber(options.dateUtc);
  const dailyDiffMeta = getDifficultyMeta(options.dateUtc, options.yesterdaySaveRate);
  const difficulty =
    mode === 'watch'
      ? clamp(0.32 + (watchLevel - 1) * 0.125, MIN_DIFFICULTY, MAX_DIFFICULTY)
      : dailyDiffMeta.difficulty;

  const featurePreset =
    DAILY_FEATURES[(nightNumber - 1) % DAILY_FEATURES.length] ?? DAILY_FEATURES[0];
  const featureModifiers: DailyFeatureModifiers =
    mode === 'daily'
      ? { ...featurePreset.modifiers }
      : { ...NEUTRAL_FEATURE_MODIFIERS };

  const dailyFeatureName =
    mode === 'daily' ? featurePreset.name : watchMeta.title;
  const dailyFeatureSummary =
    mode === 'daily' ? featurePreset.summary : watchMeta.subtitle;
  const dailyBeaconName =
    mode === 'daily'
      ? DAILY_BEACON_NAMES[(nightNumber - 1) % DAILY_BEACON_NAMES.length] ??
        'Harbor Mouth'
      : DAILY_BEACON_NAMES[(watchLevel - 1) % DAILY_BEACON_NAMES.length] ??
        'Harbor Mouth';
  const difficultyLabel =
    mode === 'daily'
      ? dailyDiffMeta.difficultyLabel
      : watchLevel <= 2
      ? 'Watch Training'
      : watchLevel <= 4
      ? 'Rough Watch'
      : 'Gale Watch';
  const difficultyTrend: 'up' | 'down' | 'steady' =
    mode === 'daily' ? dailyDiffMeta.difficultyTrend : 'up';

  const skyTint = SKY_TINTS[Math.floor(rng() * SKY_TINTS.length)];
  const { spawns, ghostSpawns } = buildMultiSideSchedule(
    rng,
    difficulty,
    durationSec,
    mode,
    watchLevel,
    featureModifiers.clipperBonus
  );

  const defaultName =
    STORM_NAME_FALLBACKS[Math.floor(rng() * STORM_NAME_FALLBACKS.length)] ??
    'The Long Quiet';
  const name =
    mode === 'watch'
      ? watchMeta.title
      : options.stormNameOverride || defaultName;
  const nameCredit =
    mode === 'watch'
      ? watchMeta.subtitle
      : options.stormCreditOverride
      ? `Named by ${options.stormCreditOverride}`
      : 'Born of the coastal forecast';

  const requiredSaves =
    mode === 'watch'
      ? Math.max(1, Math.ceil(spawns.length * watchMeta.requiredRatio))
      : 0;

  // Denser reefs tailored per Watch & Daily difficulty
  const totalRocks =
    mode === 'watch'
      ? watchLevel === 1
        ? 5
        : watchLevel === 2
        ? 6
        : watchLevel === 3
        ? 7
        : watchLevel === 4
        ? 7
        : Math.min(10, 8 + Math.floor((watchLevel - 5) * 0.5))
      : Math.round(7 + difficulty * 4);

  const maxCrashRocks = Math.floor(totalRocks * MAX_CRASH_HAZARD_RATIO);
  const rocks: Rock[] = [];

  const flankCoords = [
    { x: 124 + rng() * 24, y: 214 + rng() * 28 },
    { x: FIELD_WIDTH - (124 + rng() * 24), y: 214 + rng() * 28 },
  ];
  for (let i = 0; i < flankCoords.length; i++) {
    const fc = flankCoords[i];
    if (!isTooCloseToProtectedZones(fc.x, fc.y, 26, spawns.slice(0, 1))) {
      const core = 12 + rng() * 3;
      rocks.push({
        id: `rock-flank-${i}`,
        x: fc.x,
        y: fc.y,
        coreRadius: core,
        nearMissRadius: core + NEAR_MISS,
        vertices: buildRockVertices(rng, core),
        regionId: getRegionForPoint(fc.x, fc.y),
        fromCrash: false,
      });
    }
  }

  let crashRocksPlaced = 0;
  for (const cellKey of options.topCrashCells.slice(0, 5)) {
    if (crashRocksPlaced >= maxCrashRocks || rocks.length >= totalRocks) break;
    const pt = cellKeyToPoint(cellKey);
    if (!pt) continue;
    const rx = clamp(pt.x + (rng() - 0.5) * 14, 52, FIELD_WIDTH - 52);
    const ry = clamp(pt.y + (rng() - 0.5) * 12, SEA_TOP_Y + 54, SHORE_TOP_Y - 54);
    if (isTooCloseToProtectedZones(rx, ry, 30, spawns)) continue;
    if (rocks.some((r) => Math.hypot(r.x - rx, r.y - ry) < 46)) continue;
    const core = 11.5 + rng() * 4.5;
    rocks.push({
      id: `rock-crash-${crashRocksPlaced}`,
      x: rx,
      y: ry,
      coreRadius: core,
      nearMissRadius: core + NEAR_MISS,
      vertices: buildRockVertices(rng, core),
      regionId: getRegionForPoint(rx, ry),
      fromCrash: true,
    });
    crashRocksPlaced++;
  }

  let attempts = 0;
  while (rocks.length < totalRocks && attempts < 170) {
    attempts++;
    const rx = 50 + rng() * (FIELD_WIDTH - 100);
    const ry = SEA_TOP_Y + 54 + rng() * (SHORE_TOP_Y - SEA_TOP_Y - 108);
    if (isTooCloseToProtectedZones(rx, ry, 28, spawns)) continue;
    if (rocks.some((r) => Math.hypot(r.x - rx, r.y - ry) < 46)) continue;
    const core = 11.5 + rng() * 4.5;
    rocks.push({
      id: `rock-${rocks.length}`,
      x: rx,
      y: ry,
      coreRadius: core,
      nearMissRadius: core + NEAR_MISS,
      vertices: buildRockVertices(rng, core),
      regionId: getRegionForPoint(rx, ry),
      fromCrash: false,
    });
  }

  // Fog banks tailored by Watch & Daily feature modifier
  const fogCount =
    mode === 'watch'
      ? watchLevel === 3
        ? 6
        : watchLevel === 1
        ? 2
        : Math.round(3 + difficulty * 2.5)
      : Math.max(1, Math.round(2 + difficulty * 3.5 + featureModifiers.fogExtra));

  const fogBanks: FogBank[] = [];
  for (let f = 0; f < fogCount; f++) {
    const isEast = f % 2 === 1;
    const isWatch3 = mode === 'watch' && watchLevel === 3;
    fogBanks.push({
      id: `fog-${f}`,
      x: isWatch3
        ? 95 + (f / Math.max(1, fogCount - 1)) * (FIELD_WIDTH - 190)
        : isEast
        ? 260 + rng() * 125
        : 55 + rng() * 125,
      y: isWatch3
        ? 185 + (f % 3) * 68 + (rng() - 0.5) * 20
        : SEA_TOP_Y + 75 + rng() * (SHORE_TOP_Y - SEA_TOP_Y - 150),
      rx: isWatch3 ? 68 + rng() * 24 : 46 + rng() * 26,
      ry: isWatch3 ? 34 + rng() * 14 : 24 + rng() * 15,
      rotation: (rng() - 0.5) * 0.6,
      alpha: isWatch3 ? 0.17 + rng() * 0.08 : 0.1 + rng() * 0.13,
      vx: (rng() - 0.5) * (watchLevel >= 3 || mode === 'daily' ? 10 : 4),
      vy: (rng() - 0.5) * 3.5,
      burnClearing: 0,
      fromCrash: false,
    });
  }

  // Tide currents (Watch 2 Twin Currents features prominent symmetric swirling flank eddies)
  const currents: TideCurrent[] = [];
  if (mode === 'watch' && watchLevel === 2) {
    currents.push(
      {
        id: 'current-west',
        x: 118,
        y: 256,
        radius: 58,
        swirlDir: 1,
        strength: 0.92,
      },
      {
        id: 'current-east',
        x: FIELD_WIDTH - 118,
        y: 256,
        radius: 58,
        swirlDir: -1,
        strength: 0.92,
      }
    );
  } else {
    const currentCount =
      mode === 'watch'
        ? watchLevel === 1
          ? 0
          : watchLevel >= 5
          ? 3
          : 2
        : 2;
    for (let c = 0; c < currentCount; c++) {
      const cx =
        c === 2
          ? FIELD_WIDTH * 0.5
          : c % 2 === 0
          ? 115 + rng() * 45
          : FIELD_WIDTH - (115 + rng() * 45);
      const cy = c === 2 ? 236 : 198 + rng() * 120;
      currents.push({
        id: `current-${c}`,
        x: cx,
        y: cy,
        radius: 48 + rng() * 12,
        swirlDir: c % 2 === 0 ? 1 : -1,
        strength: (0.5 + difficulty * 0.5) * featureModifiers.currentMult,
      });
    }
  }

  const gustyWind =
    (mode === 'watch' && watchLevel >= 4) || (mode === 'daily' && difficulty > 0.52);
  const rawWind =
    (mode === 'watch' && watchLevel === 4 ? 0.92 : 0.32 + difficulty * 0.72) *
    featureModifiers.windMult;
  const windStrength = Number(clamp(rawWind, 0.25, 1.18).toFixed(2));
  const windAngle = rng() > 0.5 ? 0.42 : -0.42;

  // 2 small Relay Channel Buoys placed far apart on outer flanks, away from rocks
  const buoyAnchors = [
    { x: 64 + (rng() - 0.5) * 18, y: 254 + (rng() - 0.5) * 24 },
    { x: FIELD_WIDTH - 64 + (rng() - 0.5) * 18, y: 254 + (rng() - 0.5) * 24 },
  ];
  const buoys: ChannelBuoy[] = buoyAnchors.map((anchor, bIdx) => {
    let bx = anchor.x;
    let by = anchor.y;
    for (const rock of rocks) {
      const dist = Math.hypot(bx - rock.x, by - rock.y);
      if (dist < rock.coreRadius + 24) {
        const ang = Math.atan2(by - rock.y, bx - rock.x);
        bx = clamp(
          rock.x + Math.cos(ang) * (rock.coreRadius + 26),
          bIdx === 0 ? 44 : FIELD_WIDTH - 108,
          bIdx === 0 ? 108 : FIELD_WIDTH - 44
        );
        by = clamp(rock.y + Math.sin(ang) * (rock.coreRadius + 26), 175, 340);
      }
    }
    return {
      id: `buoy-${bIdx}`,
      x: Number(bx.toFixed(1)),
      y: Number(by.toFixed(1)),
      radius: BUOY_LIGHT_RADIUS,
    };
  });

  const maxWrecks = mode === 'watch' ? watchMeta.maxWrecks : 0;

  return {
    mode,
    watchLevel,
    watchTitle: watchMeta.title,
    requiredSaves,
    maxWrecks,
    durationSec,
    dateUtc: options.dateUtc,
    nightNumber,
    seed,
    name,
    nameCredit,
    dailyFeatureName,
    dailyFeatureSummary,
    dailyBeaconName,
    difficultyLabel,
    difficultyTrend,
    featureModifiers,
    difficulty: Number(difficulty.toFixed(2)),
    skyTint,
    windStrength,
    windAngle,
    gustyWind,
    rocks,
    fogBanks,
    currents,
    buoys,
    spawns,
    ghostSpawns,
    fallbackUsed,
    crashDigest: options.yesterdayCrashDigest,
  };
}

export function createBaselineStorm(options: GenerateStormOptions): StormData {
  const baseSeed = hashString32(
    `${options.scopeId}|${options.dateUtc}|${options.yesterdayCrashDigest}|baseline|${options.watchLevel ?? 1}`
  );
  const candidate = buildStormCandidate(
    { ...options, yesterdaySaveRate: 0.5 },
    baseSeed,
    'baseline-layout'
  );
  candidate.rocks = [
    {
      id: 'rock-base-1',
      x: 126,
      y: 230,
      coreRadius: 13,
      nearMissRadius: 13 + NEAR_MISS,
      vertices: buildRockVertices(mulberry32(baseSeed + 1), 13),
      regionId: 'the-teeth',
      fromCrash: false,
    },
    {
      id: 'rock-base-2',
      x: FIELD_WIDTH - 126,
      y: 230,
      coreRadius: 13,
      nearMissRadius: 13 + NEAR_MISS,
      vertices: buildRockVertices(mulberry32(baseSeed + 2), 13),
      regionId: 'the-outer-shoal',
      fromCrash: false,
    },
    {
      id: 'rock-base-3',
      x: 220,
      y: 256,
      coreRadius: 12,
      nearMissRadius: 12 + NEAR_MISS,
      vertices: buildRockVertices(mulberry32(baseSeed + 3), 12),
      regionId: 'the-bell-rocks',
      fromCrash: false,
    },
  ];
  return candidate;
}

export function generateVerifiedStorm(options: GenerateStormOptions): {
  storm: StormData;
  fairness: ReturnType<typeof runFairnessCheck>;
} {
  const modeTag = options.mode === 'watch' ? `watch-${options.watchLevel ?? 1}` : 'daily';
  const baseSeed = hashString32(
    `${options.scopeId}|${options.dateUtc}|${options.yesterdayCrashDigest}|${modeTag}`
  );

  for (let offset = 0; offset < 10; offset++) {
    const seed = (baseSeed + offset * 7919) >>> 0;
    const storm = buildStormCandidate(
      options,
      seed,
      offset === 0 ? null : `seed-offset-${offset}`
    );
    const fairness = runFairnessCheck(storm);
    if (fairness.passed) {
      return { storm, fairness };
    }
  }

  const fallback = createBaselineStorm(options);
  const fairness = runFairnessCheck(fallback);
  return { storm: fallback, fairness };
}
