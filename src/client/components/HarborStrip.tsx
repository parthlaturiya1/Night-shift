import type { HarborNightRecord } from '../../shared/types.ts';

interface HarborStripProps {
  harborWindows: HarborNightRecord[];
  tonightSaved: number;
  harborTotalSaved: number;
}

const BUILDINGS = [
  { x: 8, w: 22, h: 24, gable: true },
  { x: 34, w: 18, h: 17, gable: false },
  { x: 56, w: 26, h: 28, gable: true },
  { x: 86, w: 20, h: 19, gable: false },
  { x: 110, w: 28, h: 25, gable: true },
  { x: 142, w: 19, h: 18, gable: false },
  { x: 165, w: 24, h: 29, gable: true },
  { x: 193, w: 22, h: 20, gable: false },
  { x: 219, w: 26, h: 26, gable: true },
  { x: 249, w: 20, h: 18, gable: false },
  { x: 273, w: 25, h: 23, gable: true },
  { x: 302, w: 21, h: 19, gable: false },
  { x: 327, w: 25, h: 25, gable: true },
];

export function HarborStrip({
  harborWindows,
  tonightSaved,
  harborTotalSaved,
}: HarborStripProps) {
  let earlierWindows = 0;
  for (const rec of harborWindows) {
    earlierWindows += rec.windowsLit;
  }
  const olderDimCount = Math.min(34, Math.max(6, Math.round(earlierWindows * 0.4)));
  const brightCount = Math.min(34, Math.max(0, tonightSaved));

  const windows: Array<{ x: number; y: number }> = [];
  const baseLine = 46;
  for (const b of BUILDINGS) {
    const top = baseLine - b.h;
    const cols = b.w >= 24 ? 3 : 2;
    const rows = b.h >= 24 ? 2 : 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        windows.push({
          x: b.x + 4 + c * ((b.w - 11) / Math.max(1, cols - 1)),
          y: top + 6 + r * 8,
        });
      }
    }
  }

  return (
    <div className="w-full">
      <svg
        viewBox="0 0 360 52"
        className="w-full h-12 block"
        role="img"
        aria-label={`Harbor skyline with ${tonightSaved} newly lit windows and ${harborTotalSaved} total ships saved`}
      >
        <line
          x1="0"
          y1="46"
          x2="360"
          y2="46"
          stroke="rgba(154,166,196,0.22)"
          strokeWidth="1"
        />
        {BUILDINGS.map((b, idx) => {
          const top = baseLine - b.h;
          return (
            <g key={idx}>
              <rect
                x={b.x}
                y={top}
                width={b.w}
                height={b.h}
                fill="#0D1326"
              />
              {b.gable && (
                <polygon
                  points={`${b.x - 1},${top} ${b.x + b.w / 2},${top - 7} ${b.x + b.w + 1},${top}`}
                  fill="#0D1326"
                />
              )}
            </g>
          );
        })}
        {windows.map((w, idx) => {
          const isBright = idx < brightCount;
          const isDim = !isBright && idx < brightCount + olderDimCount;
          return (
            <rect
              key={idx}
              x={w.x}
              y={w.y}
              width="3.5"
              height="4.5"
              fill={
                isBright
                  ? '#F5C451'
                  : isDim
                  ? 'rgba(245, 196, 81, 0.28)'
                  : 'rgba(154, 166, 196, 0.08)'
              }
            />
          );
        })}
      </svg>
      <p className="mt-1 text-xs text-[#9AA6C4] tabular-nums">
        {harborTotalSaved > 0
          ? `${harborTotalSaved.toLocaleString()} ships saved by the harbor`
          : 'First watch of the harbor'}
      </p>
    </div>
  );
}
