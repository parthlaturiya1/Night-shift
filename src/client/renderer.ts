import {
  BUOY_DURATION,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  HARBOR_MOUTH_HALF_WIDTH,
  HARBOR_MOUTH_X,
  HARBOR_MOUTH_Y,
  LIGHTHOUSE_X,
  LIGHTHOUSE_Y,
  PALETTE,
  SEA_TOP_Y,
  SHORE_TOP_Y,
} from '../shared/config.ts';
import {
  getActiveBeamHalfAngleRad,
  getActiveBeamReach,
} from '../shared/sim.ts';
import type {
  ChannelBuoy,
  HarborNightRecord,
  Rock,
  Ship,
  SimState,
  StormData,
  TideCurrent,
} from '../shared/types.ts';

export interface RenderOptions {
  width: number;
  height: number;
  dpr: number;
  reducedMotion: boolean;
  highContrast: boolean;
  lowPerfMode: boolean;
  harborWindows: HarborNightRecord[];
  sessionSavedLit: number;
  pointerPreview?: { x: number; y: number } | null;
}

export interface ViewportTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export function computeViewportTransform(
  width: number,
  height: number
): ViewportTransform {
  const scale = Math.min(width / FIELD_WIDTH, height / FIELD_HEIGHT);
  const offsetX = (width - FIELD_WIDTH * scale) * 0.5;
  const offsetY = (height - FIELD_HEIGHT * scale) * 0.5;
  return { scale, offsetX, offsetY };
}

export function screenToLogical(
  clientX: number,
  clientY: number,
  rect: DOMRect
): { x: number; y: number } {
  const { scale, offsetX, offsetY } = computeViewportTransform(
    rect.width,
    rect.height
  );
  const localX = clientX - rect.left;
  const localY = clientY - rect.top;
  return {
    x: (localX - offsetX) / scale,
    y: (localY - offsetY) / scale,
  };
}

const STAR_POSITIONS = [
  { x: 0.11, y: 0.05, r: 1.1, phase: 0.2 },
  { x: 0.24, y: 0.08, r: 0.9, phase: 1.4 },
  { x: 0.37, y: 0.04, r: 1.3, phase: 2.3 },
  { x: 0.55, y: 0.07, r: 0.9, phase: 3.1 },
  { x: 0.71, y: 0.05, r: 1.2, phase: 4.5 },
  { x: 0.85, y: 0.06, r: 1.0, phase: 0.9 },
  { x: 0.94, y: 0.1, r: 0.85, phase: 2.8 },
  { x: 0.17, y: 0.1, r: 0.85, phase: 5.1 },
  { x: 0.64, y: 0.03, r: 1.0, phase: 3.9 },
];

const TOWN_BUILDINGS = [
  { rx: 0.04, w: 0.055, h: 20, roof: 'gable' },
  { rx: 0.11, w: 0.045, h: 15, roof: 'flat' },
  { rx: 0.17, w: 0.065, h: 24, roof: 'gable' },
  { rx: 0.25, w: 0.05, h: 17, roof: 'flat' },
  { rx: 0.32, w: 0.06, h: 21, roof: 'gable' },
  { rx: 0.61, w: 0.062, h: 23, roof: 'gable' },
  { rx: 0.69, w: 0.052, h: 16, roof: 'flat' },
  { rx: 0.77, w: 0.06, h: 21, roof: 'gable' },
  { rx: 0.85, w: 0.05, h: 18, roof: 'flat' },
  { rx: 0.92, w: 0.055, h: 22, roof: 'gable' },
] as const;

let darknessCanvas: HTMLCanvasElement | null = null;

function getDarknessBuffer(
  pixelW: number,
  pixelH: number
): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!darknessCanvas) {
    darknessCanvas = document.createElement('canvas');
  }
  if (darknessCanvas.width !== pixelW || darknessCanvas.height !== pixelH) {
    darknessCanvas.width = pixelW;
    darknessCanvas.height = pixelH;
  }
  return darknessCanvas.getContext('2d');
}

function drawHarborShoreline(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  shoreScreenY: number,
  harborWindows: HarborNightRecord[],
  sessionSavedLit: number
): void {
  const shoreHeight = Math.max(44, height - shoreScreenY);

  // Split harbor shoreline flanking the central breakwater mouth
  ctx.fillStyle = PALETTE.rock900;
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, shoreScreenY + 4);
  ctx.lineTo(width * 0.39, shoreScreenY + 2);
  ctx.lineTo(width * 0.43, shoreScreenY + 14);
  ctx.lineTo(width * 0.57, shoreScreenY + 14);
  ctx.lineTo(width * 0.61, shoreScreenY + 2);
  ctx.lineTo(width, shoreScreenY + 4);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(154, 166, 196, 0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, shoreScreenY + 4);
  ctx.lineTo(width * 0.39, shoreScreenY + 2);
  ctx.lineTo(width * 0.43, shoreScreenY + 14);
  ctx.moveTo(width * 0.57, shoreScreenY + 14);
  ctx.lineTo(width * 0.61, shoreScreenY + 2);
  ctx.lineTo(width, shoreScreenY + 4);
  ctx.stroke();

  let historicCount = 0;
  for (let i = 0; i < harborWindows.length; i++) {
    historicCount += harborWindows[i].windowsLit;
  }
  const dimWindows = Math.min(30, Math.max(6, Math.round(historicCount * 0.45)));
  const brightWindows = Math.min(30, sessionSavedLit);

  const windowSlots: Array<{ x: number; y: number }> = [];
  const baseLineY = shoreScreenY + Math.min(shoreHeight - 8, 28);

  for (const b of TOWN_BUILDINGS) {
    const bx = b.rx * width;
    const bw = Math.max(18, b.w * width);
    const bh = b.h;
    const by = baseLineY - bh;

    ctx.fillStyle = '#0D1326';
    ctx.fillRect(bx, by, bw, bh + 16);
    if (b.roof === 'gable') {
      ctx.beginPath();
      ctx.moveTo(bx - 1, by);
      ctx.lineTo(bx + bw * 0.5, by - 7);
      ctx.lineTo(bx + bw + 1, by);
      ctx.closePath();
      ctx.fill();
    }

    const cols = Math.max(2, Math.floor(bw / 11));
    const rows = bh > 20 ? 2 : 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        windowSlots.push({
          x: bx + 5 + c * ((bw - 10) / Math.max(1, cols - 1 || 1)),
          y: by + 5 + r * 8,
        });
      }
    }
  }

  for (let i = 0; i < windowSlots.length; i++) {
    const slot = windowSlots[i];
    const isBright = i < brightWindows;
    const isDim = !isBright && i < brightWindows + dimWindows;
    if (isBright) {
      ctx.fillStyle = PALETTE.lamp400;
      ctx.fillRect(slot.x - 1.5, slot.y - 2, 3.5, 4.5);
      ctx.fillStyle = 'rgba(245, 196, 81, 0.28)';
      ctx.fillRect(slot.x - 3.5, slot.y - 4, 7.5, 8.5);
    } else if (isDim) {
      ctx.fillStyle = 'rgba(245, 196, 81, 0.25)';
      ctx.fillRect(slot.x - 1.5, slot.y - 1.5, 3, 3.5);
    } else {
      ctx.fillStyle = 'rgba(154, 166, 196, 0.08)';
      ctx.fillRect(slot.x - 1.5, slot.y - 1.5, 3, 3.5);
    }
  }
}

