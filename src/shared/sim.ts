import {
  BEAM_DEFAULT_ANGLE,
  BEAM_FOLLOW,
  BEAM_HALF_ANGLE_DEG,
  BEAM_MAX_ANGLE,
  BEAM_MAX_SPEED_DEG,
  BEAM_MIN_ANGLE,
  BEAM_REACH,
  BUOY_DURATION,
  BUOY_LIT_SCORE,
  CLOSE_CALL_SCORE,
  CRASH_GRID_COLS,
  CRASH_GRID_ROWS,
  DARK_DRIFT,
  DARK_SPEED,
  FIELD_WIDTH,
  FOCUS_CORRECTION_MULT,
  FOCUS_DRAIN_PER_SEC,
  FOCUS_HALF_ANGLE_MULT,
  FOCUS_MAX_BURST_SEC,
  FOCUS_REACH_MULT,
  FOCUS_RECHARGE_READY,
  FOCUS_REGEN_PER_SEC,
  GRACE,
  HARBOR_MOUTH_HALF_WIDTH,
  HARBOR_MOUTH_X,
  HARBOR_MOUTH_Y,
  HORN_COOLDOWN,
  HORN_REVEAL_DURATION,
  LIGHTHOUSE_X,
  LIGHTHOUSE_Y,
  LIT_CORRECT,
  LIT_SPEED,
  NEAR_MISS,
  SEA_TOP_Y,
  SHIP_CLASS_PROFILE,
  SHIP_RADIUS,
  SHORE_TOP_Y,
  STEADY_BEAM_MULTIPLIER,
  STEADY_BONUS_DURATION,
  STEADY_STREAK,
} from './config.ts';
import { truncateHullName } from './moderation.ts';
import type {
  RegionId,
  Ship,
  SimEvent,
  SimState,
  SpawnSpec,
  StormData,
} from './types.ts';

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function shortestAngleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function getCrashCellKey(x: number, y: number): string {
  const col = clamp(Math.floor((x / FIELD_WIDTH) * CRASH_GRID_COLS), 0, CRASH_GRID_COLS - 1);
  const seaSpan = SHORE_TOP_Y - SEA_TOP_Y;
  const row = clamp(Math.floor(((y - SEA_TOP_Y) / seaSpan) * CRASH_GRID_ROWS), 0, CRASH_GRID_ROWS - 1);
  return `c${col}_${row}`;
}

export function cellKeyToPoint(cellKey: string): { x: number; y: number } | null {
  const match = /^c(\d+)_(\d+)$/.exec(cellKey);
  if (!match) return null;
  const col = Number(match[1]);
  const row = Number(match[2]);
  if (col < 0 || col >= CRASH_GRID_COLS || row < 0 || row >= CRASH_GRID_ROWS) {
    return null;
  }
  const cellW = FIELD_WIDTH / CRASH_GRID_COLS;
  const cellH = (SHORE_TOP_Y - SEA_TOP_Y) / CRASH_GRID_ROWS;
  return {
    x: (col + 0.5) * cellW,
    y: SEA_TOP_Y + (row + 0.5) * cellH,
  };
}

export function getRegionForPoint(x: number, y: number): RegionId {
  const midX = FIELD_WIDTH * 0.5;
  const midY = SEA_TOP_Y + (SHORE_TOP_Y - SEA_TOP_Y) * 0.5;
  if (x < midX && y <= midY) return 'the-teeth';
  if (x < midX && y > midY) return 'the-shallows';
  if (x >= midX && y <= midY) return 'the-outer-shoal';
  return 'the-bell-rocks';
}

export function evaluateLanePosition(
  spec: Pick<
    SpawnSpec,
    'startX' | 'startY' | 'controlX' | 'controlY' | 'endX' | 'endY'
  >,
  t: number
): { x: number; y: number; tangentAngle: number; normalX: number; normalY: number } {
  const clampedT = clamp(t, 0, 1);
  const inv = 1 - clampedT;

  const x =
    inv * inv * spec.startX +
    2 * inv * clampedT * spec.controlX +
    clampedT * clampedT * spec.endX;
  const y =
    inv * inv * spec.startY +
    2 * inv * clampedT * spec.controlY +
    clampedT * clampedT * spec.endY;

  const dx =
    2 * inv * (spec.controlX - spec.startX) +
    2 * clampedT * (spec.endX - spec.controlX);
  const dy =
    2 * inv * (spec.controlY - spec.startY) +
    2 * clampedT * (spec.endY - spec.controlY);

  const mag = Math.max(0.001, Math.hypot(dx, dy));
  const tangentAngle = Math.atan2(dy, dx);
  // Perpendicular normal to the course curve
  const normalX = -dy / mag;
  const normalY = dx / mag;

  return { x, y, tangentAngle, normalX, normalY };
}

