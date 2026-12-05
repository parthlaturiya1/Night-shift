export type ScreenState = 'splash' | 'play' | 'result';

export type ShipState = 'dark' | 'lit' | 'saved' | 'crashed';

export type ShipKind = 'sloop' | 'trawler' | 'clipper';

export type SpawnSide =
  | 'west'
  | 'east'
  | 'northwest'
  | 'northeast'
  | 'southwest'
  | 'southeast';

export type GameMode = 'daily' | 'watch';

export type RegionId =
  | 'the-teeth'
  | 'the-shallows'
  | 'the-bell-rocks'
  | 'the-outer-shoal';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rock {
  id: string;
  x: number;
  y: number;
  coreRadius: number;
  nearMissRadius: number;
  vertices: Vec2[];
  regionId: RegionId;
  fromCrash: boolean;
}

export interface FogBank {
  id: string;
  x: number;
  y: number;
  rx: number;
  ry: number;
  rotation: number;
  alpha: number;
  vx: number;
  vy: number;
  burnClearing: number;
  fromCrash: boolean;
}

export interface TideCurrent {
  id: string;
  x: number;
  y: number;
  radius: number;
  swirlDir: 1 | -1;
  strength: number;
}

export interface ChannelBuoy {
  id: string;
  x: number;
  y: number;
  radius: number;
}

export interface DailyFeatureModifiers {
  beamMult: number;
  focusRegenMult: number;
  windMult: number;
  currentMult: number;
  fogExtra: number;
  clipperBonus: number;
}

export interface SpawnSpec {
  id: string;
  spawnTime: number;
  side: SpawnSide;
  kind: ShipKind;
  speedMult: number;
  startX: number;
  startY: number;
  controlX: number;
  controlY: number;
  endX: number;
  endY: number;
  initialOffset: number;
  driftDir: 1 | -1;
  nameSlot: number;
  isGhost: boolean;
  hasFlare: boolean;
}

export interface StormData {
  mode: GameMode;
  watchLevel: number;
  watchTitle: string;
  requiredSaves: number;
  maxWrecks: number;
  durationSec: number;
  dateUtc: string;
  nightNumber: number;
  seed: number;
  name: string;
  nameCredit: string;
  dailyFeatureName: string;
  dailyFeatureSummary: string;
  dailyBeaconName: string;
  difficultyLabel: string;
  difficultyTrend: 'up' | 'down' | 'steady';
  featureModifiers: DailyFeatureModifiers;
  difficulty: number;
  skyTint: string;
  windStrength: number;
  windAngle: number;
  gustyWind: boolean;
  rocks: Rock[];
  fogBanks: FogBank[];
  currents: TideCurrent[];
  buoys: ChannelBuoy[];
  spawns: SpawnSpec[];
  ghostSpawns: SpawnSpec[];
  fallbackUsed: string | null;
  crashDigest: string;
}

export interface Ship {
  id: string;
  spawnTime: number;
  side: SpawnSide;
  kind: ShipKind;
  speedMult: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  controlX: number;
  controlY: number;
  endX: number;
  endY: number;
  progress: number;
  pathLength: number;
  laneOffset: number;
  driftDir: 1 | -1;
  angle: number;
  name: string;
  state: ShipState;
  graceTimer: number;
  litAmount: number;
  inFog: boolean;
  wasInFog: boolean;
  hasFlare: boolean;
  hornRevealTimer: number;
  wakeHistory: Vec2[];
  isGhost: boolean;
  nearMissed: boolean;
  hasLitOnce: boolean;
  flashTimer: number;
  sinkTilt: number;
}

export interface CrashEvent {
  cellKey: string;
  regionId: RegionId;
  time: number;
  x: number;
  y: number;
}

export interface SimParticle {
  id: number;
  kind: 'ember' | 'spark' | 'ripple' | 'close-label' | 'horn-ring' | 'wreck-label';
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  text?: string;
}

export interface SimEvent {
  type:
    | 'lit'
    | 'saved'
    | 'near-miss'
    | 'crashed'
    | 'steady-bonus'
    | 'horn'
    | 'buoy-lit'
    | 'focus-end';
  x: number;
  y: number;
  cellKey?: string;
  regionId?: RegionId;
  reason?: 'wrecked' | 'aground' | 'collision';
  streak?: number;
  hasFlare?: boolean;
}

