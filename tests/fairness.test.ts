import assert from 'node:assert/strict';
import test from 'node:test';
import { runFairnessCheck } from '../src/shared/bot.ts';
import {
  BEAM_MAX_ANGLE,
  BEAM_MIN_ANGLE,
  FIXED_DT,
  FOCUS_MAX_BURST_SEC,
  FOCUS_RECHARGE_READY,
  LIGHTHOUSE_X,
  LIGHTHOUSE_Y,
  RUN_DURATION,
} from '../src/shared/config.ts';
import { truncateHullName, validateStormName } from '../src/shared/moderation.ts';
import { activateFocus, createSimState, stepSim } from '../src/shared/sim.ts';
import { generateVerifiedStorm } from '../src/shared/storm.ts';

test('deterministic storm generation includes multi-directional ships', () => {
  const opts = {
    scopeId: 'night-shift-harbor',
    dateUtc: '2026-11-23',
    yesterdayCrashDigest: 'c4_2:3,c6_4:2',
    topCrashCells: ['c4_2', 'c6_4'],
    yesterdaySaveRate: 0.82,
  };
  const a = generateVerifiedStorm(opts);
  const b = generateVerifiedStorm(opts);
  assert.equal(a.storm.seed, b.storm.seed);
  assert.equal(a.storm.name, b.storm.name);
  assert.deepEqual(a.storm.rocks, b.storm.rocks);
  assert.deepEqual(a.storm.spawns, b.storm.spawns);

  const distinctSides = new Set(a.storm.spawns.map((s) => s.side));
  assert.ok(
    distinctSides.size >= 3,
    `Expected ships arriving from multiple sides, got ${[...distinctSides].join(', ')}`
  );
});

test('next seven generated daily nights and Watch levels 1-5 pass 50-run fairness bot (>= 80%)', () => {
  const startMs = Date.parse('2026-11-23T00:00:00Z');
  for (let i = 0; i < 7; i++) {
    const dateUtc = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
    const { storm, fairness } = generateVerifiedStorm({
      scopeId: 'night-shift-harbor',
      dateUtc,
      yesterdayCrashDigest: i === 0 ? 'initial' : `c${(i + 3) % 10}_3:4,c5_4:2`,
      topCrashCells: i === 0 ? [] : [`c${(i + 3) % 10}_3`, 'c5_4'],
      yesterdaySaveRate: 0.84,
      mode: 'daily',
    });
    assert.equal(
      fairness.passed,
      true,
      `Night ${dateUtc} failed fairness (${(fairness.averageSaveRate * 100).toFixed(1)}%)`
    );
    assert.ok(storm.spawns.length >= 24 && storm.spawns.length <= 34);
    assert.ok(
      storm.rocks.length >= 7,
      `Expected denser reefs (>= 7 rocks) on ${dateUtc}, got ${storm.rocks.length}`
    );
  }

  for (let level = 1; level <= 5; level++) {
    const { storm, fairness } = generateVerifiedStorm({
      scopeId: 'night-shift-harbor',
      dateUtc: '2026-11-23',
      yesterdayCrashDigest: 'initial',
      topCrashCells: [],
      mode: 'watch',
      watchLevel: level,
    });
    assert.equal(
      fairness.passed,
      true,
      `Watch ${level} failed fairness (${(fairness.averageSaveRate * 100).toFixed(1)}%)`
    );
    const bot = runFairnessCheck(storm);
    assert.ok(bot.averageSaveRate >= 0.8);
  }
});

test('first ship saves within 8 seconds when lit and final ships resolve by 60 seconds', () => {
  const { storm } = generateVerifiedStorm({
    scopeId: 'night-shift-harbor',
    dateUtc: '2026-11-23',
    yesterdayCrashDigest: 'initial',
    topCrashCells: [],
    yesterdaySaveRate: null,
  });

  const state = createSimState(storm, ['maren'], 'keeper_one');
  let firstSaveTime = Infinity;

  const steps = Math.round(RUN_DURATION / FIXED_DT);
  for (let s = 0; s < steps; s++) {
    const firstActive = state.ships.find(
      (sh) => !sh.isGhost && (sh.state === 'dark' || sh.state === 'lit')
    );
    if (firstActive) {
      state.targetBeamAngle = Math.atan2(
        firstActive.y - LIGHTHOUSE_Y,
        firstActive.x - LIGHTHOUSE_X
      );
    }
    const evs = stepSim(state, storm, FIXED_DT, ['maren'], 'keeper_one');
    for (const ev of evs) {
      if (ev.type === 'saved' && firstSaveTime === Infinity) {
        firstSaveTime = state.elapsed;
      }
    }
  }

  assert.ok(
    firstSaveTime <= 8.0,
    `Expected first save within 8.0s, got ${firstSaveTime.toFixed(2)}s`
  );
  const unresolved = state.ships.filter(
    (sh) => !sh.isGhost && (sh.state === 'dark' || sh.state === 'lit')
  );
  assert.equal(unresolved.length, 0, 'Expected all player ships to resolve by 60s');
});