function approximatePathLength(spec: SpawnSpec): number {
  let total = 0;
  let prev = evaluateLanePosition(spec, 0);
  const steps = 14;
  for (let i = 1; i <= steps; i++) {
    const cur = evaluateLanePosition(spec, i / steps);
    total += Math.hypot(cur.x - prev.x, cur.y - prev.y);
    prev = cur;
  }
  return Math.max(80, total);
}

export function getActiveBeamHalfAngleRad(
  state: SimState,
  storm?: StormData
): number {
  let deg =
    BEAM_HALF_ANGLE_DEG *
    (storm?.featureModifiers?.beamMult ?? 1) *
    (state.steadyBonusTimer > 0 ? STEADY_BEAM_MULTIPLIER : 1);
  if (state.isFocusing && state.focusEnergy > 0.01) {
    deg *= FOCUS_HALF_ANGLE_MULT;
  }
  return (deg * Math.PI) / 180;
}

export function getActiveBeamReach(state: SimState): number {
  return BEAM_REACH * (state.isFocusing && state.focusEnergy > 0.01 ? FOCUS_REACH_MULT : 1);
}

export function isPointInBeam(
  x: number,
  y: number,
  beamAngle: number,
  halfAngleRad: number,
  reachPx: number,
  hullMarginPx: number
): boolean {
  const dx = x - LIGHTHOUSE_X;
  const dy = y - LIGHTHOUSE_Y;
  const dist = Math.hypot(dx, dy);
  if (dist > reachPx + hullMarginPx) return false;
  if (dist < 18) return true;
  const pointAngle = Math.atan2(dy, dx);
  const diff = Math.abs(shortestAngleDiff(pointAngle, beamAngle));
  const angularSlack = Math.atan2(hullMarginPx, dist);
  return diff <= halfAngleRad + angularSlack;
}

export function isPointInDenseFog(
  x: number,
  y: number,
  storm: StormData,
  fogStates: SimState['fogStates']
): boolean {
  for (let i = 0; i < storm.fogBanks.length; i++) {
    const base = storm.fogBanks[i];
    const fState = fogStates[i];
    if (!fState || fState.burnClearing >= 0.45 || base.alpha < 0.1) continue;
    const cos = Math.cos(-base.rotation);
    const sin = Math.sin(-base.rotation);
    const dx = x - fState.x;
    const dy = y - fState.y;
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;
    const normDist =
      (lx * lx) / Math.max(1, base.rx * base.rx) +
      (ly * ly) / Math.max(1, base.ry * base.ry);
    if (normDist <= 0.92) {
      return true;
    }
  }
  return false;
}

function createShipFromSpec(spec: SpawnSpec, shipName: string): Ship {
  const pos = evaluateLanePosition(spec, 0);
  const initOff = spec.isGhost ? 0 : spec.initialOffset;
  const startX = clamp(pos.x + pos.normalX * initOff, 10, FIELD_WIDTH - 10);
  const startY = clamp(
    pos.y + pos.normalY * initOff,
    SEA_TOP_Y + 14,
    SHORE_TOP_Y - 26
  );

  return {
    id: spec.id,
    spawnTime: spec.spawnTime,
    side: spec.side,
    kind: spec.kind,
    speedMult: spec.speedMult,
    x: startX,
    y: startY,
    startX: spec.startX,
    startY: spec.startY,
    controlX: spec.controlX,
    controlY: spec.controlY,
    endX: spec.endX,
    endY: spec.endY,
    progress: 0,
    pathLength: approximatePathLength(spec),
    laneOffset: initOff,
    driftDir: spec.driftDir,
    angle: pos.tangentAngle,
    name: spec.isGhost ? '' : truncateHullName(shipName),
    state: 'dark',
    graceTimer: 0,
    litAmount: 0,
    inFog: false,
    wasInFog: false,
    hasFlare: Boolean(spec.hasFlare),
    hornRevealTimer: 0,
    wakeHistory: [],
    isGhost: spec.isGhost,
    nearMissed: false,
    hasLitOnce: false,
    flashTimer: 0,
    sinkTilt: spec.driftDir * (0.45 + (spec.nameSlot % 3) * 0.18),
  };
}