function drawTideCurrent(
  ctx: CanvasRenderingContext2D,
  cur: TideCurrent,
  elapsed: number,
  reducedMotion: boolean
): void {
  ctx.save();
  ctx.translate(cur.x, cur.y);
  const rot = reducedMotion ? 0 : elapsed * 0.65 * cur.swirlDir;
  ctx.rotate(rot);
  ctx.strokeStyle = 'rgba(169, 180, 208, 0.14)';
  ctx.lineWidth = 1.1;
  ctx.setLineDash([6, 8]);
  ctx.beginPath();
  ctx.arc(0, 0, cur.radius * 0.68, 0, Math.PI * 1.45);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, cur.radius * 0.36, Math.PI * 0.5, Math.PI * 1.9);
  ctx.stroke();
  ctx.restore();
}

function drawAnimatedSeaWaves(
  ctx: CanvasRenderingContext2D,
  width: number,
  seaHorizonY: number,
  shoreScreenY: number,
  elapsed: number,
  windAngle: number,
  windStrength: number,
  reducedMotion: boolean,
  lowPerfMode: boolean
): void {
  const seaDepth = Math.max(40, shoreScreenY - seaHorizonY);
  const driftDir = Math.sin(windAngle) >= 0 ? 1 : -1;
  const tideSpeed = reducedMotion ? 0 : (11 + windStrength * 7) * driftDir;

  // 1. Soft perspective swell ribbons (closer near horizon, wider toward breakwater)
  const bandCount = lowPerfMode ? 4 : 7;
  for (let band = 0; band < bandCount; band++) {
    const t = (band + 1) / (bandCount + 1);
    const persp = Math.pow(t, 1.24);
    const bandY = seaHorizonY + seaDepth * persp;
    const amp = reducedMotion ? 0 : (1.5 + persp * 2.1) * (0.9 + windStrength * 0.25);
    const freq1 = 0.024 - persp * 0.008;
    const freq2 = freq1 * 1.85;
    const phase1 = elapsed * tideSpeed * 0.032 * (0.75 + persp * 0.6) + band * 1.45;
    const phase2 = elapsed * -0.45 + band * 2.1;

    ctx.beginPath();
    const stepX = lowPerfMode ? 32 : 20;
    for (let sx = -8; sx <= width + stepX; sx += stepX) {
      const wave =
        Math.sin(sx * freq1 + phase1) +
        0.42 * Math.cos(sx * freq2 + phase2);
      const wy = bandY + wave * amp;
      if (sx === -8) ctx.moveTo(sx, wy);
      else ctx.lineTo(sx, wy);
    }

    // Subtle crest stroke first (only top wave curve)
    ctx.strokeStyle =
      band % 2 === 0
        ? `rgba(154, 166, 196, ${0.06 + persp * 0.07})`
        : `rgba(26, 49, 99, ${0.38 + persp * 0.16})`;
    ctx.lineWidth = 0.9 + persp * 0.65;
    ctx.stroke();

    // Subtle shadowed swell body beneath the crest
    ctx.lineTo(width + 16, bandY + 14 + persp * 12);
    ctx.lineTo(-8, bandY + 14 + persp * 12);
    ctx.closePath();
    ctx.fillStyle = `rgba(26, 49, 99, ${0.15 + persp * 0.12})`;
    ctx.fill();
  }

  // 2. Staggered drifting wavelet glints across the dark water
  if (lowPerfMode) return;

  const rowCount = 8;
  for (let row = 0; row < rowCount; row++) {
    const rt = (row + 0.6) / (rowCount + 0.6);
    const persp = Math.pow(rt, 1.18);
    const rowY = seaHorizonY + seaDepth * persp;
    const len = 14 + persp * 16;
    const spacing = 74 + persp * 26;
    const rowScroll = reducedMotion
      ? 0
      : elapsed * tideSpeed * (0.55 + persp * 0.55) + row * 37;
    const cols = Math.ceil(width / spacing) + 2;

    for (let c = -1; c < cols; c++) {
      const seed = row * 31 + c * 17;
      const rawX = ((c * spacing + rowScroll) % (width + spacing * 2));
      const wx = rawX < -spacing ? rawX + width + spacing * 2 : rawX - spacing * 0.5;
      const wy =
        rowY +
        Math.sin(seed + (reducedMotion ? 0 : elapsed * 1.1)) * (reducedMotion ? 0 : 1.8);
      const shimmer = reducedMotion
        ? 0.08
        : 0.045 + 0.065 * (0.5 + 0.5 * Math.sin(elapsed * 1.35 + seed * 0.7));

      ctx.strokeStyle = `rgba(169, 180, 208, ${shimmer})`;
      ctx.lineWidth = 0.9 + persp * 0.35;
      ctx.beginPath();
      ctx.moveTo(wx - len * 0.5, wy);
      ctx.quadraticCurveTo(wx, wy - (1.4 + persp * 1.2), wx + len * 0.5, wy);
      ctx.stroke();
    }
  }
}

