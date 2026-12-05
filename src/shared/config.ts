import type { RegionId, WatchLevelMeta } from './types.ts';

/**
 * Color palette (Section 10.1): warm amber reserved strictly for light and safety.
 */
export const PALETTE = {
  night950: '#070D1F',
  night900: '#0B1530',
  sea800: '#112248',
  sea700: '#1A3163',
  lamp400: '#F5C451',
  beam200: '#FFE9A8',
  ship100: '#FFF1C9',
  rock900: '#171C30',
  fog300: '#A9B4D0',
  danger400: '#FF6B5B',
  ink100: '#EEF1FA',
  ink400: '#9AA6C4',
} as const;

/**
 * Logical playfield dimensions (pixels). Scaled uniformly onto any viewport.
 */
export const FIELD_WIDTH = 440;
export const FIELD_HEIGHT = 500;

/** Fixed lighthouse origin on the northern promontory looking out across the full bay. */
export const LIGHTHOUSE_X = 220;
export const LIGHTHOUSE_Y = 74;

/** Sea horizon Y and shoreline top Y in logical coordinates. */
export const SEA_TOP_Y = 78;
export const SHORE_TOP_Y = 444;

/** Central Harbor Breakwater mouth at the southern shore; ships converge from all sides. */
export const HARBOR_MOUTH_X = 220;
export const HARBOR_MOUTH_Y = 424;
export const HARBOR_MOUTH_HALF_WIDTH = 25;

/** Exponential beam follow rate. Safe range: 6 (heavy) to 12 (responsive). */
export const BEAM_FOLLOW = 9.5;

/** Maximum beam turn speed in degrees per second. */
export const BEAM_MAX_SPEED_DEG = 205;

/** Beam half-angle in degrees. Safe range: 11 to 16. */
export const BEAM_HALF_ANGLE_DEG = 13.5;

/** Normal wide beam reach (370px reaches inner bay to breakwater; outer corners and fog require Focus). */
export const BEAM_REACH = 0.74 * FIELD_HEIGHT;

/** Beam angle limits in radians (full 165-degree sweep from East across South to West). */
export const BEAM_MIN_ANGLE = Math.PI * 0.04;
export const BEAM_MAX_ANGLE = Math.PI * 0.96;
export const BEAM_DEFAULT_ANGLE = Math.PI * 0.5;

/** Lateral offset correction speed when a ship is lit (px/s). */
export const LIT_CORRECT = 52;

/** Forward ship speed along its lane when lit (px/s). */
export const LIT_SPEED = 42;

/** Lateral drift speed away from safe lane when dark (px/s). */
export const DARK_DRIFT = 24.5;

/** Forward ship speed when dark (px/s). */
export const DARK_SPEED = 28;

/** Duration (seconds) a ship keeps lit correction after the beam leaves. */
export const GRACE = 1.15;

/** Soft margin (px) outside a rock core that nudges ships as a near-miss. */
export const NEAR_MISS = 14;

/** Ship hull collision radius (px). */
export const SHIP_RADIUS = 8.5;

/** Consecutive saves with no crash required to widen the beam. */
export const STEADY_STREAK = 5;

/** Duration (seconds) of the +25% beam-widening Steady Light bonus. */
export const STEADY_BONUS_DURATION = 6;

/** Beam half-angle multiplier when Steady Light bonus is active (+25%). */
export const STEADY_BEAM_MULTIPLIER = 1.25;

/** Focus Lens fires a timed high-beam burst (max 3.2s) then returns to normal lamp & cools down. */
export const FOCUS_CORRECTION_MULT = 2.15;
export const FOCUS_HALF_ANGLE_MULT = 0.68;
export const FOCUS_REACH_MULT = 1.58;
export const FOCUS_MAX_BURST_SEC = 3.2;
export const FOCUS_DRAIN_PER_SEC = 1 / FOCUS_MAX_BURST_SEC;
export const FOCUS_REGEN_PER_SEC = 0.24;
export const FOCUS_RECHARGE_READY = 0.42;

/** Signal Horn acoustic pulse cooldown, reveal duration, and emergency drift-freeze. */
export const HORN_COOLDOWN = 7.5;
export const HORN_REVEAL_DURATION = 3.2;

