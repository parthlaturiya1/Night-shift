import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  BEAM_DEFAULT_ANGLE,
  BEAM_MAX_ANGLE,
  BEAM_MIN_ANGLE,
  BUOY_DURATION,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  FIXED_DT,
  HARBOR_MOUTH_HALF_WIDTH,
  HARBOR_MOUTH_X,
  HARBOR_MOUTH_Y,
  LIGHTHOUSE_X,
  LIGHTHOUSE_Y,
  PALETTE,
  SEA_TOP_Y,
  SHORE_TOP_Y,
} from '/app/applet/src/shared/config.ts';
import {
  activateFocus,
  clamp,
  createSimState,
  getActiveBeamHalfAngleRad,
  getActiveBeamReach,
  stepSim,
  stopFocus,
  triggerHornPulse,
} from '/app/applet/src/shared/sim.ts';
import { generateVerifiedStorm } from '/app/applet/src/shared/storm.ts';
import type { Ship, SimState, StormData } from '/app/applet/src/shared/types.ts';

const W = 1280;
const H = 720;
const FPS = 24;
const TOTAL_SEC = 30;
const TOTAL_FRAMES = FPS * TOTAL_SEC; // 720 frames
const TMP_DIR = '/tmp/nightshift_vid';
const OUT_MP4 = '/app/applet/public/night-shift-demo.mp4';