export function createSimState(
  storm: StormData,
  _commenterNames: string[],
  _selfHandle: string,
  initialBeamAngle = BEAM_DEFAULT_ANGLE
): SimState {
  const clampedBeam = clamp(initialBeamAngle, BEAM_MIN_ANGLE, BEAM_MAX_ANGLE);
  return {
    elapsed: 0,
    duration: storm.durationSec,
    finished: false,
    failedByWrecks: false,
    wreckEndDelay: 0,
    beamAngle: clampedBeam,
    targetBeamAngle: clampedBeam,
    whipStress: 0,
    sweepDir: 0,
    sweepArcAccum: 0,
    lastReversalAge: 10,
    steadyStreak: 0,
    steadyBonusTimer: 0,
    comboStreak: 0,
    maxComboStreak: 0,
    score: 0,
    focusEnergy: 1,
    isFocusing: false,
    focusLocked: false,
    focusBurstRemaining: 0,
    hornCooldown: 0,
    hornPulseTimer: 0,
    screenShake: 0,
    savedCount: 0,
    crashedCount: 0,
    buoysLitCount: 0,
    ships: [],
    crashes: [],
    shipOutcomes: [],
    buoyTimers: (storm.buoys ?? []).map(() => 0),
    particles: [],
    fogStates: storm.fogBanks.map((f) => ({
      x: f.x,
      y: f.y,
      burnClearing: f.burnClearing,
    })),
    nextSpawnIdx: 0,
    nextGhostIdx: 0,
    shownNearMissLabel: false,
    hasDragged: false,
    nextParticleId: 1,
    totalPlayerShips: storm.spawns.length,
  };
}

export function activateFocus(state: SimState): boolean {
  if (state.finished || state.focusLocked || state.isFocusing) return false;
  if (state.focusEnergy < FOCUS_RECHARGE_READY) return false;
  state.isFocusing = true;
  state.focusBurstRemaining = Math.min(
    FOCUS_MAX_BURST_SEC,
    state.focusEnergy * FOCUS_MAX_BURST_SEC
  );
  return true;
}

export function stopFocus(state: SimState): void {
  if (!state.isFocusing) return;
  state.isFocusing = false;
  state.focusBurstRemaining = 0;
  if (state.focusEnergy < FOCUS_RECHARGE_READY) {
    state.focusLocked = true;
  }
}

function resolveShipName(
  slot: number,
  totalSpawns: number,
  commenterNames: string[],
  selfHandle: string
): string {
  const cleanSelf = truncateHullName(selfHandle || 'keeper');
  const selfSlot = Math.min(2, Math.max(0, totalSpawns - 1));
  if (slot === selfSlot && cleanSelf) {
    return cleanSelf;
  }
  if (commenterNames.length === 0) {
    return '';
  }
  return truncateHullName(commenterNames[slot % commenterNames.length] ?? '');
}

function pushParticle(
  state: SimState,
  kind: 'ember' | 'spark' | 'ripple' | 'close-label' | 'horn-ring' | 'wreck-label',
  x: number,
  y: number,
  vx: number,
  vy: number,
  maxAge: number,
  text?: string
): void {
  if (state.particles.length > 110) {
    state.particles.shift();
  }
  state.particles.push({
    id: state.nextParticleId++,
    kind,
    x,
    y,
    vx,
    vy,
    age: 0,
    maxAge,
    text,
  });
}

export function triggerHornPulse(state: SimState): boolean {
  if (state.finished || state.hornCooldown > 0) return false;
  state.hornCooldown = HORN_COOLDOWN;
  state.hornPulseTimer = 1.25;
  pushParticle(state, 'horn-ring', LIGHTHOUSE_X, LIGHTHOUSE_Y, 0, 0, 1.25);

  for (const ship of state.ships) {
    if (ship.isGhost || ship.state === 'saved' || ship.state === 'crashed') continue;
    ship.hornRevealTimer = HORN_REVEAL_DURATION;
    // Emergency acoustic warning pulls unlit ships 38% back toward safe channel
    ship.laneOffset *= 0.62;
  }
  return true;
}

function recordCrash(
  state: SimState,
  ship: Ship,
  label: 'wrecked' | 'aground' | 'collision',
  events: SimEvent[]
): void {
  ship.state = 'crashed';
  ship.flashTimer = 2.4;
  state.crashedCount += 1;
  state.steadyStreak = 0;
  state.comboStreak = 0;
  state.shipOutcomes.push('crashed');
  state.screenShake = Math.min(1, state.screenShake + (label === 'collision' ? 0.72 : 0.55));

  const cellKey = getCrashCellKey(ship.x, ship.y);
  const regionId = getRegionForPoint(ship.x, ship.y);
  state.crashes.push({
    cellKey,
    regionId,
    time: state.elapsed,
    x: ship.x,
    y: ship.y,
  });
  pushParticle(state, 'ripple', ship.x, ship.y, 0, 0, 1.35);
  pushParticle(state, 'wreck-label', ship.x, ship.y - 12, 0, -10, 1.35, label);
  events.push({
    type: 'crashed',
    x: ship.x,
    y: ship.y,
    cellKey,
    regionId,
    reason: label,
  });
}