/** Interactive Channel Buoys ignited by sweeping the lighthouse beam. */
export const BUOY_LIGHT_RADIUS = 38;
export const BUOY_DURATION = 5.5;
export const BUOY_LIT_SCORE = 50;
export const CLOSE_CALL_SCORE = 60;

/** Vessel class handling & inverted risk-reward scoring:
 *  - trawler (Big): wide target, gentle drift, strong steering -> smaller score (50 × mult)
 *  - sloop (Medium): balanced -> standard score (100 × mult)
 *  - clipper (Small): narrow target, fast & twitchy drift -> high reward (150 × mult + 100 bonus)
 */
export const SHIP_CLASS_PROFILE = {
  trawler: {
    label: 'Big',
    hullMarginMult: 1.65,
    speedMult: 0.85,
    driftMult: 0.55,
    correctMult: 1.28,
    graceMult: 1.35,
    mouthBonusPx: 10,
    baseScore: 50,
    skillBonus: 0,
  },
  sloop: {
    label: 'Medium',
    hullMarginMult: 1.0,
    speedMult: 1.0,
    driftMult: 1.0,
    correctMult: 1.0,
    graceMult: 1.0,
    mouthBonusPx: 2,
    baseScore: 100,
    skillBonus: 0,
  },
  clipper: {
    label: 'Small',
    hullMarginMult: 0.72,
    speedMult: 1.24,
    driftMult: 1.42,
    correctMult: 0.86,
    graceMult: 0.78,
    mouthBonusPx: 0,
    baseScore: 150,
    skillBonus: 100,
  },
} as const;

/** Full daily shift duration in seconds. */
export const RUN_DURATION = 60;

/** Latest timestamp (seconds) for final spawn relative to duration. */
export const LAST_SHIP_SPAWN = 54;

/** Minimum active elapsed seconds accepted by server finish validation for daily shifts. */
export const MIN_ACTIVE_FINISH_SEC = 55;

/** Fixed simulation step (60 Hz). */
export const FIXED_DT = 1 / 60;

/** 12x8 crash map grid dimensions. */
export const CRASH_GRID_COLS = 12;
export const CRASH_GRID_ROWS = 8;

/** Maximum share of hazards influenced by yesterday's crash cells (40%). */
export const MAX_CRASH_HAZARD_RATIO = 0.4;

/** Difficulty bounds for daily storm generation. */
export const MIN_DIFFICULTY = 0.25;
export const MAX_DIFFICULTY = 0.85;

/** Headless fairness bot parameters. */
export const BOT_REACTION_DELAY_SEC = 0.2;
export const BOT_SIM_RUNS = 50;
export const BOT_MIN_PASS_RATE = 0.8;

/** Fixed human-readable sea regions for crash reports. */
export const REGION_LABELS: Record<RegionId, string> = {
  'the-teeth': 'the Teeth',
  'the-shallows': 'the Shallows',
  'the-bell-rocks': 'the Bell Rocks',
  'the-outer-shoal': 'the Outer Shoal',
};

/** Epoch start date for Night numbering. */
export const EPOCH_DATE_UTC = '2026-11-23';

/** Maximum visible characters on ship hull labels. */
export const MAX_HULL_NAME_LENGTH = 14;

/** Progressive Watch Levels 1-5 plus Deep Watch 6+. */
export const WATCH_LEVELS: readonly WatchLevelMeta[] = [
  {
    level: 1,
    title: 'Harbor Calm',
    subtitle: 'East and West sloops with rocky flank reefs',
    durationSec: 40,
    requiredRatio: 0.68,
    maxWrecks: 4,
  },
  {
    level: 2,
    title: 'Twin Currents',
    subtitle: 'Swirling flank eddies pull unlit hulls onto jagged rocks',
    durationSec: 45,
    requiredRatio: 0.72,
    maxWrecks: 4,
  },
  {
    level: 3,
    title: 'Blind Fog',
    subtitle: 'Thick drifting mist conceals dense mid-bay reefs',
    durationSec: 50,
    requiredRatio: 0.74,
    maxWrecks: 4,
  },
  {
    level: 4,
    title: 'Clipper Squall',
    subtitle: 'Fast couriers dodging dense reefs and crosswind gusts',
    durationSec: 55,
    requiredRatio: 0.76,
    maxWrecks: 4,
  },
  {
    level: 5,
    title: 'The Black Reef',
    subtitle: 'Dense jagged reefs, strong currents, fog, four-way lanes',
    durationSec: 60,
    requiredRatio: 0.76,
    maxWrecks: 5,
  },
];

