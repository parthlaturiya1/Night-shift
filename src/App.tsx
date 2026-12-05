import { useCallback, useEffect, useRef, useState } from 'react';
import { audioEngine } from './client/audio.ts';
import {
  PlayScreen,
  type PlayCompleteSummary,
} from './client/screens/PlayScreen.tsx';
import { ResultCard } from './client/screens/ResultCard.tsx';
import { SplashScreen } from './client/screens/SplashScreen.tsx';
import { PALETTE } from './shared/config.ts';
import { generateVerifiedStorm, getNightNumber } from './shared/storm.ts';
import type {
  FinishPayload,
  FinishResponse,
  GameMode,
  InitPayload,
  RegionId,
  ScreenState,
  StartPayload,
  StormData,
  UserPrefs,
} from './shared/types.ts';

function buildOfflineFallbackInit(): InitPayload {
  const dateUtc = new Date().toISOString().slice(0, 10);
  const { storm } = generateVerifiedStorm({
    scopeId: 'night-shift-harbor',
    dateUtc,
    yesterdayCrashDigest: 'initial',
    topCrashCells: [],
    yesterdaySaveRate: null,
  });
  const dayStart = Date.parse(`${dateUtc}T00:00:00Z`);
  return {
    dateUtc,
    nightNumber: getNightNumber(dateUtc),
    nextUtcRolloverMs: dayStart + 86_400_000,
    storm,
    userHandle: 'keeper',
    streak: 0,
    bestScore: 0,
    unlockedWatch: 5,
    clearedWatches: [],
    watchBests: {},
    playedToday: false,
    todayRun: null,
    harborTotalSaved: 0,
    harborWindows: [{ dateUtc: 'baseline', windowsLit: 18 }],
    keepersTonight: [],
    commenterNames: [],
    stormCandidates: [],
    yesterdayRecap: null,
    prefs: {
      muted: false,
      reducedMotion:
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
      highContrast: false,
      seenBriefing: false,
    },
  };
}

function getTopRegion(regions: RegionId[]): RegionId | null {
  if (regions.length === 0) return null;
  const counts: Record<string, number> = {};
  for (const r of regions) {
    counts[r] = (counts[r] ?? 0) + 1;
  }
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return (sorted[0]?.[0] as RegionId) ?? null;
}