test('idle keeper with unlit ships does not auto-save the fleet', () => {
  const { storm } = generateVerifiedStorm({
    scopeId: 'night-shift-harbor',
    dateUtc: '2026-11-23',
    yesterdayCrashDigest: 'initial',
    topCrashCells: [],
    mode: 'daily',
  });

  const idleState = createSimState(storm, ['maren'], 'keeper_idle');
  // Point lighthouse far off-axis to simulate doing nothing
  idleState.beamAngle = 0.2;
  idleState.targetBeamAngle = 0.2;

  const steps = Math.round(RUN_DURATION / FIXED_DT);
  for (let s = 0; s < steps; s++) {
    stepSim(idleState, storm, FIXED_DT, ['maren'], 'keeper_idle');
  }

  assert.ok(
    idleState.savedCount <= 3,
    `Expected idle beam to save <= 3 ships, got ${idleState.savedCount} of ${storm.spawns.length}`
  );
  assert.ok(
    idleState.crashedCount >= storm.spawns.length - 4,
    `Expected neglected fleet to wreck/ground, got ${idleState.crashedCount} crashes`
  );
});

test('storm name moderation and hull truncation enforce safety rules', () => {
  assert.equal(validateStormName('ab').ok, false);
  assert.equal(validateStormName('https://example.com').ok, false);
  assert.equal(validateStormName('Hello u/someone').ok, false);
  assert.equal(validateStormName('ALL CAPS STORM').ok, false);
  assert.equal(validateStormName('The Quiet Bell').ok, true);

  assert.equal(truncateHullName('short'), 'short');
  assert.equal(truncateHullName('averylongkeepername').length, 14);
  assert.ok(truncateHullName('averylongkeepername').endsWith('…'));
});

test('daily updates rotate distinct features/beacons and difficulty oscillates up and down', () => {
  const startMs = Date.parse('2026-11-23T00:00:00Z');
  const featureNames = new Set<string>();
  const beaconNames = new Set<string>();
  const diffs: number[] = [];
  let hasUp = false;
  let hasDown = false;

  for (let i = 0; i < 7; i++) {
    const dateUtc = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
    const { storm } = generateVerifiedStorm({
      scopeId: 'night-shift-harbor',
      dateUtc,
      yesterdayCrashDigest: 'initial',
      topCrashCells: [],
      mode: 'daily',
    });
    featureNames.add(storm.dailyFeatureName);
    beaconNames.add(storm.dailyBeaconName);
    diffs.push(storm.difficulty);
    if (i > 0) {
      if (diffs[i] > diffs[i - 1]) hasUp = true;
      if (diffs[i] < diffs[i - 1]) hasDown = true;
    }
    assert.ok(
      storm.spawns.some((s) => s.hasFlare),
      `Expected at least one SOS flare vessel on ${dateUtc}`
    );
  }

  assert.equal(featureNames.size, 7, 'Expected 7 consecutive days to have distinct daily features');
  assert.equal(beaconNames.size, 7, 'Expected 7 consecutive days to have distinct beacon names');
  assert.ok(hasUp && hasDown, `Expected difficulty to oscillate up and down across days, got ${diffs.join(', ')}`);
});

