import { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX, Eye, HelpCircle, RotateCcw } from 'lucide-react';
import {
  BEAM_DEFAULT_ANGLE,
  BEAM_MAX_ANGLE,
  BEAM_MIN_ANGLE,
  FIXED_DT,
  HORN_COOLDOWN,
  LIGHTHOUSE_X,
  LIGHTHOUSE_Y,
  PALETTE,
} from '../../shared/config.ts';
import {
  activateFocus,
  clamp,
  createSimState,
  stepSim,
  stopFocus,
  triggerHornPulse,
} from '../../shared/sim.ts';
import type {
  CrashEvent,
  HarborNightRecord,
  StormData,
  UserPrefs,
} from '../../shared/types.ts';
import { audioEngine } from '../audio.ts';
import { renderNightShiftFrame, screenToLogical } from '../renderer.ts';

export interface PlayCompleteSummary {
  savedCount: number;
  crashedCount: number;
  buoysLitCount: number;
  shipOutcomes: Array<'saved' | 'flare' | 'crashed'>;
  score: number;
  maxComboStreak: number;
  failedByWrecks: boolean;
  crashes: CrashEvent[];
  activeElapsedSec: number;
}

interface PlayScreenProps {
  storm: StormData;
  commenterNames: string[];
  userHandle: string;
  harborWindows: HarborNightRecord[];
  practice: boolean;
  prefs: UserPrefs;
  onUpdatePrefs: (next: Partial<UserPrefs>) => void;
  onRetryShift: () => void;
  onComplete: (summary: PlayCompleteSummary) => void;
}

function getPhaseLabel(ratio: number): string {
  if (ratio < 0.25) return 'Calm';
  if (ratio < 0.52) return 'Rising tide';
  if (ratio < 0.8) return 'Gale peak';
  return 'Dawn squall';
}

