import { useEffect, useRef, useState } from 'react';
import { Check, Lock, Volume2, VolumeX } from 'lucide-react';
import {
  BEAM_DEFAULT_ANGLE,
  FIELD_WIDTH,
  getWatchMeta,
  PALETTE,
} from '../../shared/config.ts';
import { createSimState } from '../../shared/sim.ts';
import type { InitPayload } from '../../shared/types.ts';
import { audioEngine } from '../audio.ts';
import { renderNightShiftFrame } from '../renderer.ts';

interface SplashScreenProps {
  data: InitPayload;
  onStartDailyScored: () => void;
  onStartDailyPractice: () => void;
  onStartWatch: (level: number) => void;
  onViewResult: () => void;
  onToggleMute: () => void;
  syncError: string | null;
}

export function formatCountdown(targetMs: number, nowMs: number): string {
  const diff = Math.max(0, targetMs - nowMs);
  const totalMinutes = Math.floor(diff / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

function formatUtcDateLabel(dateUtc: string): string {
  const dt = new Date(`${dateUtc}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateUtc;
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function SplashScreen({
  data,
  onStartDailyScored,
  onStartDailyPractice,
  onStartWatch,
  onViewResult,
  onToggleMute,
  syncError,
}: SplashScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const previewState = createSimState(
      data.storm,
      data.commenterNames,
      data.userHandle,
      BEAM_DEFAULT_ANGLE
    );
    previewState.elapsed = 12;

    let rafId = 0;
    const startTs = performance.now();

    const draw = (now: number) => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(320, rect.width || window.innerWidth);
      const height = Math.max(320, rect.height || window.innerHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (
        canvas.width !== Math.floor(width * dpr) ||
        canvas.height !== Math.floor(height * dpr)
      ) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      const t = (now - startTs) / 1000;
      previewState.elapsed = t;
      previewState.beamAngle = data.prefs.reducedMotion
        ? BEAM_DEFAULT_ANGLE
        : BEAM_DEFAULT_ANGLE + Math.sin(t * 0.42) * 0.36;

      renderNightShiftFrame(ctx, previewState, data.storm, {
        width,
        height,
        dpr,
        reducedMotion: data.prefs.reducedMotion,
        highContrast: data.prefs.highContrast,
        lowPerfMode: false,
        harborWindows: data.harborWindows,
        sessionSavedLit: 0,
      });

      if (!data.prefs.reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    rafId = window.requestAnimationFrame(draw);

    const onResize = () => {
      if (data.prefs.reducedMotion) {
        draw(performance.now());
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [data]);

  const countdown = formatCountdown(data.nextUtcRolloverMs, nowMs);
  const dateLabel = formatUtcDateLabel(data.dateUtc);

  const clearedSet = new Set(data.clearedWatches);
  const maxShown = clearedSet.has(5) ? Math.max(6, data.unlockedWatch) : 5;
  const visibleLevels = Array.from({ length: maxShown }, (_, i) => i + 1);

  return (
    <main
      className="relative w-full h-dvh overflow-hidden flex flex-col items-center justify-center px-4 py-3"
      style={{ backgroundColor: PALETTE.night950 }}
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
        aria-hidden="true"
      />

      <div
        className="relative z-10 w-full max-h-full overflow-y-auto flex flex-col items-center text-center px-5 py-5 rounded-sm border border-[#9AA6C4]/15"
        style={{
          backgroundColor: 'rgba(7, 13, 31, 0.84)',
          backdropFilter: 'blur(6px)',
          maxWidth: `${FIELD_WIDTH + 32}px`,
        }}
      >
        <button
          type="button"
          onClick={() => {
            audioEngine.unlock();
            if (data.prefs.muted) {
              audioEngine.setMuted(false);
              audioEngine.playUiClick(true);
            }
            onToggleMute();
          }}
          aria-label={data.prefs.muted ? 'Unmute sound' : 'Mute sound'}
          className="absolute top-3 right-3 min-w-[34px] min-h-[34px] flex items-center justify-center text-[#9AA6C4] hover:text-[#EEF1FA] transition-colors cursor-pointer rounded-sm"
        >
          {data.prefs.muted ? (
            <VolumeX className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Volume2 className="w-4 h-4 text-[#F5C451]" aria-hidden="true" />
          )}
        </button>

        <p className="text-xs font-medium tracking-wide text-[#9AA6C4]">
          Night Shift
        </p>

        <p className="mt-1 text-sm text-[#9AA6C4] tabular-nums">
          Night {data.nightNumber} <span aria-hidden="true">·</span> {dateLabel}
        </p>

        <h1
          className="mt-2 text-3xl sm:text-4xl font-semibold text-[#EEF1FA] leading-tight text-balance"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          {data.storm.name}
        </h1>

        <p className="mt-1 text-sm text-[#9AA6C4]">{data.storm.nameCredit}</p>

        <div className="mt-3 w-full px-3.5 py-2.5 border border-[#9AA6C4]/20 bg-[#0B1530]/80 rounded-sm text-left">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-[#F5C451] truncate">
              Update: {data.storm.dailyFeatureName}
            </span>
            <span className="text-xs text-[#EEF1FA]/85 tabular-nums whitespace-nowrap shrink-0">
              {data.storm.difficultyLabel}{' '}
              {data.storm.difficultyTrend === 'up'
                ? '↑'
                : data.storm.difficultyTrend === 'down'
                ? '↓'
                : '·'}
            </span>
          </div>
          <p className="mt-1 text-xs text-[#9AA6C4] leading-snug">
            {data.storm.dailyFeatureSummary}
          </p>
          <p className="mt-1 text-[11px] text-[#9AA6C4]/80">
            Channel: {data.storm.dailyBeaconName} · Light buoys & flares · Rank S goal:{' '}
            {Math.ceil(data.storm.spawns.length * 0.92)}/{data.storm.spawns.length} home
          </p>
        </div>

        <p className="mt-2.5 text-sm text-[#EEF1FA]/90 tabular-nums">
          {data.harborTotalSaved > 0
            ? `${data.harborTotalSaved.toLocaleString()} ships saved by the harbor`
            : 'The harbor waits for tonight’s first lamp'}
        </p>

        {data.yesterdayRecap && (
          <p className="mt-1 text-xs text-[#9AA6C4]">{data.yesterdayRecap}</p>
        )}

        {syncError && (
          <p className="mt-2 text-sm text-[#FF6B5B]" role="status">
            {syncError}
          </p>
        )}

        {!data.playedToday ? (
          <button
            type="button"
            onClick={() => {
              audioEngine.playUiClick(true);
              onStartDailyScored();
            }}
            className="mt-4 w-full min-h-[44px] px-7 py-2.5 text-base font-semibold text-[#070D1F] bg-[#F5C451] hover:bg-[#FFE9A8] active:scale-[0.99] transition-colors rounded-sm cursor-pointer whitespace-nowrap"
          >
            Wind up the lamp
          </button>
        ) : (
          <div className="mt-4 w-full flex flex-col items-center gap-2">
            <p className="text-sm text-[#EEF1FA] tabular-nums">
              Your shift is done. Tomorrow’s storm opens in {countdown}.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 w-full">
              <button
                type="button"
                onClick={() => {
                  audioEngine.playUiClick(true);
                  onViewResult();
                }}
                className="min-h-[42px] px-5 py-2 text-sm font-semibold text-[#070D1F] bg-[#F5C451] hover:bg-[#FFE9A8] transition-colors rounded-sm cursor-pointer whitespace-nowrap"
              >
                Read tonight’s log
              </button>
              <button
                type="button"
                onClick={() => {
                  audioEngine.playRetrySound();
                  onStartDailyPractice();
                }}
                className="min-h-[42px] px-4 py-2 text-sm font-medium text-[#EEF1FA] border border-[#9AA6C4]/35 hover:border-[#F5C451]/70 transition-colors rounded-sm cursor-pointer whitespace-nowrap"
              >
                Practice shift
              </button>
            </div>
          </div>
        )}

        {/* Watch Levels 1-5 (+ Deep Watch 6+) */}
        <div className="mt-4 w-full border-t border-[#9AA6C4]/15 pt-3.5 text-left">
          <div className="flex items-baseline justify-between mb-2">
            <span className="text-xs font-medium text-[#EEF1FA]">
              Watches 1–5
            </span>
            <span className="text-xs text-[#9AA6C4] tabular-nums">
              {data.clearedWatches.length} of 5 cleared
            </span>
          </div>

          <div className="grid grid-cols-1 gap-1.5">
            {visibleLevels.map((lvl) => {
              const meta = getWatchMeta(lvl);
              const unlocked = lvl <= data.unlockedWatch;
              const isCleared = clearedSet.has(lvl);
              const best = data.watchBests[lvl];

              return (
                <button
                  key={lvl}
                  type="button"
                  disabled={!unlocked}
                  onClick={() => {
                    audioEngine.playUiClick(true);
                    onStartWatch(lvl);
                  }}
                  className={`w-full min-h-[42px] px-3 py-1.5 flex items-center justify-between gap-2 text-left rounded-sm border transition-colors ${
                    unlocked
                      ? isCleared
                        ? 'border-[#F5C451]/45 bg-[#0B1530]/80 hover:border-[#F5C451] text-[#EEF1FA] cursor-pointer'
                        : 'border-[#9AA6C4]/25 bg-[#112248]/55 hover:border-[#F5C451]/80 text-[#EEF1FA] cursor-pointer'
                      : 'border-[#9AA6C4]/10 bg-[#070D1F]/40 text-[#9AA6C4]/55 cursor-not-allowed'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm leading-tight truncate">
                      <span className="font-medium tabular-nums">
                        Watch {lvl}
                      </span>{' '}
                      <span className="text-[#9AA6C4]">· {meta.title}</span>
                    </div>
                    <div className="text-xs text-[#9AA6C4]/85 truncate mt-0.5">
                      {meta.subtitle}
                    </div>
                  </div>

                  <span className="text-xs tabular-nums shrink-0 flex items-center gap-1.5">
                    {unlocked ? (
                      isCleared ? (
                        <span className="text-[#F5C451] flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          {best !== undefined ? `best ${best}` : 'cleared'}
                        </span>
                      ) : best !== undefined ? (
                        <span className="text-[#EEF1FA]">best {best}</span>
                      ) : (
                        <span className="text-[#9AA6C4]">{meta.durationSec}s</span>
                      )
                    ) : (
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </main>
  );
}