export function getWatchMeta(level: number): WatchLevelMeta {
  const safeLevel = Math.max(1, Math.floor(level));
  if (safeLevel <= WATCH_LEVELS.length) {
    return WATCH_LEVELS[safeLevel - 1];
  }
  return {
    level: safeLevel,
    title: `Deep Watch ${safeLevel}`,
    subtitle: 'Heavy squalls and four-way traffic',
    durationSec: 60,
    requiredRatio: Math.min(0.82, 0.75 + (safeLevel - 5) * 0.015),
    maxWrecks: 5,
  };
}

export interface DailyFeaturePreset {
  name: string;
  summary: string;
  modifiers: {
    beamMult: number;
    focusRegenMult: number;
    windMult: number;
    currentMult: number;
    fogExtra: number;
    clipperBonus: number;
  };
}

/** Distinct named nightly updates rotating daily so every day carries fresh conditions. */
export const DAILY_FEATURES: readonly DailyFeaturePreset[] = [
  {
    name: 'King Tide Surge',
    summary: 'Stronger swirling basin eddies pull unlit hulls wide',
    modifiers: {
      beamMult: 1.0,
      focusRegenMult: 1.05,
      windMult: 1.0,
      currentMult: 1.35,
      fogExtra: 0,
      clipperBonus: 0,
    },
  },
  {
    name: 'Courier Packet Run',
    summary: 'Fast midnight clippers race through shifting crosswinds',
    modifiers: {
      beamMult: 1.0,
      focusRegenMult: 1.12,
      windMult: 1.15,
      currentMult: 0.9,
      fogExtra: 0,
      clipperBonus: 0.16,
    },
  },
  {
    name: 'Pea-Soup Drift',
    summary: 'Extra sea mist blankets the bay; use Focus bursts to cut through',
    modifiers: {
      beamMult: 1.02,
      focusRegenMult: 1.2,
      windMult: 0.9,
      currentMult: 1.0,
      fogExtra: 2,
      clipperBonus: -0.05,
    },
  },
  {
    name: 'Fresh Fresnel Lens',
    summary: 'Polished glass widens your sweep and cools Focus faster',
    modifiers: {
      beamMult: 1.12,
      focusRegenMult: 1.25,
      windMult: 1.05,
      currentMult: 1.1,
      fogExtra: 1,
      clipperBonus: 0.06,
    },
  },
  {
    name: 'Crosswind Gale',
    summary: 'Heavy gusts sweep the outer channel from quarter to quarter',
    modifiers: {
      beamMult: 1.0,
      focusRegenMult: 1.1,
      windMult: 1.35,
      currentMult: 1.0,
      fogExtra: 0,
      clipperBonus: 0.08,
    },
  },
  {
    name: 'Slack Lantern Tide',
    summary: 'Gentle swells across open channels with steady lantern recharge',
    modifiers: {
      beamMult: 1.06,
      focusRegenMult: 1.18,
      windMult: 0.8,
      currentMult: 0.75,
      fogExtra: 0,
      clipperBonus: 0,
    },
  },
  {
    name: 'Riptide Basin',
    summary: 'Opposing currents & mist test rapid sweeps and horn calls',
    modifiers: {
      beamMult: 0.98,
      focusRegenMult: 1.15,
      windMult: 1.1,
      currentMult: 1.3,
      fogExtra: 1,
      clipperBonus: 0.05,
    },
  },
  {
    name: 'Squall Convergence',
    summary: 'Mixed merchant fleet converging under brisk offshore gusts',
    modifiers: {
      beamMult: 1.04,
      focusRegenMult: 1.15,
      windMult: 1.2,
      currentMult: 1.15,
      fogExtra: 1,
      clipperBonus: 0.1,
    },
  },
];

export const DAILY_BEACON_NAMES: readonly string[] = [
  'North Point Pier',
  'Bell Rock Gate',
  'Gannet Breakwater',
  'St. Jude Jetty',
  'Salt Spit Narrows',
  'Oarlock Channel',
  'Lantern Head Gap',
  'Cormorant Wall',
  'Blackwater Mouth',
  'Tidewater Reach',
];