export interface SimState {
  elapsed: number;
  duration: number;
  finished: boolean;
  failedByWrecks: boolean;
  wreckEndDelay: number;
  beamAngle: number;
  targetBeamAngle: number;
  whipStress: number;
  sweepDir: -1 | 0 | 1;
  sweepArcAccum: number;
  lastReversalAge: number;
  steadyStreak: number;
  steadyBonusTimer: number;
  comboStreak: number;
  maxComboStreak: number;
  score: number;
  focusEnergy: number;
  isFocusing: boolean;
  focusLocked: boolean;
  focusBurstRemaining: number;
  hornCooldown: number;
  hornPulseTimer: number;
  screenShake: number;
  savedCount: number;
  crashedCount: number;
  buoysLitCount: number;
  ships: Ship[];
  crashes: CrashEvent[];
  shipOutcomes: Array<'saved' | 'flare' | 'crashed'>;
  buoyTimers: number[];
  particles: SimParticle[];
  fogStates: Array<{ x: number; y: number; burnClearing: number }>;
  nextSpawnIdx: number;
  nextGhostIdx: number;
  shownNearMissLabel: boolean;
  hasDragged: boolean;
  nextParticleId: number;
  totalPlayerShips: number;
}

export interface HarborNightRecord {
  dateUtc: string;
  windowsLit: number;
}

export interface KeeperEntry {
  handle: string;
  saved: number;
  isSelf: boolean;
}

export interface StormNameCandidate {
  id: string;
  name: string;
  author: string;
  votes: number;
  votedByMe: boolean;
}

export interface UserPrefs {
  muted: boolean;
  reducedMotion: boolean;
  highContrast: boolean;
  seenBriefing: boolean;
}

export interface WatchLevelMeta {
  level: number;
  title: string;
  subtitle: string;
  durationSec: number;
  requiredRatio: number;
  maxWrecks: number;
}

export interface InitPayload {
  dateUtc: string;
  nightNumber: number;
  nextUtcRolloverMs: number;
  storm: StormData;
  userHandle: string;
  streak: number;
  bestScore: number;
  unlockedWatch: number;
  clearedWatches: number[];
  watchBests: Record<number, number>;
  playedToday: boolean;
  todayRun: {
    saved: number;
    crashed: number;
    score?: number;
    buoysLitCount?: number;
    maxComboStreak?: number;
    shipOutcomes?: Array<'saved' | 'flare' | 'crashed'>;
    topCrashRegion: RegionId | null;
    finishedAt: string;
  } | null;
  harborTotalSaved: number;
  harborWindows: HarborNightRecord[];
  keepersTonight: KeeperEntry[];
  commenterNames: string[];
  stormCandidates: StormNameCandidate[];
  yesterdayRecap: string | null;
  prefs: UserPrefs;
}

export interface StartPayload {
  token: string;
  startedAtMs: number;
  dateUtc: string;
  practice: boolean;
  mode: GameMode;
  watchLevel: number;
}

export interface FinishPayload {
  token: string;
  practice: boolean;
  mode: GameMode;
  watchLevel: number;
  savedCount: number;
  score?: number;
  buoysLitCount?: number;
  maxComboStreak?: number;
  shipOutcomes?: Array<'saved' | 'flare' | 'crashed'>;
  crashCells: string[];
  crashRegions: RegionId[];
  activeElapsedSec: number;
}

export interface FinishResponse {
  ok: boolean;
  mode: GameMode;
  watchLevel: number;
  watchCleared: boolean;
  unlockedWatch: number;
  clearedWatches: number[];
  watchBests: Record<number, number>;
  savedCount: number;
  crashedCount: number;
  streak: number;
  bestScore: number;
  playedToday: boolean;
  topCrashRegion: RegionId | null;
  harborTotalSaved: number;
  harborWindows: HarborNightRecord[];
  keepersTonight: KeeperEntry[];
  stormCandidates: StormNameCandidate[];
}