export function stepSim(
  state: SimState,
  storm: StormData,
  dt: number,
  commenterNames: string[],
  selfHandle: string
): SimEvent[] {
  if (state.finished) return [];

  const events: SimEvent[] = [];
  state.elapsed = Math.min(state.duration, state.elapsed + dt);

  // 1. Beam easing with max turn speed clamp & rapid left-right wiper detection
  const clampedTarget = clamp(state.targetBeamAngle, BEAM_MIN_ANGLE, BEAM_MAX_ANGLE);
  const diff = shortestAngleDiff(clampedTarget, state.beamAngle);
  const smoothedDelta = diff * (1 - Math.exp(-dt * BEAM_FOLLOW));
  // Rapid back-and-forth shaking adds Fresnel gearing drag
  const gearFactor = 1 - state.whipStress * 0.48;
  const maxDelta = ((BEAM_MAX_SPEED_DEG * Math.PI) / 180) * gearFactor * dt;
  const appliedDelta = clamp(smoothedDelta, -maxDelta, maxDelta);
  state.beamAngle = clamp(state.beamAngle + appliedDelta, BEAM_MIN_ANGLE, BEAM_MAX_ANGLE);

  const absAngVel = Math.abs(appliedDelta) / Math.max(0.0001, dt);
  state.lastReversalAge += dt;
  const moveSign: -1 | 0 | 1 =
    appliedDelta > 0.004 ? 1 : appliedDelta < -0.004 ? -1 : 0;
  if (moveSign !== 0) {
    if (state.sweepDir === 0) {
      state.sweepDir = moveSign;
      state.sweepArcAccum = Math.abs(appliedDelta);
    } else if (moveSign === state.sweepDir) {
      state.sweepArcAccum += Math.abs(appliedDelta);
    } else {
      // Direction reversed: continuous rapid back-and-forth sweeps build whipStress
      if (state.sweepArcAccum >= 0.22 && state.lastReversalAge <= 0.56) {
        state.whipStress = clamp(state.whipStress + 0.28, 0, 1);
      }
      state.sweepDir = moveSign;
      state.sweepArcAccum = Math.abs(appliedDelta);
      state.lastReversalAge = 0;
    }
  }
  if (absAngVel < 1.15 || state.lastReversalAge > 0.62) {
    state.whipStress = Math.max(0, state.whipStress - dt * 0.68);
  }

  if (state.steadyBonusTimer > 0) {
    state.steadyBonusTimer = Math.max(0, state.steadyBonusTimer - dt);
  }
  if (state.hornCooldown > 0) {
    state.hornCooldown = Math.max(0, state.hornCooldown - dt);
  }
  if (state.hornPulseTimer > 0) {
    state.hornPulseTimer = Math.max(0, state.hornPulseTimer - dt);
  }
  if (state.screenShake > 0) {
    state.screenShake = Math.max(0, state.screenShake - dt * 2.4);
  }

  // Focus timed burst capacitor: auto-stops back to normal lamp & locks until recharged
  if (state.isFocusing) {
    state.focusBurstRemaining = Math.max(0, state.focusBurstRemaining - dt);
    state.focusEnergy = Math.max(0, state.focusEnergy - FOCUS_DRAIN_PER_SEC * dt);
    if (state.focusBurstRemaining <= 0 || state.focusEnergy <= 0.01) {
      state.isFocusing = false;
      state.focusBurstRemaining = 0;
      state.focusLocked = true;
      events.push({ type: 'focus-end', x: LIGHTHOUSE_X, y: LIGHTHOUSE_Y });
    }
  } else {
    const regenMult = storm.featureModifiers?.focusRegenMult ?? 1;
    state.focusEnergy = Math.min(
      1,
      state.focusEnergy + FOCUS_REGEN_PER_SEC * regenMult * dt
    );
    if (state.focusLocked && state.focusEnergy >= FOCUS_RECHARGE_READY) {
      state.focusLocked = false;
    }
  }

  const halfAngleRad = getActiveBeamHalfAngleRad(state, storm);
  const reachPx = getActiveBeamReach(state);
  const focusActive = state.isFocusing && state.focusEnergy > 0.01;

  // 1b. Update Relay Channel Buoys ignited by sweeping beam
  const buoys = storm.buoys ?? [];
  for (let b = 0; b < buoys.length; b++) {
    const buoy = buoys[b];
    const wasLit = (state.buoyTimers[b] ?? 0) > 0;
    if (wasLit) {
      state.buoyTimers[b] = Math.max(0, state.buoyTimers[b] - dt);
    }
    const hitByBeam = isPointInBeam(
      buoy.x,
      buoy.y,
      state.beamAngle,
      halfAngleRad,
      reachPx,
      14
    );
    if (hitByBeam) {
      if (!wasLit) {
        state.buoysLitCount += 1;
        state.score += BUOY_LIT_SCORE;
        pushParticle(state, 'ember', buoy.x, buoy.y - 6, 0, -24, 0.9);
        pushParticle(
          state,
          'close-label',
          buoy.x,
          buoy.y - 16,
          0,
          -14,
          1.0,
          `+${BUOY_LIT_SCORE} buoy`
        );
        events.push({ type: 'buoy-lit', x: buoy.x, y: buoy.y });
      }
      state.buoyTimers[b] = BUOY_DURATION;
    }
  }

  // 2. Drift moving fog banks & burn clearing where focused beam or lit buoys shine
  for (let i = 0; i < storm.fogBanks.length; i++) {
    const base = storm.fogBanks[i];
    const fState = state.fogStates[i];
    if (!fState) continue;
    fState.x += base.vx * dt;
    fState.y += base.vy * dt;
    if (fState.x < 60) fState.x = FIELD_WIDTH - 60;
    if (fState.x > FIELD_WIDTH - 60) fState.x = 60;
    fState.y = clamp(fState.y, SEA_TOP_Y + 46, SHORE_TOP_Y - 46);

    const fogInBeam = isPointInBeam(
      fState.x,
      fState.y,
      state.beamAngle,
      halfAngleRad,
      reachPx,
      base.rx * 0.65
    );
    const fogNearBuoy = buoys.some(
      (buoy, bIdx) =>
        (state.buoyTimers[bIdx] ?? 0) > 0 &&
        Math.hypot(fState.x - buoy.x, fState.y - buoy.y) < buoy.radius + base.rx * 0.45
    );
    if (fogInBeam || fogNearBuoy) {
      const burnRate = fogInBeam && focusActive ? 1.85 : 0.48;
      fState.burnClearing = Math.min(0.92, fState.burnClearing + burnRate * dt);
    } else {
      fState.burnClearing = Math.max(0, fState.burnClearing - 0.18 * dt);
    }
  }

  // 3. Spawn scheduled ships & ghost ships
  while (
    state.nextSpawnIdx < storm.spawns.length &&
    storm.spawns[state.nextSpawnIdx].spawnTime <= state.elapsed
  ) {
    const spec = storm.spawns[state.nextSpawnIdx];
    const name = resolveShipName(
      spec.nameSlot,
      storm.spawns.length,
      commenterNames,
      selfHandle
    );
    state.ships.push(createShipFromSpec(spec, name));
    state.nextSpawnIdx++;
  }

  while (
    state.nextGhostIdx < storm.ghostSpawns.length &&
    storm.ghostSpawns[state.nextGhostIdx].spawnTime <= state.elapsed
  ) {
    const spec = storm.ghostSpawns[state.nextGhostIdx];
    state.ships.push(createShipFromSpec(spec, ''));
    state.nextGhostIdx++;
  }

  // 4. Update ships
  const progressRatio = state.elapsed / Math.max(1, state.duration);
  const isStormActive = progressRatio >= 0.25 && progressRatio <= 0.85;
  const windForce = isStormActive ? storm.windStrength * 13 : 0;

  for (const ship of state.ships) {
    if (ship.state === 'saved' || ship.state === 'crashed') {
      if (ship.flashTimer > 0) {
        ship.flashTimer = Math.max(0, ship.flashTimer - dt);
      }
      continue;
    }

    if (ship.hornRevealTimer > 0) {
      ship.hornRevealTimer = Math.max(0, ship.hornRevealTimer - dt);
    }

    if (ship.isGhost) {
      ship.progress += (DARK_SPEED * 0.82 * dt) / ship.pathLength;
      const lane = evaluateLanePosition(ship, ship.progress);
      ship.x = lane.x;
      ship.y = lane.y;
      ship.angle = lane.tangentAngle;
      if (ship.progress >= 1) {
        ship.state = 'saved';
      }
      continue;
    }

    ship.inFog = isPointInDenseFog(ship.x, ship.y, storm, state.fogStates);
    if (ship.inFog) {
      ship.wasInFog = true;
    }

    const classProfile = SHIP_CLASS_PROFILE[ship.kind];
    const hullMargin = SHIP_RADIUS * classProfile.hullMarginMult;

    const rawInBeam = isPointInBeam(
      ship.x,
      ship.y,
      state.beamAngle,
      halfAngleRad,
      reachPx,
      hullMargin
    );

    // Dense fog scatters normal wide light; Focus or nearby lit Channel Buoy guides safely
    const litByBuoy = buoys.some(
      (buoy, bIdx) =>
        (state.buoyTimers[bIdx] ?? 0) > 0 &&
        Math.hypot(ship.x - buoy.x, ship.y - buoy.y) <=
          buoy.radius + (ship.kind === 'trawler' ? 10 : 0)
    );
    const effectiveInBeam = (rawInBeam && (!ship.inFog || focusActive)) || litByBuoy;

    const whipActive = state.whipStress > 0.45;
    const lockScale = whipActive ? Math.max(0.12, 1 - state.whipStress * 0.88) : 1;

    if (effectiveInBeam) {
      const chargeRate = litByBuoy ? 8.0 : 4.8 * (whipActive ? 0.22 : 1);
      ship.litAmount = Math.min(1, ship.litAmount + dt * chargeRate);
      if (ship.litAmount >= 0.22 || litByBuoy) {
        if (ship.state === 'dark') {
          events.push({ type: 'lit', x: ship.x, y: ship.y });
        }
        ship.state = 'lit';
        ship.hasLitOnce = true;
        // Grace scales with deliberate dwell time instead of instant full lock on 1-frame graze
        const maxGrace = whipActive ? 0.05 : 0.94 * classProfile.graceMult;
        ship.graceTimer = Math.min(maxGrace, ship.litAmount * 0.98 * classProfile.graceMult);
      } else {
        // Brief grazing flash without deliberate tracking does not steer the vessel
        ship.state = 'dark';
      }
    } else if (ship.graceTimer > 0 && !whipActive) {
      ship.graceTimer = Math.max(0, ship.graceTimer - dt);
      ship.state = 'lit';
      ship.litAmount = Math.max(0.26, ship.litAmount - dt * 1.45);
    } else {
      ship.graceTimer = 0;
      ship.state = 'dark';
      // Normal beam touching a fogged ship produces weak scatter glow without helm lock
      const scatterFloor = rawInBeam && ship.inFog ? 0.24 : 0;
      ship.litAmount = Math.max(scatterFloor, ship.litAmount - dt * 4);
    }

    const isGuided = ship.state === 'lit';
    const forwardSpeed = (isGuided ? LIT_SPEED : DARK_SPEED) * ship.speedMult;
    ship.progress += (forwardSpeed * dt) / ship.pathLength;

    if (isGuided) {
      const corrSpeed =
        LIT_CORRECT *
        classProfile.correctMult *
        lockScale *
        (rawInBeam && effectiveInBeam && focusActive ? FOCUS_CORRECTION_MULT : 1);
      if (ship.laneOffset > 0) {
        ship.laneOffset = Math.max(0, ship.laneOffset - corrSpeed * dt);
      } else if (ship.laneOffset < 0) {
        ship.laneOffset = Math.min(0, ship.laneOffset + corrSpeed * dt);
      }
    } else {
      // Dark ship cannot see the harbor and drifts further off-channel with wind & eddies
      const kindDriftMult = classProfile.driftMult;
      let currentPush = 0;
      for (const cur of storm.currents) {
        const distToCur = Math.hypot(ship.x - cur.x, ship.y - cur.y);
        if (distToCur < cur.radius) {
          const factor = 1 - distToCur / cur.radius;
          currentPush += cur.swirlDir * cur.strength * 20 * factor;
        }
      }
      const activeWindAngle = storm.gustyWind
        ? storm.windAngle * Math.cos(state.elapsed * 0.24)
        : storm.windAngle;
      const windTerm =
        Math.sin(activeWindAngle) >= 0
          ? windForce * Math.abs(Math.sin(activeWindAngle) + 0.35)
          : -windForce * Math.abs(Math.sin(activeWindAngle) - 0.35);

      const awayDir =
        Math.abs(ship.laneOffset) > 6
          ? ship.laneOffset >= 0
            ? 1
            : -1
          : ship.driftDir;

      // Ships warned by the Signal Horn temporarily arrest most of their blind drift
      const hornDampen = ship.hornRevealTimer > 0 ? 0.15 : 1;

      ship.laneOffset +=
        (awayDir * DARK_DRIFT * kindDriftMult + windTerm * 0.45 + currentPush) *
        hornDampen *
        dt;
      ship.laneOffset = clamp(ship.laneOffset, -150, 150);
    }

    const lane = evaluateLanePosition(ship, ship.progress);
    const rawX = lane.x + lane.normalX * ship.laneOffset;
    const rawY = lane.y + lane.normalY * ship.laneOffset;
    ship.x = clamp(rawX, 10, FIELD_WIDTH - 10);
    ship.y = clamp(rawY, SEA_TOP_Y + 14, SHORE_TOP_Y - 12);
    ship.angle = lane.tangentAngle + clamp(-ship.laneOffset * 0.003, -0.4, 0.4);

    // Record short water wake trail every few px
    if (
      ship.wakeHistory.length === 0 ||
      Math.hypot(
        ship.x - ship.wakeHistory[ship.wakeHistory.length - 1].x,
        ship.y - ship.wakeHistory[ship.wakeHistory.length - 1].y
      ) > 8
    ) {
      ship.wakeHistory.push({ x: ship.x, y: ship.y });
      if (ship.wakeHistory.length > 7) {
        ship.wakeHistory.shift();
      }
    }

    // Rock collisions and illuminated reef avoidance
    let hitRock = false;
    for (const rock of storm.rocks) {
      const dx = ship.x - rock.x;
      const dy = ship.y - rock.y;
      const dist = Math.hypot(dx, dy);
      const coreHitDist = rock.coreRadius + SHIP_RADIUS;
      const avoidDist = coreHitDist + NEAR_MISS + (isGuided ? 14 : 0);

      if (dist < coreHitDist && (!isGuided || dist < rock.coreRadius * 0.65)) {
        recordCrash(state, ship, 'wrecked', events);
        hitRock = true;
        break;
      }

      if (dist < avoidDist) {
        const dotNormal = dx * lane.normalX + dy * lane.normalY;
        const pushSign = dotNormal >= 0 ? 1 : -1;
        const overlap = avoidDist - dist;
        ship.laneOffset += pushSign * Math.max(overlap * 0.55, (isGuided ? 58 : 24) * dt);

        if (dist < coreHitDist + NEAR_MISS && !ship.nearMissed) {
          ship.nearMissed = true;
          pushParticle(state, 'spark', ship.x, ship.y - 6, pushSign * 12, -16, 0.45);
          if (isGuided) {
            state.score += CLOSE_CALL_SCORE;
            pushParticle(
              state,
              'close-label',
              ship.x,
              ship.y - 16,
              0,
              -12,
              1.1,
              `+${CLOSE_CALL_SCORE} close`
            );
          } else if (!state.shownNearMissLabel) {
            state.shownNearMissLabel = true;
            pushParticle(
              state,
              'close-label',
              ship.x,
              ship.y - 16,
              0,
              -12,
              1.1,
              'close'
            );
          }
          events.push({ type: 'near-miss', x: ship.x, y: ship.y });
        }
      }
    }

    if (hitRock) continue;

    // Realistic southern coastline / breakwater seawall vs narrow harbor mouth check
    const hitSouthernShore = ship.y >= HARBOR_MOUTH_Y + 4;
    const distFromMouthX = Math.abs(ship.x - HARBOR_MOUTH_X);
    const distToHarbor = Math.hypot(
      ship.x - HARBOR_MOUTH_X,
      ship.y - HARBOR_MOUTH_Y
    );

    if (hitSouthernShore && distFromMouthX > HARBOR_MOUTH_HALF_WIDTH) {
      recordCrash(state, ship, 'aground', events);
      continue;
    }

    if (ship.progress >= 1 || distToHarbor <= 16) {
      const mouthTol = HARBOR_MOUTH_HALF_WIDTH + classProfile.mouthBonusPx;
      if (
        distToHarbor <= mouthTol &&
        ship.hasLitOnce &&
        Math.abs(ship.laneOffset) <= mouthTol + 4
      ) {
        ship.state = 'saved';
        ship.flashTimer = 0.6;
        state.savedCount += 1;
        state.steadyStreak += 1;
        state.comboStreak += 1;
        state.shipOutcomes.push(ship.hasFlare ? 'flare' : 'saved');
        if (state.comboStreak > state.maxComboStreak) {
          state.maxComboStreak = state.comboStreak;
        }
        const mult =
          state.comboStreak >= 9
            ? 4
            : state.comboStreak >= 6
            ? 3
            : state.comboStreak >= 3
            ? 2
            : 1;
        let pts = classProfile.baseScore * mult + classProfile.skillBonus;
        if (ship.wasInFog) pts += 75;
        if (ship.hasFlare) {
          pts += 150;
          state.focusEnergy = Math.min(1, state.focusEnergy + 0.4);
          if (state.focusEnergy >= FOCUS_RECHARGE_READY) {
            state.focusLocked = false;
          }
        }
        state.score += pts;

        const callout = ship.hasFlare
          ? `+${pts} flare +focus`
          : ship.kind === 'clipper'
          ? `+${pts} small skiff!`
          : ship.wasInFog
          ? `+${pts} fog rescue`
          : mult > 1
          ? `+${pts} · ${mult}×`
          : `+${pts}`;

        pushParticle(
          state,
          'ember',
          HARBOR_MOUTH_X + Math.sin(ship.x) * 8,
          HARBOR_MOUTH_Y - 6,
          0,
          -28,
          1.05
        );
        pushParticle(
          state,
          'close-label',
          HARBOR_MOUTH_X,
          HARBOR_MOUTH_Y - 18,
          0,
          -14,
          1.05,
          callout
        );
        events.push({
          type: 'saved',
          x: HARBOR_MOUTH_X,
          y: HARBOR_MOUTH_Y,
          streak: state.comboStreak,
          hasFlare: ship.hasFlare,
        });

        if (state.steadyStreak >= STEADY_STREAK) {
          state.steadyStreak = 0;
          state.steadyBonusTimer = STEADY_BONUS_DURATION;
          events.push({ type: 'steady-bonus', x: LIGHTHOUSE_X, y: LIGHTHOUSE_Y });
        }
      } else {
        // Reached coastline off-channel or blind without seeing the harbor mouth
        recordCrash(state, ship, 'aground', events);
      }
    }
  }

  // 5. Ship-to-ship visibility avoidance & blind collisions
  for (let i = 0; i < state.ships.length; i++) {
    const a = state.ships[i];
    if (a.isGhost || a.state === 'saved' || a.state === 'crashed' || a.progress < 0.12) {
      continue;
    }
    for (let j = i + 1; j < state.ships.length; j++) {
      const b = state.ships[j];
      if (b.isGhost || b.state === 'saved' || b.state === 'crashed' || b.progress < 0.12) {
        continue;
      }
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 36) continue;

      const nearMouth =
        Math.hypot(a.x - HARBOR_MOUTH_X, a.y - HARBOR_MOUTH_Y) < 42 &&
        Math.hypot(b.x - HARBOR_MOUTH_X, b.y - HARBOR_MOUTH_Y) < 42;
      if (nearMouth) continue;

      const hullSum =
        SHIP_RADIUS *
        0.75 *
        (SHIP_CLASS_PROFILE[a.kind].hullMarginMult +
          SHIP_CLASS_PROFILE[b.kind].hullMarginMult);

      const eitherLit = a.state === 'lit' || b.state === 'lit';
      if (eitherLit) {
        const laneA = evaluateLanePosition(a, a.progress);
        const laneB = evaluateLanePosition(b, b.progress);
        const pushA = dx * laneA.normalX + dy * laneA.normalY >= 0 ? 1 : -1;
        const pushB = -dx * laneB.normalX - dy * laneB.normalY >= 0 ? 1 : -1;
        a.laneOffset += pushA * 38 * dt;
        b.laneOffset += pushB * 38 * dt;
      } else if (dist < Math.max(13, hullSum)) {
        recordCrash(state, a, 'collision', events);
        recordCrash(state, b, 'collision', events);
        break;
      }
    }
  }

  // 6. Advance particles
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.age >= p.maxAge) {
      state.particles.splice(i, 1);
    }
  }

  // 7. End of shift (normal timer or Watch wreck limit reached)
  if (
    storm.mode === 'watch' &&
    storm.maxWrecks > 0 &&
    state.crashedCount >= storm.maxWrecks
  ) {
    if (!state.failedByWrecks) {
      state.failedByWrecks = true;
      state.wreckEndDelay = 1.15;
    } else {
      state.wreckEndDelay = Math.max(0, state.wreckEndDelay - dt);
      if (state.wreckEndDelay <= 0) {
        state.finished = true;
      }
    }
  }

  if (state.elapsed >= state.duration) {
    state.finished = true;
  }

  return events;
}