test('focus burst stops automatically after duration and locks until recharged', () => {
  const { storm } = generateVerifiedStorm({
    scopeId: 'night-shift-harbor',
    dateUtc: '2026-11-23',
    yesterdayCrashDigest: 'initial',
    topCrashCells: [],
    mode: 'daily',
  });

  const state = createSimState(storm, ['maren'], 'keeper_focus');
  assert.equal(activateFocus(state), true);
  assert.equal(state.isFocusing, true);

  // Step past full burst duration; Focus must auto-terminate back to normal and lock
  const burstSteps = Math.ceil((FOCUS_MAX_BURST_SEC + 0.3) / FIXED_DT);
  for (let i = 0; i < burstSteps; i++) {
    stepSim(state, storm, FIXED_DT, ['maren'], 'keeper_focus');
  }
  assert.equal(state.isFocusing, false, 'Focus should auto-stop after burst completes');
  assert.equal(state.focusLocked, true, 'Focus should lock during cooldown');
  assert.equal(activateFocus(state), false, 'Locked Focus must reject activation before threshold');

  // Recharge until above FOCUS_RECHARGE_READY
  for (let i = 0; i < Math.ceil(3.0 / FIXED_DT); i++) {
    stepSim(state, storm, FIXED_DT, ['maren'], 'keeper_focus');
    if (state.focusEnergy >= FOCUS_RECHARGE_READY && !state.focusLocked) break;
  }
  assert.equal(state.focusLocked, false, 'Focus lock should clear once recharged');
  assert.equal(activateFocus(state), true, 'Focus should re-enable once recharged');
});

test('ships enter only from detectable lateral sea lanes and Channel Buoys ignite in beam', () => {
  const { storm } = generateVerifiedStorm({
    scopeId: 'night-shift-harbor',
    dateUtc: '2026-11-23',
    yesterdayCrashDigest: 'initial',
    topCrashCells: [],
    mode: 'daily',
  });

  assert.equal(storm.buoys.length, 2, 'Expected exactly 2 Channel Buoys in the bay');
  assert.ok(storm.buoys[0].radius <= 40, 'Expected smaller Channel Buoy radius');
  const buoySeparation = Math.hypot(
    storm.buoys[0].x - storm.buoys[1].x,
    storm.buoys[0].y - storm.buoys[1].y
  );
  assert.ok(
    buoySeparation >= 220,
    `Expected buoys placed far apart (>= 220px), got ${buoySeparation.toFixed(1)}px`
  );
  for (const spec of storm.spawns) {
    assert.ok(
      spec.startY >= 130 && spec.startY <= 278,
      `Spawn ${spec.id} (${spec.side}) started at y=${spec.startY}, outside lateral detectable lanes`
    );
    const distFromLighthouse = Math.hypot(
      spec.startX - LIGHTHOUSE_X,
      spec.startY - LIGHTHOUSE_Y
    );
    assert.ok(
      distFromLighthouse <= 355,
      `Spawn ${spec.id} started at dist=${distFromLighthouse.toFixed(1)}px, outside normal detection reach`
    );
  }

  // Aim lighthouse directly at first buoy and verify ignition + score + event
  const state = createSimState(storm, ['maren'], 'keeper_buoy');
  const buoy = storm.buoys[0];
  const buoyAngle = Math.atan2(buoy.y - LIGHTHOUSE_Y, buoy.x - LIGHTHOUSE_X);
  state.beamAngle = buoyAngle;
  state.targetBeamAngle = buoyAngle;

  let litEventSeen = false;
  for (let i = 0; i < 60; i++) {
    const evs = stepSim(state, storm, FIXED_DT, ['maren'], 'keeper_buoy');
    if (evs.some((e) => e.type === 'buoy-lit')) {
      litEventSeen = true;
    }
  }
  assert.equal(litEventSeen, true, 'Expected buoy-lit event when beam sweeps a buoy');
  assert.ok(state.buoysLitCount >= 1);
  assert.ok(state.buoyTimers[0] > 0);
  assert.ok(state.score >= 50);
});

