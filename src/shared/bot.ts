import {
  BEAM_DEFAULT_ANGLE,
  BEAM_MAX_ANGLE,
  BEAM_MIN_ANGLE,
  BOT_MIN_PASS_RATE,
  BOT_REACTION_DELAY_SEC,
  BOT_SIM_RUNS,
  FIXED_DT,
  HARBOR_MOUTH_X,
  HARBOR_MOUTH_Y,
  LIGHTHOUSE_X,
  LIGHTHOUSE_Y,
} from './config.ts';
import { mulberry32 } from './prng.ts';
import {
  activateFocus,
  clamp,
  createSimState,
  stepSim,
  stopFocus,
  triggerHornPulse,
} from './sim.ts';
import type { Ship, StormData } from './types.ts';

export interface FairnessReport {
  passed: boolean;
  averageSaveRate: number;
  minSaveRate: number;
  runs: number;
}

function chooseThreatenedShipAngle(
  ships: Ship[],
  storm: StormData,
  currentBeamAngle: number
): { angle: number; wantFocus: boolean; wantHorn: boolean } {
  let bestShip: Ship | null = null;
  let bestScore = -Infinity;
  let darkCount = 0;

  for (const ship of ships) {
    if (ship.isGhost || ship.state === 'saved' || ship.state === 'crashed') {
      continue;
    }
    if (ship.state === 'dark') darkCount++;

    let minRockDist = 200;
    for (const rock of storm.rocks) {
      const d = Math.hypot(ship.x - rock.x, ship.y - rock.y) - rock.coreRadius;
      if (d < minRockDist) minRockDist = d;
    }

    const offsetDanger = Math.abs(ship.laneOffset) * 2.1;
    const darkUrgency =
      ship.state === 'dark' ? 95 : ship.graceTimer < 0.35 ? 40 : -25;
    const fogUrgency = ship.inFog ? 26 : 0;
    const distToHarbor = Math.hypot(
      ship.x - HARBOR_MOUTH_X,
      ship.y - HARBOR_MOUTH_Y
    );
    const progressBonus = Math.max(0, (340 - distToHarbor) * 0.14);
    const rockUrgency = Math.max(0, 95 - minRockDist) * 2.4;
    const clipperUrgency = ship.kind === 'clipper' ? 18 : 0;
    const shipAngle = Math.atan2(ship.y - LIGHTHOUSE_Y, ship.x - LIGHTHOUSE_X);
    const angleDiff = Math.abs(shipAngle - currentBeamAngle);
    const turnPenalty = angleDiff * 14;
    const holdBonus =
      angleDiff < 0.20 && (ship.litAmount < 0.72 || Math.abs(ship.laneOffset) > 14)
        ? 85
        : 0;

    const priority =
      darkUrgency +
      fogUrgency +
      offsetDanger +
      rockUrgency +
      progressBonus +
      clipperUrgency +
      holdBonus -
      turnPenalty;

    if (priority > bestScore) {
      bestScore = priority;
      bestShip = ship;
    }
  }

  if (!bestShip) {
    return { angle: currentBeamAngle, wantFocus: false, wantHorn: false };
  }

  const dx = bestShip.x - LIGHTHOUSE_X;
  const dy = bestShip.y - LIGHTHOUSE_Y;
  const distFromLamp = Math.hypot(dx, dy);
  const targetAngle = Math.atan2(dy, dx);
  const wantFocus =
    Math.abs(targetAngle - currentBeamAngle) < 0.25 &&
    (bestShip.inFog ||
      distFromLamp > 315 ||
      Math.abs(bestShip.laneOffset) > 18);
  const wantHorn = darkCount >= 3;

  return {
    angle: clamp(targetAngle, BEAM_MIN_ANGLE, BEAM_MAX_ANGLE),
    wantFocus,
    wantHorn,
  };
}

/**
 * Simulates 50 runs with human-like 200 ms reaction delay and random start angles.
 */
export function runFairnessCheck(storm: StormData): FairnessReport {
  const rng = mulberry32((storm.seed ^ 0x9e3779b9) >>> 0);
  const delaySteps = Math.max(1, Math.round(BOT_REACTION_DELAY_SEC / FIXED_DT));
  const totalSteps = Math.round(storm.durationSec / FIXED_DT);

  let sumRates = 0;
  let minRate = 1;

  for (let run = 0; run < BOT_SIM_RUNS; run++) {
    const startAngle =
      BEAM_MIN_ANGLE + rng() * (BEAM_MAX_ANGLE - BEAM_MIN_ANGLE);
    const state = createSimState(
      storm,
      ['keeper_a', 'keeper_b'],
      'keeper_bot',
      startAngle
    );

    const queuedAngles: number[] = [];
    for (let k = 0; k < delaySteps; k++) {
      queuedAngles.push(BEAM_DEFAULT_ANGLE);
    }

    for (let step = 0; step < totalSteps; step++) {
      if (state.finished) break;
      const decision = chooseThreatenedShipAngle(
        state.ships,
        storm,
        state.beamAngle
      );
      queuedAngles.push(decision.angle);
      const delayedTarget = queuedAngles.shift() ?? decision.angle;
      state.targetBeamAngle = delayedTarget;
      if (decision.wantFocus) {
        if (!state.isFocusing) activateFocus(state);
      } else if (state.isFocusing && state.focusBurstRemaining < 2.2) {
        stopFocus(state);
      }
      if (decision.wantHorn && state.hornCooldown <= 0) {
        triggerHornPulse(state);
      }
      stepSim(state, storm, FIXED_DT, ['keeper_a', 'keeper_b'], 'keeper_bot');
    }

    const totalShips = Math.max(1, storm.spawns.length);
    const rate = state.savedCount / totalShips;
    sumRates += rate;
    if (rate < minRate) {
      minRate = rate;
    }
  }

  const averageSaveRate = sumRates / BOT_SIM_RUNS;
  return {
    passed: averageSaveRate >= BOT_MIN_PASS_RATE,
    averageSaveRate,
    minSaveRate: minRate,
    runs: BOT_SIM_RUNS,
  };
}