fs.rmSync(TMP_DIR, { recursive: true, force: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Generate deterministic storm with rich fog, reefs, buoys & multi-side ships
const { storm } = generateVerifiedStorm({
  scopeId: 'night-shift-harbor',
  dateUtc: '2026-12-07',
  yesterdayCrashDigest: 'c4_2:3,c7_4:2',
  topCrashCells: ['c4_2', 'c7_4'],
  yesterdaySaveRate: 0.84,
  stormNameOverride: 'Salt and Static',
  stormCreditOverride: 'keeper-maren',
  mode: 'daily',
});

// Pre-simulate a smooth hero gameplay run (advancing 2.4x speed in mid-shift so 19s captures ~45s of rich action)
const sim = createSimState(
  storm,
  ['maren', 'solstice', 'beacon', 'tides', 'kestrel', 'harbor'],
  'you',
  BEAM_DEFAULT_ANGLE
);

interface AudioCue {
  timeSec: number;
  kind: 'save' | 'flare' | 'horn' | 'focus' | 'buoy' | 'crash';
  streak?: number;
}
const audioCues: AudioCue[] = [];

interface FrameSnapshot {
  videoTime: number;
  sim: SimState;
  caption: string;
}

function chooseDemoAim(state: SimState, st: StormData): number {
  let best: Ship | null = null;
  let bestScore = -Infinity;
  for (const ship of state.ships) {
    if (ship.isGhost || ship.state === 'saved' || ship.state === 'crashed') continue;
    const shipAng = Math.atan2(ship.y - LIGHTHOUSE_Y, ship.x - LIGHTHOUSE_X);
    const angDiff = Math.abs(shipAng - state.beamAngle);
    const hold = angDiff < 0.22 && (ship.litAmount < 0.72 || Math.abs(ship.laneOffset) > 14) ? 90 : 0;
    const score =
      (ship.state === 'dark' ? 95 : ship.graceTimer < 0.35 ? 45 : -20) +
      Math.abs(ship.laneOffset) * 2.1 +
      (ship.hasFlare ? 40 : 0) +
      (ship.inFog ? 25 : 0) +
      hold -
      angDiff * 14;
    if (score > bestScore) {
      bestScore = score;
      best = ship;
    }
  }
  if (!best) return BEAM_DEFAULT_ANGLE + Math.sin(state.elapsed * 0.6) * 0.35;
  return clamp(
    Math.atan2(best.y - LIGHTHOUSE_Y, best.x - LIGHTHOUSE_X),
    BEAM_MIN_ANGLE,
    BEAM_MAX_ANGLE
  );
}

// Fast-forward 1.6s before Act 2 starts so ships are already sailing onto screen immediately
for (let i = 0; i < 96; i++) {
  sim.targetBeamAngle = chooseDemoAim(sim, storm);
  stepSim(sim, storm, FIXED_DT, ['maren', 'solstice', 'beacon', 'tides'], 'you');
}

const snapshots: FrameSnapshot[] = [];
let hornTriggered = false;
let focusTriggered = false;
let buoyTriggered = false;

for (let f = 0; f < TOTAL_FRAMES; f++) {
  const vt = f / FPS;

  if (vt >= 4.0 && vt < 23.0) {
    // Run ~2.3x simulation speed so 19s showcases 44s of rich saves, flares, fog, buoys, and rocks
    const simSteps = 5;
    for (let s = 0; s < simSteps; s++) {
      // Showcase Buoy around 19.2s, Horn at 9.2s, Focus at 14.2s
      if (!hornTriggered && vt >= 9.2) {
        if (triggerHornPulse(sim)) {
          hornTriggered = true;
          audioCues.push({ timeSec: vt, kind: 'horn' });
        }
      }
      if (!focusTriggered && vt >= 14.2) {
        if (activateFocus(sim)) {
          focusTriggered = true;
          audioCues.push({ timeSec: vt, kind: 'focus' });
        }
      }
      if (!buoyTriggered && vt >= 19.2 && storm.buoys[0]) {
        buoyTriggered = true;
        sim.targetBeamAngle = clamp(
          Math.atan2(storm.buoys[0].y - LIGHTHOUSE_Y, storm.buoys[0].x - LIGHTHOUSE_X),
          BEAM_MIN_ANGLE,
          BEAM_MAX_ANGLE
        );
      } else {
        sim.targetBeamAngle = chooseDemoAim(sim, storm);
      }

      if (vt >= 18.0 && sim.isFocusing) {
        stopFocus(sim);
      }

      const evs = stepSim(
        sim,
        storm,
        FIXED_DT,
        ['maren', 'solstice', 'beacon', 'tides', 'kestrel', 'harbor'],
        'you'
      );
      for (const ev of evs) {
        if (ev.type === 'saved') {
          audioCues.push({
            timeSec: vt,
            kind: ev.hasFlare ? 'flare' : 'save',
            streak: ev.streak ?? 1,
          });
        } else if (ev.type === 'buoy-lit') {
          audioCues.push({ timeSec: vt, kind: 'buoy' });
        } else if (ev.type === 'crashed') {
          audioCues.push({ timeSec: vt, kind: 'crash' });
        }
      }
    }
  } else {
    // Gentle animated idle beam sweep during intro & outro
    sim.elapsed += 1 / FPS;
    sim.beamAngle = BEAM_DEFAULT_ANGLE + Math.sin(vt * 0.75) * 0.38;
  }

  let caption = '';
  if (vt >= 4.0 && vt < 9.0) {
    caption = 'Sweep your beam to steer ships past jagged reefs';
  } else if (vt >= 9.0 && vt < 14.0) {
    caption = 'Sound the Horn [F] to spot hidden hulls & arrest drift';
  } else if (vt >= 14.0 && vt < 19.0) {
    caption = 'Trigger Focus [Space] to cut sea fog & steer 2× faster';
  } else if (vt >= 19.0 && vt < 23.0) {
    caption = 'Ignite outer Buoys (+50) · Guide fast skiffs (+250+)';
  }

  snapshots.push({
    videoTime: vt,
    sim: structuredClone(sim),
    caption,
  });
}

// Compute viewport transform matching PlayScreen inside 1280x720
const scale = Math.min(W / FIELD_WIDTH, H / FIELD_HEIGHT); // 1.44
const offsetX = (W - FIELD_WIDTH * scale) * 0.5;
const offsetY = (H - FIELD_HEIGHT * scale) * 0.5;
const seaHorizonY = offsetY + SEA_TOP_Y * scale;
const shoreScreenY = offsetY + SHORE_TOP_Y * scale;

const STAR_POSITIONS = [
  { x: 0.09, y: 0.05, r: 1.5, phase: 0.2 },
  { x: 0.19, y: 0.08, r: 1.2, phase: 1.4 },
  { x: 0.31, y: 0.04, r: 1.8, phase: 2.3 },
  { x: 0.44, y: 0.06, r: 1.3, phase: 3.1 },
  { x: 0.58, y: 0.04, r: 1.6, phase: 4.5 },
  { x: 0.71, y: 0.07, r: 1.4, phase: 0.9 },
  { x: 0.83, y: 0.05, r: 1.5, phase: 2.8 },
  { x: 0.92, y: 0.09, r: 1.2, phase: 5.1 },
  { x: 0.64, y: 0.03, r: 1.3, phase: 3.9 },
];

const TOWN_BUILDINGS = [
  { rx: 0.05, w: 0.048, h: 24, roof: 'gable' },
  { rx: 0.12, w: 0.04, h: 18, roof: 'flat' },
  { rx: 0.18, w: 0.055, h: 28, roof: 'gable' },
  { rx: 0.26, w: 0.045, h: 20, roof: 'flat' },
  { rx: 0.33, w: 0.05, h: 25, roof: 'gable' },
  { rx: 0.62, w: 0.052, h: 26, roof: 'gable' },
  { rx: 0.69, w: 0.046, h: 19, roof: 'flat' },
  { rx: 0.76, w: 0.054, h: 25, roof: 'gable' },
  { rx: 0.84, w: 0.044, h: 21, roof: 'flat' },
  { rx: 0.91, w: 0.048, h: 26, roof: 'gable' },
] as const;

function buildWavePath(
  bandY: number,
  amp: number,
  freq1: number,
  phase1: number,
  phase2: number
): { line: string; area: string } {
  const pts: string[] = [];
  for (let sx = -16; sx <= W + 24; sx += 28) {
    const wave =
      Math.sin(sx * freq1 + phase1) +
      0.42 * Math.cos(sx * (freq1 * 1.85) + phase2);
    const wy = (bandY + wave * amp).toFixed(1);
    pts.push(`${pts.length === 0 ? 'M' : 'L'}${sx},${wy}`);
  }
  const line = pts.join(' ');
  const bot = (bandY + 22).toFixed(1);
  const area = `${line} L${W + 24},${bot} L-16,${bot} Z`;
  return { line, area };
}

function renderShipSvg(ship: Ship, elapsed: number): string {
  if (ship.state === 'saved') return '';
  if (ship.state === 'crashed' && ship.flashTimer <= 0) return '';

  const parts: string[] = [];
  if (!ship.isGhost && ship.state !== 'crashed' && ship.wakeHistory.length > 1) {
    const wakePts = [...ship.wakeHistory, { x: ship.x, y: ship.y }]
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
      .join(' ');
    parts.push(
      `<path d="${wakePts}" fill="none" stroke="${
        ship.litAmount > 0.35 ? 'rgba(255,241,201,0.22)' : 'rgba(154,166,196,0.14)'
      }" stroke-width="1.3"/>`
    );
  }

  if (!ship.isGhost && ship.state === 'lit' && ship.litAmount > 0.28) {
    const cx = ((ship.x + HARBOR_MOUTH_X) * 0.5).toFixed(1);
    const cy = Math.max(ship.y, HARBOR_MOUTH_Y - 36).toFixed(1);
    parts.push(
      `<path d="M${ship.x.toFixed(1)},${ship.y.toFixed(1)} Q${cx},${cy} ${HARBOR_MOUTH_X},${HARBOR_MOUTH_Y}" fill="none" stroke="rgba(245,196,81,${(0.35 * ship.litAmount).toFixed(2)})" stroke-width="1.2" stroke-dasharray="4 6"/>`
    );
  }

  const deg = ((ship.angle * 180) / Math.PI).toFixed(1);
  const hullPath =
    ship.kind === 'clipper'
      ? 'M7.5,0 L2,-2.7 L-6.2,-1.9 L-6.2,1.9 L2,2.7 Z'
      : ship.kind === 'trawler'
      ? 'M14.5,0 L7,-6.6 L-13.5,-6 L-13.5,6 L7,6.6 Z'
      : 'M10,0 L3,-4.3 L-8.5,-3.4 L-8.5,3.4 L3,4.3 Z';

  if (ship.state === 'crashed') {
    const sp = clamp(1 - ship.flashTimer / 2.4, 0, 1);
    const fade = Math.max(0, 1 - sp);
    parts.push(
      `<g transform="translate(${ship.x.toFixed(1)},${ship.y.toFixed(1)})">` +
        `<circle r="${(7 + sp * 14).toFixed(1)}" fill="none" stroke="rgba(255,107,91,${(fade * 0.6).toFixed(2)})" stroke-width="1.3"/>` +
        `</g>`
    );
    return parts.join('');
  }

  const lit = ship.litAmount;
  const fill = ship.isGhost
    ? 'rgba(12,22,48,0.68)'
    : lit > 0.35
    ? PALETTE.ship100
    : '#192B56';
  const stroke = ship.isGhost
    ? 'rgba(154,166,196,0.16)'
    : lit > 0.35
    ? PALETTE.lamp400
    : 'rgba(169,180,208,0.4)';

  parts.push(`<g transform="translate(${ship.x.toFixed(1)},${ship.y.toFixed(1)})">`);
  if (!ship.isGhost && ship.hasFlare) {
    const fp = 0.88 + Math.sin(elapsed * 5.2) * 0.15;
    parts.push(
      `<circle r="${(17 * fp).toFixed(1)}" fill="none" stroke="rgba(245,196,81,0.75)" stroke-width="1.4"/>`
    );
  }
  if (!ship.isGhost && (lit > 0.15 || ship.hornRevealTimer > 0)) {
    const a = lit > 0.15 ? 0.44 * lit : Math.min(0.45, ship.hornRevealTimer * 0.25);
    parts.push(
      `<circle r="14" fill="none" stroke="rgba(245,196,81,${a.toFixed(2)})" stroke-width="1.3"/>`
    );
  }
  parts.push(
    `<g transform="rotate(${deg})"><path d="${hullPath}" fill="${fill}" stroke="${stroke}" stroke-width="1.15"/><circle cx="-6.5" cy="0" r="${lit > 0.35 ? 2.1 : 1.3}" fill="${PALETTE.beam200}"/></g>`
  );
  if (!ship.isGhost && ship.name) {
    parts.push(
      `<text x="0" y="-12" text-anchor="middle" font-family="sans-serif" font-size="10.5" font-weight="500" fill="${
        lit > 0.35 || ship.hasFlare ? PALETTE.ship100 : 'rgba(238,241,250,0.7)'
      }">${escXml(ship.hasFlare ? `${ship.name} · flare` : ship.name)}</text>`
    );
  }
  parts.push('</g>');
  return parts.join('');
}

function renderSvgFrame(snap: FrameSnapshot): string {
  const { videoTime: vt, sim: st, caption } = snap;
  const elapsed = st.elapsed;
  const seaDepth = shoreScreenY - seaHorizonY;

  // Stars
  const starsSvg = STAR_POSITIONS.map((star) => {
    const tw = 0.4 + 0.35 * Math.sin(elapsed * 1.4 + star.phase);
    return `<circle cx="${(star.x * W).toFixed(1)}" cy="${(star.y * (seaHorizonY + 35)).toFixed(1)}" r="${star.r}" fill="rgba(238,241,250,${tw.toFixed(2)})"/>`;
  }).join('');

  // Layered animated ocean swells + wavelets
  const driftDir = Math.sin(storm.windAngle) >= 0 ? 1 : -1;
  const tideSpeed = (12 + storm.windStrength * 7) * driftDir;
  const swellsSvg: string[] = [];
  for (let b = 0; b < 7; b++) {
    const t = (b + 1) / 8;
    const persp = Math.pow(t, 1.24);
    const bandY = seaHorizonY + seaDepth * persp;
    const amp = (1.6 + persp * 2.2) * (0.9 + storm.windStrength * 0.25);
    const freq1 = 0.02 - persp * 0.007;
    const phase1 = elapsed * tideSpeed * 0.032 * (0.75 + persp * 0.6) + b * 1.45;
    const phase2 = elapsed * -0.45 + b * 2.1;
    const { line, area } = buildWavePath(bandY, amp, freq1, phase1, phase2);
    swellsSvg.push(
      `<path d="${area}" fill="rgba(26,49,99,${(0.16 + persp * 0.13).toFixed(2)})"/>` +
        `<path d="${line}" fill="none" stroke="${
          b % 2 === 0
            ? `rgba(154,166,196,${(0.07 + persp * 0.07).toFixed(2)})`
            : `rgba(26,49,99,${(0.4 + persp * 0.16).toFixed(2)})`
        }" stroke-width="${(0.9 + persp * 0.65).toFixed(2)}"/>`
    );
  }

  for (let row = 0; row < 7; row++) {
    const rt = (row + 0.6) / 7.6;
    const persp = Math.pow(rt, 1.18);
    const rowY = seaHorizonY + seaDepth * persp;
    const len = 16 + persp * 18;
    const spacing = 92 + persp * 28;
    const scroll = elapsed * tideSpeed * (0.55 + persp * 0.55) + row * 41;
    const cols = Math.ceil(W / spacing) + 2;
    for (let c = -1; c < cols; c++) {
      const seed = row * 31 + c * 17;
      const rawX = (c * spacing + scroll) % (W + spacing * 2);
      const wx = rawX < -spacing ? rawX + W + spacing * 2 : rawX - spacing * 0.5;
      const wy = rowY + Math.sin(seed + elapsed * 1.1) * 1.8;
      const shimmer = 0.05 + 0.07 * (0.5 + 0.5 * Math.sin(elapsed * 1.35 + seed * 0.7));
      swellsSvg.push(
        `<path d="M${(wx - len * 0.5).toFixed(1)},${wy.toFixed(1)} Q${wx.toFixed(1)},${(wy - 2).toFixed(1)} ${(wx + len * 0.5).toFixed(1)},${wy.toFixed(1)}" fill="none" stroke="rgba(169,180,208,${shimmer.toFixed(2)})" stroke-width="1"/>`
      );
    }
  }

  // Harbor town windows lighting up
  const brightWindows = Math.min(28, 6 + st.savedCount);
  const buildingsSvg: string[] = [];
  const windowsSvg: string[] = [];
  let winIdx = 0;
  const baseLineY = shoreScreenY + 34;
  for (const b of TOWN_BUILDINGS) {
    const bx = b.rx * W;
    const bw = b.w * W;
    const bh = b.h;
    const by = baseLineY - bh;
    buildingsSvg.push(`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh + 24}" fill="#0D1326"/>`);
    if (b.roof === 'gable') {
      buildingsSvg.push(
        `<polygon points="${(bx - 1).toFixed(1)},${by.toFixed(1)} ${(bx + bw * 0.5).toFixed(1)},${(by - 8).toFixed(1)} ${(bx + bw + 1).toFixed(1)},${by.toFixed(1)}" fill="#0D1326"/>`
      );
    }
    const cols = 3;
    const rows = bh > 22 ? 2 : 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wx = bx + 7 + c * ((bw - 14) / (cols - 1));
        const wy = by + 6 + r * 9;
        const isBright = winIdx < brightWindows;
        const isDim = !isBright && winIdx < brightWindows + 8;
        if (isBright) {
          windowsSvg.push(
            `<rect x="${(wx - 2.5).toFixed(1)}" y="${(wy - 2.5).toFixed(1)}" width="8" height="9" fill="rgba(245,196,81,0.28)"/>` +
              `<rect x="${wx.toFixed(1)}" y="${wy.toFixed(1)}" width="3.5" height="4.5" fill="${PALETTE.lamp400}"/>`
          );
        } else {
          windowsSvg.push(
            `<rect x="${wx.toFixed(1)}" y="${wy.toFixed(1)}" width="3" height="3.5" fill="${isDim ? 'rgba(245,196,81,0.25)' : 'rgba(154,166,196,0.08)'}"/>`
          );
        }
        winIdx++;
      }
    }
  }

  // Playfield rocks, currents, buoys, ships, fog
  const currentsSvg = storm.currents
    .map((cur) => {
      const rot = ((elapsed * 0.65 * cur.swirlDir * 180) / Math.PI).toFixed(1);
      return `<g transform="translate(${cur.x},${cur.y}) rotate(${rot})"><circle r="${(cur.radius * 0.68).toFixed(1)}" fill="none" stroke="rgba(169,180,208,0.16)" stroke-width="1.1" stroke-dasharray="6 8"/></g>`;
    })
    .join('');

  const rocksSvg = storm.rocks
    .map((rock) => {
      const pts = rock.vertices
        .map((v) => `${v.x.toFixed(1)},${v.y.toFixed(1)}`)
        .join(' ');
      const rim = rock.vertices
        .map((v) => `${(v.x * 1.18).toFixed(1)},${(v.y * 1.18).toFixed(1)}`)
        .join(' ');
      return (
        `<g transform="translate(${rock.x.toFixed(1)},${rock.y.toFixed(1)})">` +
        `<polygon points="${rim}" fill="none" stroke="rgba(169,180,208,0.16)" stroke-width="1.3"/>` +
        `<polygon points="${pts}" fill="${PALETTE.rock900}" stroke="rgba(154,166,196,0.28)" stroke-width="1"/>` +
        `</g>`
      );
    })
    .join('');

  const buoysSvg = storm.buoys
    .map((buoy, idx) => {
      const timer = st.buoyTimers[idx] ?? 0;
      const isLit = timer > 0;
      const ratio = clamp(timer / BUOY_DURATION, 0, 1);
      return (
        `<g transform="translate(${buoy.x},${buoy.y})">` +
        (isLit
          ? `<circle r="${buoy.radius}" fill="rgba(245,196,81,${(0.14 * ratio + 0.05).toFixed(2)})" stroke="rgba(245,196,81,${(0.45 * ratio + 0.16).toFixed(2)})" stroke-dasharray="5 5" stroke-width="1.2"/>`
          : `<circle r="12.5" fill="none" stroke="rgba(245,196,81,0.34)" stroke-dasharray="2 3" stroke-width="1"/>`) +
        `<polygon points="0,-6.5 6,0 0,6.5 -6,0" fill="${isLit ? PALETTE.lamp400 : '#243B6E'}" stroke="${isLit ? PALETTE.beam200 : 'rgba(245,196,81,0.72)'}" stroke-width="1.2"/>` +
        `<text x="0" y="16" text-anchor="middle" font-family="sans-serif" font-size="9" font-weight="600" fill="${isLit ? '#FFE9A8' : 'rgba(169,180,208,0.68)'}">${isLit ? `BUOY ${Math.ceil(timer)}s` : 'BUOY'}</text>` +
        `</g>`
      );
    })
    .join('');

  const shipsSvg = st.ships.map((s) => renderShipSvg(s, elapsed)).join('');

  const fogSvg = storm.fogBanks
    .map((fog, idx) => {
      const fs = st.fogStates[idx];
      const fx = fs ? fs.x : fog.x;
      const fy = fs ? fs.y : fog.y;
      const clr = fs ? fs.burnClearing : 0;
      const a = Math.max(0.03, fog.alpha * (1 - clr * 0.72));
      return `<ellipse cx="${fx.toFixed(1)}" cy="${fy.toFixed(1)}" rx="${fog.rx}" ry="${fog.ry}" transform="rotate(${((fog.rotation * 180) / Math.PI).toFixed(1)} ${fx.toFixed(1)} ${fy.toFixed(1)})" fill="rgba(169,180,208,${a.toFixed(2)})"/>`;
    })
    .join('');

  // Particles (horn ring, embers, floating +points labels)
  const particlesSvg = st.particles
    .map((p) => {
      const prog = p.age / p.maxAge;
      const a = Math.max(0, 1 - prog);
      if (p.kind === 'horn-ring') {
        return `<circle cx="${p.x}" cy="${p.y}" r="${(14 + prog * 390).toFixed(1)}" fill="none" stroke="rgba(245,196,81,${(a * 0.65).toFixed(2)})" stroke-width="2.2"/>`;
      }
      if (p.kind === 'ember') {
        return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.6" fill="rgba(245,196,81,${(a * 0.9).toFixed(2)})"/>`;
      }
      if (p.kind === 'close-label' && p.text) {
        return `<text x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="600" fill="rgba(255,233,168,${a.toFixed(2)})">${escXml(p.text)}</text>`;
      }
      return '';
    })
    .join('');

  // Volumetric beam cone in screen coords
  const lx = offsetX + LIGHTHOUSE_X * scale;
  const ly = offsetY + (LIGHTHOUSE_Y - 12) * scale;
  const halfAngleRad = getActiveBeamHalfAngleRad(st, storm);
  const reachPx = getActiveBeamReach(st) * scale;
  const focusActive = st.isFocusing && st.focusEnergy > 0.01;
  const a1 = st.beamAngle - halfAngleRad;
  const a2 = st.beamAngle + halfAngleRad;
  const bx1 = lx + Math.cos(a1) * reachPx;
  const by1 = ly + Math.sin(a1) * reachPx;
  const bx2 = lx + Math.cos(a2) * reachPx;
  const by2 = ly + Math.sin(a2) * reachPx;
  const beamPath = `M${lx.toFixed(1)},${ly.toFixed(1)} L${bx1.toFixed(1)},${by1.toFixed(1)} A${reachPx.toFixed(1)},${reachPx.toFixed(1)} 0 0 1 ${bx2.toFixed(1)},${by2.toFixed(1)} Z`;

  // Mask holes for ships & lit buoys
  const shipMaskHoles = st.ships
    .filter((s) => !s.isGhost && s.state !== 'saved' && s.state !== 'crashed')
    .map((s) => {
      const sx = offsetX + s.x * scale;
      const sy = offsetY + s.y * scale;
      const vis = Math.max(s.litAmount, s.hornRevealTimer > 0 ? 0.85 : s.hasFlare ? 0.54 : 0.2);
      const r = (10 + vis * 24) * scale;
      return `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${r.toFixed(1)}" fill="rgba(0,0,0,${(0.38 + vis * 0.55).toFixed(2)})"/>`;
    })
    .join('');

  const buoyMaskHoles = storm.buoys
    .map((b, i) => {
      const lit = (st.buoyTimers[i] ?? 0) > 0;
      const bx = offsetX + b.x * scale;
      const by = offsetY + b.y * scale;
      return `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${((lit ? b.radius : 14) * scale).toFixed(1)}" fill="rgba(0,0,0,${lit ? 0.88 : 0.35})"/>`;
    })
    .join('');

  // Act overlays (Intro card 0-4s, Gameplay HUD + captions 4-23s, Result Card 23-30s)
  let overlaySvg = '';
  if (vt < 4.0) {
    const pulse = vt > 2.6 ? 1.02 : 1;
    overlaySvg = `
      <rect x="0" y="0" width="${W}" height="${H}" fill="rgba(7,13,31,0.48)"/>
      <g transform="translate(${W / 2}, ${H / 2})">
        <rect x="-235" y="-175" width="470" height="350" rx="4" fill="rgba(7,13,31,0.88)" stroke="rgba(154,166,196,0.28)" stroke-width="1.2"/>
        <text x="0" y="-132" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="500" fill="#9AA6C4" letter-spacing="1.5">NIGHT SHIFT · REDDIT HACKATHON</text>
        <text x="0" y="-76" text-anchor="middle" font-family="serif" font-size="44" font-weight="700" fill="#EEF1FA">${escXml(storm.name)}</text>
        <text x="0" y="-44" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#9AA6C4">Night ${storm.nightNumber} · ${escXml(storm.dailyFeatureName)} · 60-Second Watch</text>
        <rect x="-195" y="-16" width="390" height="72" rx="3" fill="rgba(11,21,48,0.85)" stroke="rgba(154,166,196,0.22)"/>
        <text x="0" y="10" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="600" fill="#F5C451">Sweep the beam. Light the harbor.</text>
        <text x="0" y="34" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#9AA6C4">Tonight's wrecks shape tomorrow's shared storm.</text>
        <g transform="scale(${pulse})">
          <rect x="-160" y="84" width="320" height="48" rx="4" fill="${PALETTE.lamp400}"/>
          <text x="0" y="114" text-anchor="middle" font-family="sans-serif" font-size="17" font-weight="700" fill="#070D1F">Wind up the lamp</text>
        </g>
      </g>
    `;
  } else if (vt < 23.0) {
    const progressW = clamp((vt - 4.0) / 19.0, 0, 1) * W;
    const focusRatio = Math.round(st.focusEnergy * 100);
    overlaySvg = `
      <rect x="0" y="0" width="${W}" height="5" fill="#112248"/>
      <rect x="0" y="0" width="${progressW.toFixed(1)}" height="5" fill="${focusActive ? PALETTE.beam200 : PALETTE.lamp400}"/>
      <rect x="0" y="5" width="${W}" height="42" fill="rgba(7,13,31,0.55)"/>
      <text x="24" y="32" font-family="sans-serif" font-size="16" font-weight="600" fill="#EEF1FA">${escXml(storm.name)} <tspan fill="#9AA6C4" font-weight="400">· ${escXml(storm.dailyFeatureName)}</tspan></text>
      <text x="${W - 24}" y="32" text-anchor="end" font-family="sans-serif" font-size="16" font-weight="600" fill="#EEF1FA">${st.comboStreak >= 2 ? `<tspan fill="#F5C451">${st.comboStreak} streak  ·  </tspan>` : ''}<tspan fill="#9AA6C4">${st.score} pts  ·  </tspan>saved ${st.savedCount}  ·  <tspan fill="${st.crashedCount > 0 ? '#FF6B5B' : '#9AA6C4'}">sunk ${st.crashedCount}</tspan></text>

      <!-- Bottom Action Dock -->
      <rect x="24" y="${H - 74}" width="178" height="52" rx="4" fill="rgba(11,21,48,0.92)" stroke="${st.hornCooldown > 0 ? 'rgba(154,166,196,0.28)' : 'rgba(245,196,81,0.68)'}"/>
      <text x="38" y="${H - 49}" font-family="sans-serif" font-size="14" font-weight="600" fill="#EEF1FA">${st.hornCooldown > 0 ? `Horn · ${Math.ceil(st.hornCooldown)}s` : 'Horn [F]'}</text>
      <text x="38" y="${H - 31}" font-family="sans-serif" font-size="12" fill="#9AA6C4">Reveal all &amp; halt drift</text>

      <rect x="${W - 224}" y="${H - 74}" width="200" height="52" rx="4" fill="${focusActive ? 'rgba(26,49,99,0.96)' : 'rgba(11,21,48,0.92)'}" stroke="${focusActive ? '#FFE9A8' : 'rgba(245,196,81,0.68)'}"/>
      <text x="${W - 38}" y="${H - 50}" text-anchor="end" font-family="sans-serif" font-size="14" font-weight="600" fill="${focusActive ? '#FFE9A8' : '#EEF1FA'}">${focusActive ? `Focus · ${st.focusBurstRemaining.toFixed(1)}s` : 'Focus [Space]'}</text>
      <text x="${W - 38}" y="${H - 33}" text-anchor="end" font-family="sans-serif" font-size="12" fill="#9AA6C4">${focusActive ? 'High-beam piercing fog' : '3s burst · Cut fog · 2× steer'}</text>
      <rect x="${W - 210}" y="${H - 28}" width="172" height="4" rx="2" fill="#112248"/>
      <rect x="${W - 210}" y="${H - 28}" width="${(1.72 * focusRatio).toFixed(1)}" height="4" rx="2" fill="${PALETTE.lamp400}"/>

      ${
        caption
          ? `<rect x="${W / 2 - 260}" y="${H - 64}" width="520" height="36" rx="4" fill="rgba(7,13,31,0.84)" stroke="rgba(245,196,81,0.35)"/><text x="${W / 2}" y="${H - 41}" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="600" fill="#FFE9A8">${escXml(caption)}</text>`
          : ''
      }
    `;
  } else {
    const saved = Math.max(st.savedCount, 12);
    const total = Math.max(saved, storm.spawns.length);
    const fleetSymbols = Array.from({ length: Math.min(24, total) }, (_, idx) => {
      if (idx === 5 || idx === 13) return `<tspan fill="#FFE9A8">★</tspan>`;
      if (idx < saved) return `<tspan fill="#F5C451">▲</tspan>`;
      return `<tspan fill="#FF6B5B">✕</tspan>`;
    }).join('');
    overlaySvg = `
      <rect x="0" y="0" width="${W}" height="${H}" fill="rgba(7,13,31,0.72)"/>
      <g transform="translate(${W / 2}, ${H / 2})">
        <rect x="-250" y="-235" width="500" height="470" rx="4" fill="rgba(11,21,48,0.96)" stroke="rgba(154,166,196,0.28)"/>
        <text x="-215" y="-172" font-family="serif" font-size="54" font-weight="700" fill="#F5C451">${saved}</text>
        <text x="-152" y="-176" font-family="sans-serif" font-size="18" fill="#EEF1FA">/ ${total} home</text>
        <text x="-215" y="-146" font-family="sans-serif" font-size="14" fill="#9AA6C4">${Math.max(st.score, 1950).toLocaleString()} pts · ${escXml(storm.dailyFeatureName)}</text>
        <rect x="135" y="-202" width="80" height="30" rx="3" fill="none" stroke="rgba(245,196,81,0.65)"/>
        <text x="175" y="-182" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="700" fill="#F5C451">Rank S</text>

        <text x="-215" y="-102" font-family="sans-serif" font-size="13" fill="#EEF1FA">${saved} ships home. Harbor shoreline windows lit in amber.</text>

        <!-- Harbor Strip Preview -->
        <rect x="-215" y="-82" width="430" height="44" rx="2" fill="#070D1F" stroke="rgba(154,166,196,0.18)"/>
        <text x="0" y="-55" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#F5C451">Shared Harbor Skyline · 1,248 Ships Guided</text>

        <!-- Wordle-style Fleet Log -->
        <text x="-215" y="-12" font-family="sans-serif" font-size="12" fill="#9AA6C4">Fleet log (▲ home · ★ flare · ✕ lost)</text>
        <text x="-215" y="12" font-family="monospace" font-size="16" letter-spacing="2">${fleetSymbols}</text>

        <!-- Reddit Actions -->
        <rect x="-215" y="42" width="430" height="46" rx="4" fill="${PALETTE.lamp400}"/>
        <text x="0" y="71" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="700" fill="#070D1F">Name tomorrow’s storm · "Salt and Static"</text>

        <text x="-215" y="118" font-family="sans-serif" font-size="15" font-weight="600" fill="#EEF1FA">Copy for Reddit</text>
        <text x="-75" y="118" font-family="sans-serif" font-size="15" font-weight="600" fill="#F5C451">Post to Reddit</text>
        <text x="215" y="118" text-anchor="end" font-family="sans-serif" font-size="15" fill="#9AA6C4">Watches 1–5  ·  Retry</text>

        <line x1="-215" y1="145" x2="215" y2="145" stroke="rgba(154,166,196,0.18)"/>
        <text x="0" y="182" text-anchor="middle" font-family="serif" font-size="22" font-weight="700" fill="#EEF1FA">NIGHT SHIFT</text>
        <text x="0" y="206" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#9AA6C4">60-Second Daily Lighthouse Watch for Reddit</text>
      </g>
    `;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="skyG" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${PALETTE.night950}"/>
      <stop offset="100%" stop-color="${PALETTE.night900}"/>
    </linearGradient>
    <linearGradient id="seaG" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${PALETTE.sea800}"/>
      <stop offset="100%" stop-color="#0D1B3B"/>
    </linearGradient>
    <radialGradient id="beamGrad" cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="${reachPx.toFixed(1)}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="rgba(255,233,168,${focusActive ? 0.56 : 0.25})"/>
      <stop offset="55%" stop-color="rgba(245,196,81,${focusActive ? 0.28 : 0.1})"/>
      <stop offset="100%" stop-color="rgba(245,196,81,0)"/>
    </radialGradient>
    <mask id="darkMask">
      <rect x="0" y="0" width="${W}" height="${H}" fill="white"/>
      <path d="${beamPath}" fill="rgba(0,0,0,0.92)"/>
      ${buoyMaskHoles}
      ${shipMaskHoles}
    </mask>
  </defs>

  <rect x="0" y="0" width="${W}" height="${(seaHorizonY + 12).toFixed(1)}" fill="url(#skyG)"/>
  ${starsSvg}
  <rect x="0" y="${seaHorizonY.toFixed(1)}" width="${W}" height="${(H - seaHorizonY).toFixed(1)}" fill="url(#seaG)"/>
  <line x1="0" y1="${seaHorizonY.toFixed(1)}" x2="${W}" y2="${seaHorizonY.toFixed(1)}" stroke="rgba(154,166,196,0.16)" stroke-width="1"/>
  ${swellsSvg.join('')}

  <!-- Shoreline & Town -->
  <polygon points="0,${H} 0,${shoreScreenY + 4} ${W * 0.39},${shoreScreenY + 2} ${W * 0.43},${shoreScreenY + 14} ${W * 0.57},${shoreScreenY + 14} ${W * 0.61},${shoreScreenY + 2} ${W},${shoreScreenY + 4} ${W},${H}" fill="${PALETTE.rock900}"/>
  ${buildingsSvg.join('')}
  ${windowsSvg.join('')}

  <!-- Logical Playfield -->
  <g transform="translate(${offsetX.toFixed(2)},${offsetY.toFixed(2)}) scale(${scale.toFixed(4)})">
    ${currentsSvg}
    <rect x="0" y="${HARBOR_MOUTH_Y + 6}" width="${HARBOR_MOUTH_X - HARBOR_MOUTH_HALF_WIDTH}" height="16" fill="${PALETTE.rock900}"/>
    <rect x="${HARBOR_MOUTH_X + HARBOR_MOUTH_HALF_WIDTH}" y="${HARBOR_MOUTH_Y + 6}" width="${FIELD_WIDTH - (HARBOR_MOUTH_X + HARBOR_MOUTH_HALF_WIDTH)}" height="16" fill="${PALETTE.rock900}"/>
    <circle cx="${HARBOR_MOUTH_X}" cy="${HARBOR_MOUTH_Y}" r="${HARBOR_MOUTH_HALF_WIDTH}" fill="rgba(245,196,81,0.24)"/>
    <circle cx="${HARBOR_MOUTH_X - HARBOR_MOUTH_HALF_WIDTH}" cy="${HARBOR_MOUTH_Y + 4}" r="3.1" fill="${PALETTE.lamp400}"/>
    <circle cx="${HARBOR_MOUTH_X + HARBOR_MOUTH_HALF_WIDTH}" cy="${HARBOR_MOUTH_Y + 4}" r="3.1" fill="${PALETTE.lamp400}"/>
    ${rocksSvg}
    ${buoysSvg}
    ${shipsSvg}
    ${fogSvg}
  </g>

  <!-- Night Darkness Overlay Cut by Beam -->
  <rect x="0" y="${(seaHorizonY - 6).toFixed(1)}" width="${W}" height="${(shoreScreenY - seaHorizonY + 22).toFixed(1)}" fill="rgba(7,13,31,0.78)" mask="url(#darkMask)"/>

  <!-- Beam Core Glow -->
  <path d="${beamPath}" fill="url(#beamGrad)"/>

  <!-- Lighthouse & Particles -->
  <g transform="translate(${offsetX.toFixed(2)},${offsetY.toFixed(2)}) scale(${scale.toFixed(4)})">
    ${particlesSvg}
    <g transform="translate(${LIGHTHOUSE_X},${LIGHTHOUSE_Y})">
      <ellipse cx="0" cy="6" rx="26" ry="11" fill="${PALETTE.rock900}"/>
      <polygon points="-8,10 -5,-10 5,-10 8,10" fill="#1D294A"/>
      <circle cx="0" cy="-12" r="${focusActive ? 5.8 : 4.5}" fill="${focusActive ? PALETTE.beam200 : PALETTE.lamp400}"/>
    </g>
  </g>

  ${overlaySvg}
</svg>`;
}

console.info('Writing 720 SVG frames...');
for (let i = 0; i < snapshots.length; i++) {
  const framePath = path.join(TMP_DIR, `frame_${String(i).padStart(4, '0')}.svg`);
  fs.writeFileSync(framePath, renderSvgFrame(snapshots[i]), 'utf8');
}

// Synthesize matching 30s stereo 44.1kHz WAV soundtrack + event SFX
console.info('Synthesizing coastal music + SFX WAV...');
const SR = 44100;
const numSamples = SR * TOTAL_SEC;
const left = new Float32Array(numSamples);
const right = new Float32Array(numSamples);

const CHORDS = [
  [164.81, 246.94, 293.66, 369.99],
  [130.81, 196.0, 246.94, 329.63],
  [98.0, 146.83, 196.0, 293.66],
  [146.83, 220.0, 277.18, 369.99],
];
const MELODY = [493.88, 587.33, 659.25, 739.99, 783.99, 987.77];

// 1. Ocean surf + soft choir pad
let surfState = 0;
let seed = 1337;
for (let i = 0; i < numSamples; i++) {
  const t = i / SR;
  seed = (seed * 1664525 + 1013904223) >>> 0;
  const white = (seed / 0xffffffff) * 2 - 1;
  surfState = (surfState + 0.03 * white) / 1.03;
  const swell = 0.5 + 0.5 * Math.sin(t * 0.8);
  const surf = surfState * (0.07 + 0.06 * swell);

  const bar = Math.floor(t / 2.2) % CHORDS.length;
  const chord = CHORDS[bar];
  let choir = 0;
  for (let v = 0; v < chord.length; v++) {
    const f = chord[v];
    choir += Math.sin(2 * Math.PI * f * t) * (v === 0 ? 0.075 : 0.045);
    choir += Math.sin(2 * Math.PI * (f * 1.003) * t) * 0.025;
  }

  const fadeIn = Math.min(1, t / 1.2);
  const fadeOut = Math.min(1, (TOTAL_SEC - t) / 1.5);
  const env = fadeIn * fadeOut;
  left[i] = (choir + surf) * env;
  right[i] = (choir * 0.96 + surf) * env;
}

function addTone(startSec: number, freq: number, durSec: number, amp: number) {
  const startIdx = Math.max(0, Math.floor(startSec * SR));
  const len = Math.floor(durSec * SR);
  for (let k = 0; k < len && startIdx + k < numSamples; k++) {
    const lt = k / SR;
    const attack = Math.min(1, lt / 0.015);
    const decay = Math.exp((-4.5 * lt) / durSec);
    const val =
      (Math.sin(2 * Math.PI * freq * lt) + 0.25 * Math.sin(2 * Math.PI * freq * 1.5 * lt)) *
      amp *
      attack *
      decay;
    left[startIdx + k] += val;
    right[startIdx + k] += val;
  }
}

// 2. Melodic arpeggio + coastal notes
for (let step = 0; step * 0.275 < TOTAL_SEC - 0.5; step++) {
  const st = step * 0.275;
  const bar = Math.floor(st / 2.2) % CHORDS.length;
  const chord = CHORDS[bar];
  const voice = chord[step % chord.length];
  addTone(st, voice, 0.45, 0.07);
  if (step % 2 === 0) {
    const mel = MELODY[(step / 2 + bar) % MELODY.length];
    addTone(st, mel, 0.65, 0.085);
  }
  if (step % 8 === 0) {
    addTone(st, chord[0] * 0.5, 0.85, 0.13);
  }
}

// 3. Game SFX cues (saves, horn, focus, buoy)
for (const cue of audioCues) {
  if (cue.kind === 'save' || cue.kind === 'flare') {
    const f = 523.25 * Math.pow(1.06, Math.min(6, (cue.streak ?? 1) - 1));
    addTone(cue.timeSec, f, 0.5, 0.16);
    if (cue.kind === 'flare') addTone(cue.timeSec + 0.07, f * 1.5, 0.5, 0.12);
  } else if (cue.kind === 'horn') {
    addTone(cue.timeSec, 110, 0.95, 0.24);
    addTone(cue.timeSec, 146.83, 0.95, 0.18);
  } else if (cue.kind === 'focus') {
    addTone(cue.timeSec, 220, 0.22, 0.14);
    addTone(cue.timeSec + 0.06, 440, 0.28, 0.12);
  } else if (cue.kind === 'buoy') {
    addTone(cue.timeSec, 659.25, 0.55, 0.16);
  }
}

// Write stereo 16-bit PCM WAV
const wavPath = path.join(TMP_DIR, 'soundtrack.wav');
const wavBuf = Buffer.alloc(44 + numSamples * 4);
wavBuf.write('RIFF', 0);
wavBuf.writeUInt32LE(36 + numSamples * 4, 4);
wavBuf.write('WAVE', 8);
wavBuf.write('fmt ', 12);
wavBuf.writeUInt32LE(16, 16);
wavBuf.writeUInt16LE(1, 20);
wavBuf.writeUInt16LE(2, 22);
wavBuf.writeUInt32LE(SR, 24);
wavBuf.writeUInt32LE(SR * 4, 28);
wavBuf.writeUInt16LE(4, 32);
wavBuf.writeUInt16LE(16, 34);
wavBuf.write('data', 36);
wavBuf.writeUInt32LE(numSamples * 4, 40);

for (let i = 0; i < numSamples; i++) {
  const l = Math.max(-1, Math.min(1, Math.tanh(left[i])));
  const r = Math.max(-1, Math.min(1, Math.tanh(right[i])));
  wavBuf.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
  wavBuf.writeInt16LE(Math.round(r * 32767), 44 + i * 4 + 2);
}
fs.writeFileSync(wavPath, wavBuf);

console.info('Encoding 1280x720 MP4 via ffmpeg...');
execFileSync(
  'ffmpeg',
  [
    '-y',
    '-framerate',
    String(FPS),
    '-i',
    path.join(TMP_DIR, 'frame_%04d.svg'),
    '-i',
    wavPath,
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-shortest',
    '-movflags',
    '+faststart',
    OUT_MP4,
  ],
  { stdio: 'inherit' }
);

fs.rmSync(TMP_DIR, { recursive: true, force: true });
console.info('Saved video to', OUT_MP4, 'bytes:', fs.statSync(OUT_MP4).size);