export function PlayScreen({
  storm,
  commenterNames,
  userHandle,
  harborWindows,
  practice,
  prefs,
  onUpdatePrefs,
  onRetryShift,
  onComplete,
}: PlayScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef(
    createSimState(storm, commenterNames, userHandle, BEAM_DEFAULT_ANGLE)
  );
  const activePointerIdRef = useRef<number | null>(null);
  const pointerLogicalRef = useRef<{ x: number; y: number } | null>(null);
  const keysHeldRef = useRef<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  const [showBriefing, setShowBriefing] = useState(!prefs.seenBriefing);
  const [isPausedByVisibility, setIsPausedByVisibility] = useState(false);

  const pausedRef = useRef(!prefs.seenBriefing);
  pausedRef.current = showBriefing || isPausedByVisibility;

  const finishedTriggeredRef = useRef(false);
  const lowPerfRef = useRef(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const [hudSaved, setHudSaved] = useState(0);
  const [hudSunk, setHudSunk] = useState(0);
  const [hudScore, setHudScore] = useState(0);
  const [hudComboStreak, setHudComboStreak] = useState(0);
  const [hudTimeLeft, setHudTimeLeft] = useState(storm.durationSec);
  const [hudPhase, setHudPhase] = useState('Calm');
  const [hudFocusEnergy, setHudFocusEnergy] = useState(1);
  const [hudIsFocusing, setHudIsFocusing] = useState(false);
  const [hudFocusLocked, setHudFocusLocked] = useState(false);
  const [hudFocusBurstLeft, setHudFocusBurstLeft] = useState(0);
  const [hudHornCd, setHudHornCd] = useState(0);
  const [steadyActive, setSteadyActive] = useState(false);

  const aimAtLogical = useCallback((lx: number, ly: number) => {
    const dx = lx - LIGHTHOUSE_X;
    const dy = ly - LIGHTHOUSE_Y;
    if (Math.hypot(dx, dy) < 6) return;
    const angle = Math.atan2(dy, dx);
    simRef.current.targetBeamAngle = clamp(
      angle,
      BEAM_MIN_ANGLE,
      BEAM_MAX_ANGLE
    );
    simRef.current.hasDragged = true;
  }, []);

  const handleToggleFocus = useCallback(() => {
    if (pausedRef.current || finishedTriggeredRef.current) return;
    audioEngine.unlock();
    const st = simRef.current;
    if (st.isFocusing) {
      stopFocus(st);
      audioEngine.playFocusEnd();
    } else if (activateFocus(st)) {
      audioEngine.playFocusEngage();
    }
    setHudIsFocusing(st.isFocusing);
    setHudFocusLocked(st.focusLocked);
    setHudFocusBurstLeft(st.focusBurstRemaining);
  }, []);

  const handleSoundHorn = useCallback(() => {
    if (pausedRef.current || finishedTriggeredRef.current) return;
    audioEngine.unlock();
    if (triggerHornPulse(simRef.current)) {
      audioEngine.playHornPulse();
      setHudHornCd(Math.ceil(HORN_COOLDOWN));
    }
  }, []);

  const handleCloseBriefing = useCallback(() => {
    audioEngine.unlock();
    audioEngine.playUiClick(true);
    if (!prefsRef.current.muted) {
      audioEngine.startDrone('play');
    }
    setShowBriefing(false);
    if (!prefsRef.current.seenBriefing) {
      onUpdatePrefs({ seenBriefing: true });
    }
  }, [onUpdatePrefs]);

  useEffect(() => {
    audioEngine.setMuted(prefs.muted);
    if (!prefs.muted && !isPausedByVisibility) {
      audioEngine.startDrone(showBriefing ? 'menu' : 'play');
    } else if (prefs.muted) {
      audioEngine.stopDrone();
    }
  }, [prefs.muted, showBriefing, isPausedByVisibility]);

  useEffect(() => {
    const clearInputs = () => {
      keysHeldRef.current = { left: false, right: false };
      activePointerIdRef.current = null;
      pointerLogicalRef.current = null;
    };
    const onVisibilityChange = () => {
      if (document.hidden && !finishedTriggeredRef.current) {
        clearInputs();
        setIsPausedByVisibility(true);
        audioEngine.stopDrone();
      }
    };
    window.addEventListener('blur', clearInputs);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('blur', clearInputs);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showBriefing) {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleCloseBriefing();
        }
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        keysHeldRef.current.left = true;
        simRef.current.hasDragged = true;
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        keysHeldRef.current.right = true;
        simRef.current.hasDragged = true;
      } else if (e.code === 'Space' || e.key === 'Shift') {
        e.preventDefault();
        if (!e.repeat) {
          handleToggleFocus();
        }
      } else if (e.key === 'f' || e.key === 'F') {
        handleSoundHorn();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        keysHeldRef.current.left = false;
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        keysHeldRef.current.right = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleSoundHorn, handleToggleFocus, showBriefing, handleCloseBriefing]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let lastHudSync = 0;
    let slowDurationMs = 0;
    let prevBeamAngle = simRef.current.beamAngle;

    const loop = (now: number) => {
      const frameDeltaMs = now - lastTime;
      lastTime = now;

      if (!pausedRef.current && frameDeltaMs < 200) {
        if (frameDeltaMs > 24) {
          slowDurationMs += frameDeltaMs;
          if (slowDurationMs >= 2000 && !lowPerfRef.current) {
            lowPerfRef.current = true;
          }
        } else {
          slowDurationMs = Math.max(0, slowDurationMs - frameDeltaMs * 0.5);
        }
      }

      if (!pausedRef.current && !finishedTriggeredRef.current) {
        const clampedFrameSec = Math.min(0.1, Math.max(0, frameDeltaMs / 1000));
        accumulator += clampedFrameSec;

        const keys = keysHeldRef.current;

        if (keys.left || keys.right) {
          // Looking south from (220, 74): increasing angle sweeps west (left), decreasing sweeps east (right)
          const dir = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
          simRef.current.targetBeamAngle = clamp(
            simRef.current.targetBeamAngle + dir * 1.7 * clampedFrameSec,
            BEAM_MIN_ANGLE,
            BEAM_MAX_ANGLE
          );
        }

        while (accumulator >= FIXED_DT) {
          const events = stepSim(
            simRef.current,
            storm,
            FIXED_DT,
            commenterNames,
            userHandle
          );
          accumulator -= FIXED_DT;

          for (const ev of events) {
            if (ev.type === 'lit') {
              audioEngine.playShipLit();
            } else if (ev.type === 'saved') {
              audioEngine.playSaveChime(ev.streak ?? 1, Boolean(ev.hasFlare));
            } else if (ev.type === 'crashed') {
              audioEngine.playCrashThud(ev.reason ?? 'wrecked');
            } else if (ev.type === 'steady-bonus') {
              audioEngine.playSteadyBonus();
            } else if (ev.type === 'buoy-lit') {
              audioEngine.playBuoyBell();
            } else if (ev.type === 'near-miss') {
              audioEngine.playCloseCall();
            } else if (ev.type === 'focus-end') {
              audioEngine.playFocusEnd();
            }
          }
        }

        const beamDelta = simRef.current.beamAngle - prevBeamAngle;
        prevBeamAngle = simRef.current.beamAngle;
        audioEngine.playTurnCreak(beamDelta);

        if (simRef.current.finished && !finishedTriggeredRef.current) {
          finishedTriggeredRef.current = true;
          const cleared =
            !simRef.current.failedByWrecks &&
            (storm.mode !== 'watch' || simRef.current.savedCount >= storm.requiredSaves);
          audioEngine.setSceneMode('result');
          audioEngine.playShiftComplete(cleared);
          setHudSaved(simRef.current.savedCount);
          setHudSunk(simRef.current.crashedCount);
          setHudScore(simRef.current.score);
          setHudComboStreak(simRef.current.comboStreak);
          setHudTimeLeft(0);
          onComplete({
            savedCount: simRef.current.savedCount,
            crashedCount: simRef.current.crashedCount,
            buoysLitCount: simRef.current.buoysLitCount,
            shipOutcomes: [...simRef.current.shipOutcomes],
            score: simRef.current.score,
            maxComboStreak: simRef.current.maxComboStreak,
            failedByWrecks: simRef.current.failedByWrecks,
            crashes: [...simRef.current.crashes],
            activeElapsedSec: simRef.current.elapsed,
          });
          return;
        }
      }

      if (now - lastHudSync > 90) {
        lastHudSync = now;
        const st = simRef.current;
        setHudSaved(st.savedCount);
        setHudSunk(st.crashedCount);
        setHudScore(st.score);
        setHudComboStreak(st.comboStreak);
        setHudTimeLeft(Math.max(0, Math.ceil(st.duration - st.elapsed)));
        setHudPhase(getPhaseLabel(st.elapsed / Math.max(1, st.duration)));
        setHudFocusEnergy(st.focusEnergy);
        setHudIsFocusing(st.isFocusing);
        setHudFocusLocked(st.focusLocked);
        setHudFocusBurstLeft(st.focusBurstRemaining);
        setHudHornCd(Math.ceil(st.hornCooldown));
        setSteadyActive(st.steadyBonusTimer > 0);
      }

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

      renderNightShiftFrame(ctx, simRef.current, storm, {
        width,
        height,
        dpr,
        reducedMotion: prefsRef.current.reducedMotion,
        highContrast: prefsRef.current.highContrast,
        lowPerfMode: lowPerfRef.current,
        harborWindows,
        sessionSavedLit: 0,
        pointerPreview: pointerLogicalRef.current,
      });

      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [storm, commenterNames, userHandle, harborWindows, onComplete]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pausedRef.current || finishedTriggeredRef.current) return;
    if (e.button === 2) {
      handleToggleFocus();
      return;
    }
    if (activePointerIdRef.current !== null) return;
    activePointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    audioEngine.unlock();
    if (!prefs.muted) {
      audioEngine.startDrone();
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const logical = screenToLogical(e.clientX, e.clientY, rect);
    pointerLogicalRef.current = logical;
    aimAtLogical(logical.x, logical.y);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pausedRef.current || finishedTriggeredRef.current) return;
    if (activePointerIdRef.current !== e.pointerId && e.pointerType !== 'mouse') {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const logical = screenToLogical(e.clientX, e.clientY, rect);
    pointerLogicalRef.current = logical;
    aimAtLogical(logical.x, logical.y);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current === e.pointerId) {
      activePointerIdRef.current = null;
      pointerLogicalRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
  };

  const handleResume = () => {
    setIsPausedByVisibility(false);
    if (!prefs.muted && !showBriefing) {
      audioEngine.startDrone();
    }
  };

  const progressRatio = clamp(
    (storm.durationSec - hudTimeLeft) / Math.max(1, storm.durationSec),
    0,
    1
  );
  const inFinalSeconds = hudTimeLeft <= 5;
  const titleText =
    storm.mode === 'watch'
      ? `Watch ${storm.watchLevel} · ${storm.watchTitle}`
      : storm.name;

  return (
    <main
      className="relative w-full h-dvh overflow-hidden select-none"
      style={{ backgroundColor: PALETTE.night950 }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <header className="relative z-20 w-full pointer-events-none">
        <div className="w-full h-1 bg-[#112248]">
          <div
            className="h-full transition-colors duration-200"
            style={{
              width: `${progressRatio * 100}%`,
              backgroundColor: inFinalSeconds
                ? PALETTE.danger400
                : steadyActive
                ? PALETTE.beam200
                : PALETTE.lamp400,
            }}
          />
        </div>

        <div className="flex items-center justify-between px-3 sm:px-4 py-2 text-xs sm:text-sm gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[#EEF1FA] font-medium truncate">
              {titleText}
            </span>
            <span className="hidden sm:inline text-[#9AA6C4] text-xs whitespace-nowrap truncate">
              · {storm.mode === 'daily' ? storm.dailyFeatureName : hudPhase}
              {storm.mode === 'daily' && practice ? ' · practice' : ''}
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 pointer-events-auto">
            {hudComboStreak >= 2 && (
              <span className="text-[#F5C451] font-semibold tabular-nums whitespace-nowrap">
                {hudComboStreak >= 9
                  ? '4×'
                  : hudComboStreak >= 6
                  ? '3×'
                  : hudComboStreak >= 3
                  ? '2×'
                  : `${hudComboStreak} streak`}
              </span>
            )}

            <span className="hidden sm:inline text-[#9AA6C4] font-medium tabular-nums whitespace-nowrap">
              {hudScore} pts
            </span>

            <span className="text-[#EEF1FA] font-semibold tabular-nums whitespace-nowrap">
              {storm.mode === 'watch'
                ? `saved ${hudSaved}/${storm.requiredSaves}`
                : `saved ${hudSaved}`}
            </span>

            <span
              className={`font-semibold tabular-nums whitespace-nowrap ${
                hudSunk > 0 ? 'text-[#FF6B5B]' : 'text-[#9AA6C4]'
              }`}
            >
              {storm.mode === 'watch' && storm.maxWrecks > 0
                ? `sunk ${hudSunk}/${storm.maxWrecks}`
                : `sunk ${hudSunk}`}
            </span>

            <button
              type="button"
              onClick={() => {
                keysHeldRef.current = { left: false, right: false };
                pointerLogicalRef.current = null;
                audioEngine.playRetrySound();
                onRetryShift();
              }}
              aria-label="Retry watch"
              title="Retry"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#9AA6C4] hover:text-[#F5C451] transition-colors cursor-pointer rounded-sm"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => {
                keysHeldRef.current = { left: false, right: false };
                pointerLogicalRef.current = null;
                audioEngine.playUiClick(false);
                setShowBriefing(true);
              }}
              aria-label="Open keeper instructions"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#9AA6C4] hover:text-[#EEF1FA] transition-colors cursor-pointer rounded-sm"
            >
              <HelpCircle className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => {
                const nextMuted = !prefs.muted;
                audioEngine.setMuted(nextMuted);
                if (!nextMuted) {
                  audioEngine.unlock();
                  audioEngine.playUiClick(true);
                  audioEngine.startDrone(showBriefing ? 'menu' : 'play');
                }
                onUpdatePrefs({ muted: nextMuted });
              }}
              aria-label={prefs.muted ? 'Unmute sound' : 'Mute sound'}
              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-[#9AA6C4] hover:text-[#EEF1FA] transition-colors cursor-pointer rounded-sm"
            >
              {prefs.muted ? (
                <VolumeX className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Volume2 className="w-4 h-4 text-[#F5C451]" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdatePrefs({ highContrast: !prefs.highContrast })
              }
              aria-label={
                prefs.highContrast
                  ? 'Disable high contrast outlines'
                  : 'Enable high contrast outlines'
              }
              aria-pressed={prefs.highContrast}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center transition-colors cursor-pointer rounded-sm ${
                prefs.highContrast
                  ? 'text-[#F5C451]'
                  : 'text-[#9AA6C4] hover:text-[#EEF1FA]'
              }`}
            >
              <Eye className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onPointerLeave={() => {
          if (activePointerIdRef.current === null) {
            pointerLogicalRef.current = null;
          }
        }}
        className="absolute inset-0 w-full h-full touch-none cursor-crosshair"
        aria-label="Lighthouse bay. Move pointer or drag anywhere to steer the beam across incoming ships and channel buoys."
        tabIndex={0}
      />

      {/* Interactive bottom-corner dock: Signal Horn & Focus High-Beam */}
      <div className="absolute bottom-3 inset-x-3 z-20 flex items-end justify-between pointer-events-none gap-3">
        <button
          type="button"
          onClick={handleSoundHorn}
          disabled={hudHornCd > 0}
          aria-label="Sound foghorn to spot all hidden ships and halt blind drift"
          className={`pointer-events-auto min-h-[48px] px-3.5 py-1.5 flex flex-col items-start justify-center rounded-sm border transition-colors tabular-nums cursor-pointer ${
            hudHornCd > 0
              ? 'bg-[#070D1F]/80 border-[#9AA6C4]/20 text-[#9AA6C4]/70 cursor-not-allowed'
              : 'bg-[#0B1530]/92 border-[#F5C451]/60 text-[#EEF1FA] hover:border-[#F5C451]'
          }`}
        >
          <span className="text-xs font-semibold leading-tight">
            {hudHornCd > 0 ? `Horn · ${hudHornCd}s` : 'Horn [F]'}
          </span>
          <span className="text-[11px] text-[#9AA6C4] leading-tight">
            Reveal all & halt drift
          </span>
        </button>

        <button
          type="button"
          onClick={handleToggleFocus}
          disabled={hudFocusLocked}
          aria-pressed={hudIsFocusing}
          aria-label="Trigger timed high-beam focus burst to cut fog and pull drifting vessels"
          className={`pointer-events-auto min-h-[48px] min-w-[164px] px-3.5 py-1.5 flex flex-col items-end justify-center gap-1 rounded-sm border transition-colors tabular-nums ${
            hudIsFocusing
              ? 'border-[#FFE9A8] bg-[#1A3163]/95 text-[#FFE9A8] cursor-pointer'
              : hudFocusLocked
              ? 'border-[#9AA6C4]/20 bg-[#070D1F]/80 text-[#9AA6C4]/70 cursor-not-allowed'
              : 'border-[#F5C451]/55 bg-[#0B1530]/92 text-[#EEF1FA] hover:border-[#F5C451] cursor-pointer'
          }`}
        >
          <span className="text-xs font-semibold leading-tight">
            {hudIsFocusing
              ? `Focus · ${hudFocusBurstLeft.toFixed(1)}s`
              : hudFocusLocked
              ? `Cooling… ${Math.round(hudFocusEnergy * 100)}%`
              : 'Focus [Space]'}
          </span>
          <span className="text-[11px] text-[#9AA6C4] leading-tight">
            {hudIsFocusing
              ? 'Timed burst · Tap to end'
              : hudFocusLocked
              ? 'Auto-resets at 42% · Save flares'
              : '3s burst · Cut fog · 2× steer'}
          </span>
          <span className="w-full h-1 bg-[#112248] overflow-hidden rounded-full">
            <span
              className={`block h-full transition-all duration-75 ${
                hudFocusLocked ? 'bg-[#9AA6C4]/50' : 'bg-[#F5C451]'
              }`}
              style={{ width: `${Math.round(hudFocusEnergy * 100)}%` }}
            />
          </span>
        </button>
      </div>

      {/* Pre-shift Keeper's Briefing (pauses clock until player begins) */}
      {showBriefing && (
        <div
          className="absolute inset-0 z-40 flex items-center justify-center px-4 py-4"
          style={{ backgroundColor: 'rgba(7, 13, 31, 0.88)' }}
        >
          <section
            aria-label="Keeper briefing"
            className="w-full max-w-md max-h-full overflow-y-auto px-6 py-5 border border-[#9AA6C4]/25 bg-[#0B1530] rounded-sm text-left flex flex-col gap-3.5"
          >
            <div>
              <p className="text-xs font-medium text-[#F5C451]">
                Keeper’s Briefing
              </p>
              <h2
                className="mt-0.5 text-xl font-semibold text-[#EEF1FA]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {titleText}
              </h2>
              {storm.mode === 'daily' && (
                <p className="mt-1 text-xs text-[#9AA6C4]">
                  Tonight’s update: <span className="text-[#EEF1FA] font-medium">{storm.dailyFeatureName}</span> — {storm.dailyFeatureSummary}
                </p>
              )}
            </div>

            <p className="text-sm text-[#EEF1FA]/90 leading-relaxed">
              Vessels arrive blind from open sea toward{' '}
              <span className="text-[#F5C451] font-medium">{storm.dailyBeaconName}</span>{' '}
              between the piers. Big freighters hold steady (+50 pts); small fast skiffs drift hard and take sharp aim (+250+ pts).
            </p>

            <div className="border-t border-[#9AA6C4]/15 pt-3 flex flex-col gap-2.5 text-sm">
              <div>
                <p className="font-semibold text-[#EEF1FA]">
                  1. Sweep Beam & Outer Relay Buoys — Move, Drag, or Arrows
                </p>
                <p className="text-xs text-[#9AA6C4] mt-0.5">
                  Guide drifting vessels until their golden path points between the piers. Sweep the 2 small <span className="text-[#F5C451] font-medium">BUOY</span> markers on the far outer flanks to ignite brief 6.5s helper rings (+50 pts).
                </p>
              </div>

              <div>
                <p className="font-semibold text-[#EEF1FA]">
                  2. High-Beam Burst — Tap Focus [Space]
                </p>
                <p className="text-xs text-[#9AA6C4] mt-0.5">
                  Fires a 3-second high-beam burst that cuts straight through Fog Banks and steers 2× faster, then snaps back to normal beam to cool down. Rescue golden SOS flare hulls for +40% instant Focus recharge.
                </p>
              </div>

              <div>
                <p className="font-semibold text-[#EEF1FA]">
                  3. Foghorn — Press Horn [F]
                </p>
                <p className="text-xs text-[#9AA6C4] mt-0.5">
                  Reveals every hidden vessel across the entire bay and freezes blind drift when emergencies happen on opposite sides at once.
                </p>
              </div>
            </div>

            {storm.mode === 'watch' && (
              <p className="text-xs text-[#F5C451] border-t border-[#9AA6C4]/15 pt-2.5 tabular-nums">
                Goal: Guide at least {storm.requiredSaves} ships home. Harbor
                closes if {storm.maxWrecks} ships sink.
              </p>
            )}

            <button
              type="button"
              onClick={handleCloseBriefing}
              className="mt-1 w-full min-h-[44px] px-5 py-2.5 text-sm font-semibold text-[#070D1F] bg-[#F5C451] hover:bg-[#FFE9A8] transition-colors rounded-sm cursor-pointer"
            >
              Light the lamp — Start watch
            </button>
          </section>
        </div>
      )}

      {isPausedByVisibility && !showBriefing && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center px-6"
          style={{ backgroundColor: 'rgba(7, 13, 31, 0.84)' }}
        >
          <div className="w-full max-w-xs text-center px-6 py-6 border border-[#9AA6C4]/25 bg-[#0B1530] rounded-sm">
            <h2
              className="text-xl font-semibold text-[#EEF1FA]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Watch paused
            </h2>
            <p className="mt-2 text-sm text-[#9AA6C4] tabular-nums">
              {hudTimeLeft} seconds remaining in this watch.
            </p>
            <button
              type="button"
              onClick={handleResume}
              className="mt-5 w-full min-h-[44px] px-5 py-2.5 text-sm font-semibold text-[#070D1F] bg-[#F5C451] hover:bg-[#FFE9A8] transition-colors rounded-sm cursor-pointer"
            >
              Resume watch
            </button>
            <button
              type="button"
              onClick={() => {
                audioEngine.playRetrySound();
                onRetryShift();
              }}
              className="mt-2.5 w-full min-h-[40px] px-4 py-2 text-sm text-[#9AA6C4] hover:text-[#EEF1FA] border border-[#9AA6C4]/25 rounded-sm transition-colors cursor-pointer"
            >
              Retry from start
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