function drawBeamWaterShimmer(
  ctx: CanvasRenderingContext2D,
  lx: number,
  ly: number,
  beamAngle: number,
  halfAngleRad: number,
  reachPx: number,
  width: number,
  seaHorizonY: number,
  shoreScreenY: number,
  elapsed: number,
  windAngle: number,
  focusActive: boolean
): void {
  const seaDepth = Math.max(40, shoreScreenY - seaHorizonY);
  const driftDir = Math.sin(windAngle) >= 0 ? 1 : -1;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(lx, ly);
  ctx.arc(lx, ly, reachPx * 0.96, beamAngle - halfAngleRad * 0.85, beamAngle + halfAngleRad * 0.85);
  ctx.closePath();
  ctx.clip();

  const glintRows = 6;
  for (let r = 0; r < glintRows; r++) {
    const rt = (r + 0.8) / (glintRows + 0.8);
    const persp = Math.pow(rt, 1.2);
    const gy = seaHorizonY + seaDepth * persp;
    const spacing = 46 + persp * 18;
    const scroll = elapsed * 16 * driftDir * (0.6 + persp * 0.5) + r * 29;
    const count = Math.ceil(width / spacing) + 2;

    for (let c = -1; c < count; c++) {
      const seed = r * 43 + c * 19;
      const gx = ((c * spacing + scroll) % (width + spacing)) - spacing * 0.25;
      const waveY = gy + Math.sin(gx * 0.02 + elapsed * 1.4 + r) * 2.0;
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.2 + seed);
      const alpha = (focusActive ? 0.2 : 0.13) * (0.45 + 0.55 * pulse);

      ctx.strokeStyle = `rgba(255, 233, 168, ${alpha})`;
      ctx.lineWidth = 1.0 + persp * 0.45;
      ctx.beginPath();
      const halfLen = 7 + persp * 7;
      ctx.moveTo(gx - halfLen, waveY);
      ctx.quadraticCurveTo(gx, waveY - 1.3, gx + halfLen, waveY);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawRock(
  ctx: CanvasRenderingContext2D,
  rock: Rock,
  highContrast: boolean
): void {
  if (highContrast) {
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(154, 166, 196, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(rock.x, rock.y, rock.nearMissRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(rock.x, rock.y);

  ctx.strokeStyle = 'rgba(169, 180, 208, 0.14)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  rock.vertices.forEach((v, idx) => {
    const sx = v.x * 1.18;
    const sy = v.y * 1.18;
    if (idx === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  });
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = PALETTE.rock900;
  ctx.beginPath();
  rock.vertices.forEach((v, idx) => {
    if (idx === 0) ctx.moveTo(v.x, v.y);
    else ctx.lineTo(v.x, v.y);
  });
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = highContrast
    ? 'rgba(238, 241, 250, 0.58)'
    : 'rgba(154, 166, 196, 0.24)';
  ctx.lineWidth = highContrast ? 1.5 : 1;
  ctx.stroke();
  ctx.restore();
}

function drawBuoy(
  ctx: CanvasRenderingContext2D,
  buoy: ChannelBuoy,
  timer: number,
  timeSec: number,
  reducedMotion: boolean
): void {
  const isLit = timer > 0;
  const ratio = Math.min(1, Math.max(0, timer / BUOY_DURATION));

  ctx.save();
  ctx.translate(buoy.x, buoy.y);

  if (isLit) {
    // Guidance radius aura when buoy is active
    ctx.fillStyle = `rgba(245, 196, 81, ${0.14 * ratio + 0.05})`;
    ctx.beginPath();
    ctx.arc(0, 0, buoy.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = `rgba(245, 196, 81, ${0.42 * ratio + 0.16})`;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, buoy.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Timer countdown arc around buoy lantern
    ctx.strokeStyle = PALETTE.lamp400;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 10.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    ctx.stroke();
  } else {
    const idlePulse = reducedMotion ? 1 : 0.9 + Math.sin(timeSec * 2.5) * 0.14;
    ctx.strokeStyle = 'rgba(245, 196, 81, 0.34)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.arc(0, 0, 12.5 * idlePulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Buoy diamond marker
  ctx.fillStyle = isLit ? PALETTE.lamp400 : '#243B6E';
  ctx.strokeStyle = isLit ? PALETTE.beam200 : 'rgba(245, 196, 81, 0.72)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, -6.5);
  ctx.lineTo(6, 0);
  ctx.lineTo(0, 6.5);
  ctx.lineTo(-6, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawBuoyOverlay(
  ctx: CanvasRenderingContext2D,
  buoy: ChannelBuoy,
  timer: number,
  ships: Ship[]
): void {
  const isLit = timer > 0;

  if (isLit) {
    // Draw golden relay tether lines to every vessel currently inside this buoy's safe zone
    for (const ship of ships) {
      if (ship.isGhost || ship.state === 'saved' || ship.state === 'crashed') continue;
      if (Math.hypot(ship.x - buoy.x, ship.y - buoy.y) <= buoy.radius + 10) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 233, 168, 0.42)';
        ctx.lineWidth = 1.1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(buoy.x, buoy.y);
        ctx.lineTo(ship.x, ship.y);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  ctx.save();
  ctx.font = '600 9px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = isLit ? 'rgba(255, 233, 168, 0.88)' : 'rgba(169, 180, 208, 0.64)';
  ctx.fillText(isLit ? `BUOY ${Math.ceil(timer)}s` : 'BUOY', buoy.x, buoy.y + 9);
  ctx.restore();
}

function traceHullPath(ctx: CanvasRenderingContext2D, kind: Ship['kind']): void {
  ctx.beginPath();
  if (kind === 'clipper') {
    // Small nimble skiff / cutter (tough to catch, big point reward)
    ctx.moveTo(7.5, 0);
    ctx.lineTo(2, -2.7);
    ctx.lineTo(-6.2, -1.9);
    ctx.lineTo(-6.2, 1.9);
    ctx.lineTo(2, 2.7);
  } else if (kind === 'trawler') {
    // Big heavy cargo/freighter ship (easy to guide, modest points)
    ctx.moveTo(14.5, 0);
    ctx.lineTo(7, -6.6);
    ctx.lineTo(-13.5, -6.0);
    ctx.lineTo(-13.5, 6.0);
    ctx.lineTo(7, 6.6);
  } else {
    // Medium coastal sloop
    ctx.moveTo(10, 0);
    ctx.lineTo(3, -4.3);
    ctx.lineTo(-8.5, -3.4);
    ctx.lineTo(-8.5, 3.4);
    ctx.lineTo(3, 4.3);
  }
  ctx.closePath();
}

function drawShip(
  ctx: CanvasRenderingContext2D,
  ship: Ship,
  timeSec: number,
  reducedMotion: boolean,
  highContrast: boolean
): void {
  if (ship.state === 'saved') return;
  if (ship.state === 'crashed' && ship.flashTimer <= 0) return;

  // Water wake trail
  if (!ship.isGhost && ship.state !== 'crashed' && ship.wakeHistory.length > 1) {
    ctx.save();
    ctx.strokeStyle =
      ship.litAmount > 0.35
        ? 'rgba(255, 241, 201, 0.2)'
        : 'rgba(154, 166, 196, 0.12)';
    ctx.lineWidth = ship.kind === 'clipper' ? 1.5 : 1.1;
    ctx.beginPath();
    ship.wakeHistory.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.lineTo(ship.x, ship.y);
    ctx.stroke();
    ctx.restore();
  }

  // Guided harbor course vector when lit so player visibly sees steering lock
  if (!ship.isGhost && ship.state === 'lit' && ship.litAmount > 0.3) {
    ctx.save();
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = `rgba(245, 196, 81, ${0.32 * ship.litAmount})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(ship.x, ship.y);
    ctx.quadraticCurveTo(
      (ship.x + HARBOR_MOUTH_X) * 0.5,
      Math.max(ship.y, HARBOR_MOUTH_Y - 36),
      HARBOR_MOUTH_X,
      HARBOR_MOUTH_Y
    );
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(ship.x, ship.y);

  if (ship.state === 'crashed') {
    const sinkProgress = Math.min(1, Math.max(0, 1 - ship.flashTimer / 2.4));
    const fade = Math.max(0, 1 - sinkProgress);
    const scaleDown = Math.max(0.32, 1 - sinkProgress * 0.65);

    // Expanding foam & water ring as vessel settles under
    ctx.strokeStyle = `rgba(255, 107, 91, ${fade * 0.62})`;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(0, 0, 7 + sinkProgress * 14, 0, Math.PI * 2);
    ctx.stroke();

    // Tilting & submerging hull silhouette
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(0, sinkProgress * 5);
    ctx.rotate(ship.angle + ship.sinkTilt * sinkProgress * 1.4);
    ctx.scale(scaleDown, scaleDown);
    traceHullPath(ctx, ship.kind);
    ctx.fillStyle = sinkProgress < 0.25 ? PALETTE.danger400 : '#2A1D2B';
    ctx.fill();
    ctx.strokeStyle = `rgba(255, 107, 91, ${fade})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
    return;
  }

  const lit = ship.litAmount;
  const age = Math.max(0, timeSec - ship.spawnTime);

  // Subtle arrival ping when a ship first enters the outer channel so none go undetected
  if (!ship.isGhost && age < 1.6) {
    const p = age / 1.6;
    ctx.strokeStyle = `rgba(245, 196, 81, ${(1 - p) * 0.45})`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(0, 0, 10 + p * 16, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Danger drift pulse when an unlit ship wanders far off-channel
  if (!ship.isGhost && ship.state === 'dark' && Math.abs(ship.laneOffset) > 40) {
    const warnAlpha = reducedMotion ? 0.55 : 0.35 + 0.35 * Math.abs(Math.sin(timeSec * 7));
    ctx.strokeStyle = `rgba(255, 107, 91, ${warnAlpha})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, 14.5, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Priority SOS flare signal ring (visible even in the dark)
  if (!ship.isGhost && ship.hasFlare) {
    const flarePulse = reducedMotion ? 1 : 0.88 + Math.sin(timeSec * 5.2) * 0.16;
    ctx.strokeStyle = 'rgba(245, 196, 81, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, 17 * flarePulse, 0, Math.PI * 2);
    ctx.stroke();

    // Small golden flare spark above mast
    ctx.fillStyle = PALETTE.beam200;
    ctx.beginPath();
    ctx.arc(0, -10, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Non-color accessibility halo when lit OR revealed by Signal Horn
  if (!ship.isGhost && (lit > 0.15 || ship.hornRevealTimer > 0)) {
    const pulse = reducedMotion ? 1 : 1 + Math.sin(timeSec * 6) * 0.08;
    const alpha =
      lit > 0.15
        ? 0.44 * lit
        : Math.min(0.45, ship.hornRevealTimer * 0.25);
    ctx.strokeStyle = `rgba(245, 196, 81, ${alpha})`;
    ctx.lineWidth = lit > 0.15 ? 1.4 : 1.1;
    ctx.beginPath();
    ctx.arc(0, 0, 14 * pulse, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.save();
  ctx.rotate(ship.angle);
  traceHullPath(ctx, ship.kind);

  if (ship.isGhost) {
    ctx.fillStyle = 'rgba(12, 22, 48, 0.7)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(154, 166, 196, 0.14)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  } else {
    ctx.fillStyle =
      lit > 0.35
        ? PALETTE.ship100
        : highContrast
        ? '#263864'
        : '#172852';
    ctx.fill();

    ctx.strokeStyle =
      lit > 0.35
        ? PALETTE.lamp400
        : ship.hornRevealTimer > 0
        ? 'rgba(245, 196, 81, 0.55)'
        : 'rgba(169, 180, 208, 0.36)';
    ctx.lineWidth = lit > 0.35 ? 1.3 : 1;
    ctx.stroke();

    // Trawler cabin accent
    if (ship.kind === 'trawler') {
      ctx.fillStyle = lit > 0.35 ? PALETTE.lamp400 : '#24355E';
      ctx.fillRect(-3.5, -2.2, 4, 4.4);
    }

    // Small stern lamp pinprick
    ctx.fillStyle =
      lit > 0.35 ? PALETTE.beam200 : 'rgba(245, 196, 81, 0.7)';
    ctx.beginPath();
    ctx.arc(-6.5, 0, lit > 0.35 ? 2.2 : 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  if (!ship.isGhost && ship.name) {
    ctx.font = '500 10.5px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle =
      lit > 0.35 || ship.hornRevealTimer > 0 || ship.hasFlare
        ? PALETTE.ship100
        : 'rgba(238, 241, 250, 0.65)';
    ctx.fillText(ship.hasFlare ? `${ship.name} · flare` : ship.name, 0, -12);
  } else if (!ship.isGhost && ship.hasFlare) {
    ctx.font = '600 9.5px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = PALETTE.lamp400;
    ctx.fillText('flare', 0, -12);
  } else if (!ship.isGhost && ship.inFog && ship.state === 'dark' && (lit > 0.1 || ship.hornRevealTimer > 0)) {
    ctx.font = '500 9.5px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = 'rgba(169, 180, 208, 0.8)';
    ctx.fillText('fog', 0, -10);
  }

  ctx.restore();
}

function drawLighthouse(
  ctx: CanvasRenderingContext2D,
  beamAngle: number,
  steadyActive: boolean,
  isFocusing: boolean,
  focusEnergy: number
): void {
  ctx.save();
  ctx.translate(LIGHTHOUSE_X, LIGHTHOUSE_Y);

  // Northern rocky headland promontory
  ctx.fillStyle = PALETTE.rock900;
  ctx.beginPath();
  ctx.ellipse(0, 6, 26, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  // Tapered tower body
  ctx.fillStyle = '#1D294A';
  ctx.beginPath();
  ctx.moveTo(-8, 10);
  ctx.lineTo(-5, -10);
  ctx.lineTo(5, -10);
  ctx.lineTo(8, 10);
  ctx.closePath();
  ctx.fill();

  // Focus capacitor ring around lantern
  if (focusEnergy < 0.99 || isFocusing) {
    ctx.strokeStyle = isFocusing
      ? PALETTE.beam200
      : 'rgba(245, 196, 81, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(
      0,
      -12,
      9,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, focusEnergy)
    );
    ctx.stroke();
  }

  // Lantern housing
  ctx.fillStyle = isFocusing || steadyActive ? PALETTE.beam200 : PALETTE.lamp400;
  ctx.beginPath();
  ctx.arc(0, -12, isFocusing ? 5.6 : steadyActive ? 5.2 : 4.3, 0, Math.PI * 2);
  ctx.fill();

  // Rotating Fresnel lens hood
  ctx.save();
  ctx.translate(0, -12);
  ctx.rotate(beamAngle);
  ctx.fillStyle = PALETTE.rock900;
  ctx.fillRect(-3, -4.5, 3, 9);
  ctx.restore();

  ctx.restore();
}

export function renderNightShiftFrame(
  ctx: CanvasRenderingContext2D,
  state: SimState,
  storm: StormData,
  opts: RenderOptions
): void {
  const { width, height, dpr, reducedMotion, highContrast, lowPerfMode } = opts;
  const pixelW = Math.max(1, Math.floor(width * dpr));
  const pixelH = Math.max(1, Math.floor(height * dpr));

  const { scale, offsetX, offsetY } = computeViewportTransform(width, height);
  const seaHorizonY = offsetY + SEA_TOP_Y * scale;
  const shoreScreenY = offsetY + SHORE_TOP_Y * scale;

  const shakeAmp =
    !reducedMotion && state.screenShake > 0 ? state.screenShake * 3.2 : 0;
  const shakeX = shakeAmp ? Math.sin(state.elapsed * 55) * shakeAmp : 0;
  const shakeY = shakeAmp ? Math.cos(state.elapsed * 47) * shakeAmp : 0;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.translate(shakeX, shakeY);

  // 1. Sky (pales subtly near end of shift)
  const ratio = state.elapsed / Math.max(1, state.duration);
  const finaleBlend =
    ratio > 0.78 ? Math.min(1, (ratio - 0.78) / 0.22) * 0.22 : 0;
  const skyGrad = ctx.createLinearGradient(0, 0, 0, seaHorizonY + 12);
  skyGrad.addColorStop(0, storm.skyTint || PALETTE.night950);
  skyGrad.addColorStop(1, finaleBlend > 0.02 ? '#16274E' : PALETTE.night900);
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-8, -8, width + 16, seaHorizonY + 20);

  // 2. Stars
  for (const star of STAR_POSITIONS) {
    const twinkle = reducedMotion
      ? 0.55
      : 0.35 + 0.35 * Math.sin(state.elapsed * 1.4 + star.phase);
    ctx.fillStyle = `rgba(238, 241, 250, ${twinkle * (1 - finaleBlend * 1.6)})`;
    ctx.beginPath();
    ctx.arc(
      star.x * width,
      star.y * Math.max(110, seaHorizonY + 30),
      star.r,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }

  // 3. Sea across full viewport width
  const seaGrad = ctx.createLinearGradient(0, seaHorizonY, 0, shoreScreenY);
  seaGrad.addColorStop(0, PALETTE.sea800);
  seaGrad.addColorStop(1, '#0D1B3B');
  ctx.fillStyle = seaGrad;
  ctx.fillRect(-8, seaHorizonY, width + 16, height - seaHorizonY + 16);

  ctx.strokeStyle = 'rgba(154, 166, 196, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, seaHorizonY);
  ctx.lineTo(width, seaHorizonY);
  ctx.stroke();

  drawAnimatedSeaWaves(
    ctx,
    width,
    seaHorizonY,
    shoreScreenY,
    state.elapsed,
    storm.windAngle,
    storm.windStrength,
    reducedMotion,
    lowPerfMode
  );

  // Harbor shoreline along bottom edge
  drawHarborShoreline(
    ctx,
    width,
    height,
    shoreScreenY,
    opts.harborWindows,
    opts.sessionSavedLit + state.savedCount
  );

  // Logical bay playfield
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  // Tide currents
  for (const cur of storm.currents) {
    drawTideCurrent(ctx, cur, state.elapsed, reducedMotion);
  }

  // Persistent sunken wreck markers from earlier crashes this watch
  for (const wreck of state.crashes) {
    ctx.save();
    ctx.translate(wreck.x, wreck.y);
    ctx.strokeStyle = 'rgba(255, 107, 91, 0.4)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-4, -4);
    ctx.lineTo(4, 4);
    ctx.moveTo(4, -4);
    ctx.lineTo(-4, 4);
    ctx.stroke();
    ctx.restore();
  }

  // Central Harbor Breakwater seawalls & narrow safe channel gate
  ctx.fillStyle = PALETTE.rock900;
  ctx.fillRect(0, HARBOR_MOUTH_Y + 6, HARBOR_MOUTH_X - HARBOR_MOUTH_HALF_WIDTH, 16);
  ctx.fillRect(
    HARBOR_MOUTH_X + HARBOR_MOUTH_HALF_WIDTH,
    HARBOR_MOUTH_Y + 6,
    FIELD_WIDTH - (HARBOR_MOUTH_X + HARBOR_MOUTH_HALF_WIDTH),
    16
  );

  // Faint dotted safe entry funnel leading between the stone piers
  ctx.save();
  ctx.setLineDash([3, 5]);
  ctx.strokeStyle = 'rgba(245, 196, 81, 0.24)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(HARBOR_MOUTH_X - 18, HARBOR_MOUTH_Y - 34);
  ctx.lineTo(HARBOR_MOUTH_X - 12, HARBOR_MOUTH_Y + 12);
  ctx.moveTo(HARBOR_MOUTH_X + 18, HARBOR_MOUTH_Y - 34);
  ctx.lineTo(HARBOR_MOUTH_X + 12, HARBOR_MOUTH_Y + 12);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = 'rgba(245, 196, 81, 0.24)';
  ctx.beginPath();
  ctx.arc(HARBOR_MOUTH_X, HARBOR_MOUTH_Y, HARBOR_MOUTH_HALF_WIDTH, 0, Math.PI * 2);
  ctx.fill();
  for (const dx of [-HARBOR_MOUTH_HALF_WIDTH, HARBOR_MOUTH_HALF_WIDTH]) {
    ctx.fillStyle = PALETTE.lamp400;
    ctx.beginPath();
    ctx.arc(HARBOR_MOUTH_X + dx, HARBOR_MOUTH_Y + 4, 3.1, 0, Math.PI * 2);
    ctx.fill();
  }

  if (storm.dailyBeaconName) {
    ctx.font = '500 9.5px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(154, 166, 196, 0.56)';
    ctx.fillText(storm.dailyBeaconName, HARBOR_MOUTH_X, HARBOR_MOUTH_Y + 25);
  }

  // 4. Rocks
  for (const rock of storm.rocks) {
    drawRock(ctx, rock, highContrast);
  }

  // 4b. Relay Channel Buoys
  const buoys = storm.buoys ?? [];
  for (let b = 0; b < buoys.length; b++) {
    drawBuoy(
      ctx,
      buoys[b],
      state.buoyTimers?.[b] ?? 0,
      state.elapsed,
      reducedMotion
    );
  }

  // 5. Ships
  for (const ship of state.ships) {
    drawShip(ctx, ship, state.elapsed, reducedMotion, highContrast);
  }

  // 6. Moving Fog banks (reduced opacity dynamically when burned by Focus beam)
  for (let i = 0; i < storm.fogBanks.length; i++) {
    const fog = storm.fogBanks[i];
    const fState = state.fogStates[i];
    const fx = fState ? fState.x : fog.x;
    const fy = fState ? fState.y : fog.y;
    const clearing = fState ? fState.burnClearing : 0;
    const effAlpha = fog.alpha * (1 - clearing * 0.72);

    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(fog.rotation);
    const layers = lowPerfMode ? 1 : 2;
    for (let l = 0; l < layers; l++) {
      const mult = l === 0 ? 1 : 0.65;
      const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, fog.rx * mult);
      grad.addColorStop(0, `rgba(169, 180, 208, ${effAlpha})`);
      grad.addColorStop(1, 'rgba(169, 180, 208, 0)');
      ctx.fillStyle = grad;
      ctx.scale(1, fog.ry / fog.rx);
      ctx.beginPath();
      ctx.arc(0, 0, fog.rx * mult, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.restore();

  // 7. Darkness overlay with destination-out beam cutout
  const darkCtx = getDarknessBuffer(pixelW, pixelH);
  const halfAngleRad = getActiveBeamHalfAngleRad(state, storm);
  const lx = offsetX + LIGHTHOUSE_X * scale;
  const ly = offsetY + (LIGHTHOUSE_Y - 12) * scale;
  const reachPx = getActiveBeamReach(state) * scale;
  const steadyActive = state.steadyBonusTimer > 0;
  const focusActive = state.isFocusing && state.focusEnergy > 0.01;
  const breath = reducedMotion ? 1 : 1 + Math.sin(state.elapsed * 2.1) * 0.03;

  if (darkCtx) {
    darkCtx.save();
    darkCtx.setTransform(1, 0, 0, 1, 0, 0);
    darkCtx.clearRect(0, 0, pixelW, pixelH);
    darkCtx.scale(dpr, dpr);

    const veilGrad = darkCtx.createLinearGradient(0, seaHorizonY - 10, 0, shoreScreenY + 12);
    if (highContrast) {
      veilGrad.addColorStop(0, 'rgba(7, 13, 31, 0.56)');
      veilGrad.addColorStop(0.5, 'rgba(7, 13, 31, 0.68)');
      veilGrad.addColorStop(1, 'rgba(7, 13, 31, 0.58)');
    } else {
      veilGrad.addColorStop(0, 'rgba(7, 13, 31, 0.72)');
      veilGrad.addColorStop(0.5, 'rgba(7, 13, 31, 0.85)');
      veilGrad.addColorStop(1, 'rgba(7, 13, 31, 0.74)');
    }
    darkCtx.fillStyle = veilGrad;
    darkCtx.fillRect(0, seaHorizonY - 12, width, shoreScreenY - seaHorizonY + 26);

    darkCtx.globalCompositeOperation = 'destination-out';

    darkCtx.save();
    darkCtx.translate(lx, ly);
    darkCtx.rotate(state.beamAngle);

    const feather = halfAngleRad * 0.42;
    const outerHalf = halfAngleRad + feather;
    const rEnd = reachPx * breath;

    const beamCutGrad = darkCtx.createRadialGradient(0, 0, 6, 0, 0, rEnd);
    beamCutGrad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    beamCutGrad.addColorStop(0.75, 'rgba(0, 0, 0, 0.96)');
    beamCutGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    darkCtx.fillStyle = beamCutGrad;
    darkCtx.beginPath();
    darkCtx.moveTo(0, 0);
    darkCtx.arc(0, 0, rEnd, -halfAngleRad, halfAngleRad);
    darkCtx.closePath();
    darkCtx.fill();

    const edgeSteps = 3;
    for (let s = 1; s <= edgeSteps; s++) {
      const a0 = halfAngleRad + ((outerHalf - halfAngleRad) * (s - 1)) / edgeSteps;
      const a1 = halfAngleRad + ((outerHalf - halfAngleRad) * s) / edgeSteps;
      const alpha = 0.55 * (1 - s / (edgeSteps + 0.5));
      darkCtx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
      darkCtx.beginPath();
      darkCtx.moveTo(0, 0);
      darkCtx.arc(0, 0, rEnd * 0.95, a0, a1);
      darkCtx.closePath();
      darkCtx.fill();

      darkCtx.beginPath();
      darkCtx.moveTo(0, 0);
      darkCtx.arc(0, 0, rEnd * 0.95, -a1, -a0);
      darkCtx.closePath();
      darkCtx.fill();
    }
    darkCtx.restore();

    // Channel Buoy lantern holes & subtle unlit marker peepholes
    for (let b = 0; b < buoys.length; b++) {
      const buoy = buoys[b];
      const timer = state.buoyTimers?.[b] ?? 0;
      const bx = offsetX + buoy.x * scale;
      const by = offsetY + buoy.y * scale;
      const r = (timer > 0 ? buoy.radius : 12) * scale;
      const alpha = timer > 0 ? 0.88 : 0.34;
      const g = darkCtx.createRadialGradient(bx, by, 2, bx, by, r);
      g.addColorStop(0, `rgba(0, 0, 0, ${alpha})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      darkCtx.fillStyle = g;
      darkCtx.beginPath();
      darkCtx.arc(bx, by, r, 0, Math.PI * 2);
      darkCtx.fill();
    }

    // Soft visibility holes around lit/horn/flare ships + tiny running-light glint on dark arrivals
    for (const ship of state.ships) {
      if (ship.isGhost || ship.state === 'saved' || ship.state === 'crashed') continue;
      const sx = offsetX + ship.x * scale;
      const sy = offsetY + ship.y * scale;
      const age = Math.max(0, state.elapsed - ship.spawnTime);
      const arrivalBoost = age < 1.6 ? 0.38 : 0.16;
      const warnBoost = ship.state === 'dark' && Math.abs(ship.laneOffset) > 40 ? 0.32 : 0;
      const revealBoost = Math.max(
        ship.hornRevealTimer > 0 ? 0.85 : 0,
        ship.hasFlare ? 0.54 : 0,
        arrivalBoost,
        warnBoost
      );
      const vis = Math.max(ship.litAmount, revealBoost);
      const r = (8 + vis * 22) * scale;
      const g = darkCtx.createRadialGradient(sx, sy, 2, sx, sy, r);
      g.addColorStop(0, `rgba(0, 0, 0, ${0.32 + vis * 0.62})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      darkCtx.fillStyle = g;
      darkCtx.beginPath();
      darkCtx.arc(sx, sy, r, 0, Math.PI * 2);
      darkCtx.fill();
    }

    darkCtx.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(darknessCanvas!, 0, 0);
    ctx.restore();
  }

  // 8. Warm beam core glow
  ctx.save();
  ctx.translate(lx, ly);
  ctx.rotate(state.beamAngle);
  const beamGlow = ctx.createRadialGradient(0, 0, 4, 0, 0, reachPx * breath);
  beamGlow.addColorStop(
    0,
    focusActive
      ? 'rgba(255, 233, 168, 0.56)'
      : steadyActive
      ? 'rgba(255, 233, 168, 0.34)'
      : 'rgba(255, 233, 168, 0.22)'
  );
  beamGlow.addColorStop(
    0.55,
    focusActive
      ? 'rgba(245, 196, 81, 0.28)'
      : steadyActive
      ? 'rgba(245, 196, 81, 0.16)'
      : 'rgba(245, 196, 81, 0.08)'
  );
  beamGlow.addColorStop(1, 'rgba(245, 196, 81, 0)');
  ctx.fillStyle = beamGlow;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, reachPx * breath, -halfAngleRad * 0.72, halfAngleRad * 0.72);
  ctx.closePath();
  ctx.fill();

  if (focusActive) {
    ctx.fillStyle = 'rgba(255, 241, 201, 0.2)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, reachPx * breath, -halfAngleRad * 0.28, halfAngleRad * 0.28);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  if (!reducedMotion && !lowPerfMode) {
    drawBeamWaterShimmer(
      ctx,
      lx,
      ly,
      state.beamAngle,
      halfAngleRad,
      reachPx * breath,
      width,
      seaHorizonY,
      shoreScreenY,
      state.elapsed,
      storm.windAngle,
      focusActive
    );
  }

  // Re-enter logical space for buoy labels/tethers, lighthouse tower, wind streaks, particles, and drag ring
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  for (let b = 0; b < buoys.length; b++) {
    drawBuoyOverlay(ctx, buoys[b], state.buoyTimers?.[b] ?? 0, state.ships);
  }

  if (!reducedMotion && !lowPerfMode && ratio >= 0.25 && ratio <= 0.85) {
    const streakAlpha = 0.13 * storm.windStrength;
    ctx.strokeStyle = `rgba(154, 166, 196, ${streakAlpha})`;
    ctx.lineWidth = 1;
    const activeWindAngle = storm.gustyWind
      ? storm.windAngle * Math.cos(state.elapsed * 0.24)
      : storm.windAngle;
    const dx = Math.sin(activeWindAngle) * 18;
    const dy = 18;
    for (let i = 0; i < 18; i++) {
      const rx = (i * 67 + state.elapsed * 140) % FIELD_WIDTH;
      const ry = SEA_TOP_Y + ((i * 53 + state.elapsed * 210) % (SHORE_TOP_Y - SEA_TOP_Y));
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx + dx, ry + dy);
      ctx.stroke();
    }
  }

  for (const p of state.particles) {
    const progress = p.age / p.maxAge;
    const alpha = Math.max(0, 1 - progress);
    if (p.kind === 'ember') {
      ctx.fillStyle = `rgba(245, 196, 81, ${alpha * 0.9})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.6 * (1 - progress * 0.4), 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'spark') {
      ctx.fillStyle = `rgba(255, 233, 168, ${alpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'ripple') {
      ctx.strokeStyle = `rgba(255, 107, 91, ${alpha * 0.55})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6 + progress * 22, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === 'horn-ring') {
      ctx.strokeStyle = `rgba(245, 196, 81, ${alpha * 0.55})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 14 + progress * 390, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === 'close-label' && p.text) {
      ctx.font = '500 12px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(255, 233, 168, ${alpha})`;
      ctx.fillText(p.text, p.x, p.y);
    } else if (p.kind === 'wreck-label' && p.text) {
      ctx.font = '600 11.5px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(255, 107, 91, ${alpha})`;
      ctx.fillText(p.text, p.x, p.y);
    }
  }

  if (!state.hasDragged && state.elapsed > 0.4 && state.elapsed < 18) {
    const targetShip = state.ships.find((s) => !s.isGhost && s.state === 'dark');
    const ringX = targetShip ? targetShip.x : 160;
    const ringY = targetShip ? targetShip.y : 275;
    const pulse = reducedMotion ? 1 : 0.9 + Math.sin(state.elapsed * 3.8) * 0.14;

    ctx.strokeStyle = 'rgba(245, 196, 81, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(ringX, ringY, 20 * pulse, 0, Math.PI * 2);
    ctx.stroke();

    ctx.font = '500 13px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = PALETTE.ink100;
    ctx.fillText('Drag to guide the light', ringX, ringY + 38);
  }

  if (opts.pointerPreview) {
    ctx.strokeStyle = 'rgba(245, 196, 81, 0.32)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(opts.pointerPreview.x, opts.pointerPreview.y, 16, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawLighthouse(
    ctx,
    state.beamAngle,
    steadyActive,
    focusActive,
    state.focusEnergy
  );

  if (state.whipStress > 0.45) {
    const warnAlpha = Math.min(0.95, (state.whipStress - 0.45) * 1.8);
    ctx.save();
    ctx.font = '600 10.5px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = `rgba(255, 107, 91, ${warnAlpha})`;
    ctx.fillText('Steady the beam — sweeping too fast', LIGHTHOUSE_X, LIGHTHOUSE_Y + 28);
    ctx.restore();
  }

  ctx.restore();
  ctx.restore();
}