test('small clippers score higher than big trawlers and collisions emit distinct crash reason', () => {
  const { storm } = generateVerifiedStorm({
    scopeId: 'night-shift-harbor',
    dateUtc: '2026-11-23',
    yesterdayCrashDigest: 'initial',
    topCrashCells: [],
    mode: 'daily',
  });

  // Verify saving a small clipper yields strictly more points than saving a big trawler
  const smallStorm = {
    ...storm,
    rocks: [],
    fogBanks: [],
    currents: [],
    buoys: [],
    spawns: [
      {
        ...storm.spawns[0],
        id: 'small-test',
        spawnTime: 0,
        kind: 'clipper' as const,
        speedMult: 1.24,
        startX: 220,
        startY: 392,
        controlX: 220,
        controlY: 408,
        endX: 220,
        endY: 424,
        initialOffset: 0,
        hasFlare: false,
      },
    ],
    ghostSpawns: [],
  };
  const bigStorm = {
    ...smallStorm,
    spawns: [
      {
        ...smallStorm.spawns[0],
        id: 'big-test',
        kind: 'trawler' as const,
        speedMult: 0.85,
      },
    ],
  };

  const simSmall = createSimState(smallStorm, ['maren'], 'keeper_a', Math.PI / 2);
  const simBig = createSimState(bigStorm, ['maren'], 'keeper_b', Math.PI / 2);

  for (let i = 0; i < 160; i++) {
    stepSim(simSmall, smallStorm, FIXED_DT, ['maren'], 'keeper_a');
    stepSim(simBig, bigStorm, FIXED_DT, ['maren'], 'keeper_b');
  }

  assert.equal(simSmall.savedCount, 1);
  assert.equal(simBig.savedCount, 1);
  assert.ok(
    simSmall.score > simBig.score,
    `Expected small ship score (${simSmall.score}) > big ship score (${simBig.score})`
  );

  // Verify two dark overlapping ships emit reason='collision'
  const colStorm = {
    ...smallStorm,
    spawns: [
      {
        ...smallStorm.spawns[0],
        id: 'col-a',
        spawnTime: 0,
        startX: 110,
        startY: 220,
        controlX: 165,
        controlY: 310,
        endX: 220,
        endY: 424,
        initialOffset: 0,
      },
      {
        ...smallStorm.spawns[0],
        id: 'col-b',
        spawnTime: 0,
        startX: 112,
        startY: 221,
        controlX: 165,
        controlY: 310,
        endX: 220,
        endY: 424,
        initialOffset: 0,
      },
    ],
  };
  const simCol = createSimState(colStorm, ['maren'], 'keeper_c', 0.15);
  let sawCollision = false;
  for (let i = 0; i < 200; i++) {
    const evs = stepSim(simCol, colStorm, FIXED_DT, ['maren'], 'keeper_c');
    if (evs.some((e) => e.type === 'crashed' && e.reason === 'collision')) {
      sawCollision = true;
      break;
    }
  }
  assert.equal(sawCollision, true, 'Expected ship-to-ship collision event to carry reason=collision');
});

test('continuous left-right beam wiper glitch triggers whipStress and cannot win', () => {
  const { storm } = generateVerifiedStorm({
    scopeId: 'night-shift-harbor',
    dateUtc: '2026-11-23',
    yesterdayCrashDigest: 'initial',
    topCrashCells: [],
    mode: 'daily',
  });

  const { storm: watchStorm } = generateVerifiedStorm({
    scopeId: 'night-shift-harbor',
    dateUtc: '2026-11-23',
    yesterdayCrashDigest: 'initial',
    topCrashCells: [],
    mode: 'watch',
    watchLevel: 2,
  });

  for (const activeStorm of [storm, watchStorm]) {
    const state = createSimState(activeStorm, ['maren'], 'keeper_wiper');
    const steps = Math.round(activeStorm.durationSec / FIXED_DT);
    let maxWhipStress = 0;

    for (let s = 0; s < steps; s++) {
      if (state.finished) break;
      // Continuously whip left-right-left-right every ~0.35s across the bay
      const phase = Math.floor(state.elapsed / 0.35) % 2;
      state.targetBeamAngle = phase === 0 ? BEAM_MIN_ANGLE : BEAM_MAX_ANGLE;
      stepSim(state, activeStorm, FIXED_DT, ['maren'], 'keeper_wiper');
      if (state.whipStress > maxWhipStress) {
        maxWhipStress = state.whipStress;
      }
    }

    const saveRate = state.savedCount / Math.max(1, activeStorm.spawns.length);
    assert.ok(
      maxWhipStress > 0.45,
      `Expected rapid left-right whipping to trigger whipStress > 0.45, got ${maxWhipStress.toFixed(2)}`
    );
    assert.ok(
      saveRate < 0.55,
      `Expected wiper glitch saveRate < 55%, got ${(saveRate * 100).toFixed(1)}% (${state.savedCount}/${activeStorm.spawns.length})`
    );
    if (activeStorm.mode === 'watch') {
      assert.ok(
        state.savedCount < activeStorm.requiredSaves || state.failedByWrecks,
        `Expected Watch wiper exploit to lose, but saved ${state.savedCount}/${activeStorm.requiredSaves}`
      );
    }
  }
});