export default function App() {
  const [screen, setScreen] = useState<ScreenState>('splash');
  const [initData, setInitData] = useState<InitPayload | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const shiftNonceRef = useRef(0);
  const [activeShift, setActiveShift] = useState<{
    start: StartPayload;
    storm: StormData;
    nonce: number;
  } | null>(null);
  const [lastResult, setLastResult] = useState<{
    storm: StormData;
    savedCount: number;
    crashedCount: number;
    buoysLitCount: number;
    shipOutcomes: Array<'saved' | 'flare' | 'crashed'>;
    score: number;
    maxComboStreak: number;
    failedByWrecks: boolean;
    practice: boolean;
    watchCleared: boolean;
    topCrashRegion: RegionId | null;
    pendingFinish: FinishPayload | null;
  } | null>(null);

  const loadInit = useCallback(async () => {
    try {
      const res = await fetch('/api/init', { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as InitPayload;
      const osReduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (osReduced && !payload.prefs.reducedMotion) {
        payload.prefs.reducedMotion = true;
      }
      audioEngine.setMuted(payload.prefs.muted);
      setInitData(payload);
      setSyncError(null);
    } catch {
      setInitData((prev) => prev ?? buildOfflineFallbackInit());
      setSyncError('The lamp flickered. Try again.');
    }
  }, []);

  useEffect(() => {
    void loadInit();
  }, [loadInit]);

  useEffect(() => {
    if (!initData) return;
    const mode = screen === 'play' ? 'play' : screen === 'result' ? 'result' : 'menu';
    audioEngine.setMuted(initData.prefs.muted);
    if (initData.prefs.muted) {
      audioEngine.stopDrone();
      return;
    }

    if (audioEngine.isRunning()) {
      audioEngine.setSceneMode(mode);
    }

    const ensureAmbience = () => {
      if (initData.prefs.muted || document.hidden) return;
      audioEngine.unlock();
      audioEngine.startDrone(mode);
    };

    const onVisibility = () => {
      if (document.hidden) {
        audioEngine.stopDrone();
      } else {
        ensureAmbience();
      }
    };

    window.addEventListener('pointerdown', ensureAmbience, { passive: true });
    window.addEventListener('keydown', ensureAmbience, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('pointerdown', ensureAmbience);
      window.removeEventListener('keydown', ensureAmbience);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [initData?.prefs.muted, screen, Boolean(initData)]);

  const startShift = async (
    mode: GameMode,
    practice: boolean,
    watchLevel = 1
  ) => {
    if (!initData) return;
    audioEngine.unlock();
    setSyncError(null);
    setLastResult(null);

    const requestStart = async (usePractice: boolean) =>
      fetch('/api/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ practice: usePractice, mode, watchLevel }),
      });

    try {
      let res = await requestStart(practice);
      if (res.status === 409 && mode === 'daily' && !practice) {
        await loadInit();
        res = await requestStart(true);
      }
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Could not start shift.');
      }
      const data = (await res.json()) as StartPayload & { storm: StormData };
      shiftNonceRef.current += 1;
      setActiveShift({
        start: {
          token: data.token,
          startedAtMs: data.startedAtMs,
          dateUtc: data.dateUtc,
          practice: data.practice,
          mode: data.mode,
          watchLevel: data.watchLevel,
        },
        storm: data.storm ?? initData.storm,
        nonce: shiftNonceRef.current,
      });
      setScreen('play');
    } catch {
      const fallbackStorm =
        mode === 'watch'
          ? generateVerifiedStorm({
              scopeId: 'night-shift-harbor',
              dateUtc: initData.dateUtc,
              yesterdayCrashDigest: 'initial',
              topCrashCells: [],
              mode: 'watch',
              watchLevel,
            }).storm
          : initData.storm;
      shiftNonceRef.current += 1;
      setActiveShift({
        start: {
          token: '',
          startedAtMs: Date.now(),
          dateUtc: initData.dateUtc,
          practice,
          mode,
          watchLevel,
        },
        storm: fallbackStorm,
        nonce: shiftNonceRef.current,
      });
      setScreen('play');
    }
  };

  const submitFinish = useCallback(
    async (finishBody: FinishPayload) => {
      if (!finishBody.token) {
        setSyncError(null);
        await loadInit();
        return;
      }
      try {
        const res = await fetch('/api/finish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(finishBody),
        });
        if (res.status === 400) {
          // Token expired (e.g. server restart) — refresh cleanly instead of trapping Retry
          setSyncError(null);
          setLastResult((prev) =>
            prev ? { ...prev, pendingFinish: null } : prev
          );
          await loadInit();
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as FinishResponse;
      setSyncError(null);
      setInitData((prev) =>
        prev
          ? {
              ...prev,
              streak: data.streak,
              bestScore: data.bestScore,
              unlockedWatch: data.unlockedWatch,
              clearedWatches: data.clearedWatches,
              watchBests: data.watchBests,
              playedToday: data.playedToday,
              harborTotalSaved: data.harborTotalSaved,
              harborWindows: data.harborWindows,
              keepersTonight: data.keepersTonight,
              stormCandidates: data.stormCandidates,
                todayRun:
                  finishBody.mode === 'daily' && !finishBody.practice
                    ? {
                        saved: data.savedCount,
                        crashed: data.crashedCount,
                        score: finishBody.score,
                        buoysLitCount: finishBody.buoysLitCount,
                        maxComboStreak: finishBody.maxComboStreak,
                        shipOutcomes: finishBody.shipOutcomes,
                        topCrashRegion: data.topCrashRegion,
                        finishedAt: new Date().toISOString(),
                      }
                    : prev.todayRun,
            }
          : prev
      );
      setLastResult((prev) =>
        prev
          ? {
              ...prev,
              watchCleared: data.watchCleared,
              topCrashRegion: data.topCrashRegion,
              pendingFinish: null,
            }
          : prev
      );
    } catch {
      setSyncError('The lamp flickered. Try again.');
    }
  }, [loadInit]);

  const handlePlayComplete = useCallback(
    async (summary: PlayCompleteSummary) => {
      if (!activeShift || !initData) return;
      const { start, storm } = activeShift;
      const crashCells = summary.crashes.map((c) => c.cellKey);
      const crashRegions = summary.crashes.map((c) => c.regionId);
      const localTopRegion = getTopRegion(crashRegions);

      const finishBody: FinishPayload = {
        token: start.token,
        practice: start.practice,
        mode: start.mode,
        watchLevel: start.watchLevel,
        savedCount: summary.savedCount,
        score: summary.score,
        buoysLitCount: summary.buoysLitCount,
        maxComboStreak: summary.maxComboStreak,
        shipOutcomes: summary.shipOutcomes,
        crashCells,
        crashRegions,
        activeElapsedSec: summary.activeElapsedSec,
      };

      const localWatchCleared =
        start.mode === 'watch' &&
        !summary.failedByWrecks &&
        summary.savedCount >= storm.requiredSaves;

      setLastResult({
        storm,
        savedCount: summary.savedCount,
        crashedCount: summary.crashedCount,
        buoysLitCount: summary.buoysLitCount,
        shipOutcomes: summary.shipOutcomes,
        score: summary.score,
        maxComboStreak: summary.maxComboStreak,
        failedByWrecks: summary.failedByWrecks,
        practice: start.practice,
        watchCleared: localWatchCleared,
        topCrashRegion: localTopRegion,
        pendingFinish: finishBody,
      });
      setScreen('result');

      await submitFinish(finishBody);
    },
    [activeShift, initData, submitFinish]
  );

  const handleUpdatePrefs = useCallback(async (partial: Partial<UserPrefs>) => {
    setInitData((prev) =>
      prev ? { ...prev, prefs: { ...prev.prefs, ...partial } } : prev
    );
    if (typeof partial.muted === 'boolean') {
      audioEngine.setMuted(partial.muted);
    }
    try {
      await fetch('/api/prefs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(partial),
      });
    } catch {
      // Best-effort
    }
  }, []);

  const handleSubmitStormName = async (
    name: string,
    handle: string
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/storm-name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name, handle }),
      });
      const body = (await res.json()) as {
        ok?: boolean;
        error?: string;
        candidates?: InitPayload['stormCandidates'];
        handle?: string;
      };
      if (!res.ok) {
        return { ok: false, error: body.error ?? 'Could not record name.' };
      }
      setInitData((prev) =>
        prev
          ? {
              ...prev,
              stormCandidates: body.candidates ?? prev.stormCandidates,
              userHandle: body.handle ?? prev.userHandle,
            }
          : prev
      );
      return { ok: true };
    } catch {
      return { ok: false, error: 'The lamp flickered. Try again.' };
    }
  };

  const handleVoteCandidate = async (candidateId: string) => {
    try {
      const res = await fetch('/api/storm-name/vote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ candidateId }),
      });
      if (!res.ok) return;
      const body = (await res.json()) as {
        candidates?: InitPayload['stormCandidates'];
      };
      setInitData((prev) =>
        prev
          ? {
              ...prev,
              stormCandidates: body.candidates ?? prev.stormCandidates,
            }
          : prev
      );
    } catch {
      // Ignore
    }
  };

  const handleShareNight = async (line: string) => {
    try {
      await fetch('/api/harbor-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ line }),
      });
    } catch {
      // Ignore
    }
  };

  if (!initData) {
    return (
      <main
        className="w-full h-dvh flex items-center justify-center"
        style={{ backgroundColor: PALETTE.night950 }}
      >
        <p className="text-sm text-[#9AA6C4]">Winding the lamp…</p>
      </main>
    );
  }

  if (screen === 'play' && activeShift) {
    return (
      <PlayScreen
        key={`${activeShift.start.mode}-${activeShift.start.watchLevel}-${activeShift.nonce}`}
        storm={activeShift.storm}
        commenterNames={initData.commenterNames}
        userHandle={initData.userHandle}
        harborWindows={initData.harborWindows}
        practice={activeShift.start.practice}
        prefs={initData.prefs}
        onUpdatePrefs={handleUpdatePrefs}
        onRetryShift={() =>
          void startShift(
            activeShift.start.mode,
            activeShift.start.practice,
            activeShift.start.watchLevel
          )
        }
        onComplete={handlePlayComplete}
      />
    );
  }

  if (screen === 'result') {
    const resultStorm = lastResult?.storm ?? initData.storm;
    const savedCount = lastResult?.savedCount ?? initData.todayRun?.saved ?? 0;
    const crashedCount =
      lastResult?.crashedCount ?? initData.todayRun?.crashed ?? 0;
    const buoysLitCount =
      lastResult?.buoysLitCount ?? initData.todayRun?.buoysLitCount ?? 0;
    const shipOutcomes =
      lastResult?.shipOutcomes ?? initData.todayRun?.shipOutcomes ?? [];
    const score = lastResult?.score ?? initData.todayRun?.score ?? 0;
    const maxComboStreak =
      lastResult?.maxComboStreak ?? initData.todayRun?.maxComboStreak ?? 0;
    const failedByWrecks = lastResult?.failedByWrecks ?? false;
    const topRegion =
      lastResult?.topCrashRegion ?? initData.todayRun?.topCrashRegion ?? null;
    const practice = lastResult?.practice ?? false;
    const watchBest =
      resultStorm.mode === 'watch'
        ? initData.watchBests[resultStorm.watchLevel] ?? savedCount
        : initData.bestScore;

    return (
      <ResultCard
        storm={resultStorm}
        savedCount={savedCount}
        crashedCount={crashedCount}
        buoysLitCount={buoysLitCount}
        shipOutcomes={shipOutcomes}
        score={score}
        maxComboStreak={maxComboStreak}
        failedByWrecks={failedByWrecks}
        streak={initData.streak}
        practice={practice}
        watchCleared={lastResult?.watchCleared ?? false}
        watchBest={watchBest}
        topCrashRegion={topRegion}
        harborTotalSaved={initData.harborTotalSaved}
        harborWindows={initData.harborWindows}
        keepersTonight={initData.keepersTonight}
        candidates={initData.stormCandidates}
        userHandle={initData.userHandle}
        nextUtcRolloverMs={initData.nextUtcRolloverMs}
        syncError={syncError}
        muted={initData.prefs.muted}
        onToggleMute={() => void handleUpdatePrefs({ muted: !initData.prefs.muted })}
        onRetrySync={() => {
          if (lastResult?.pendingFinish) {
            void submitFinish(lastResult.pendingFinish);
          } else {
            void loadInit();
          }
        }}
        onSubmitStormName={handleSubmitStormName}
        onVoteCandidate={handleVoteCandidate}
        onShareNight={handleShareNight}
        onPracticeAgain={() => void startShift('daily', true, 1)}
        onStartWatch={(lvl) => void startShift('watch', true, lvl)}
        onBackToSplash={() => setScreen('splash')}
      />
    );
  }

  return (
    <SplashScreen
      data={initData}
      onStartDailyScored={() => void startShift('daily', false, 1)}
      onStartDailyPractice={() => void startShift('daily', true, 1)}
      onStartWatch={(lvl) => void startShift('watch', true, lvl)}
      onViewResult={() => {
        setLastResult(null);
        setScreen('result');
      }}
      onToggleMute={() => void handleUpdatePrefs({ muted: !initData.prefs.muted })}
      syncError={syncError}
    />
  );
}
