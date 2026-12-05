import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { REGION_LABELS } from '../../shared/config.ts';
import type {
  HarborNightRecord,
  KeeperEntry,
  RegionId,
  StormData,
  StormNameCandidate,
} from '../../shared/types.ts';
import { audioEngine } from '../audio.ts';
import { HarborStrip } from '../components/HarborStrip.tsx';
import { formatCountdown } from './SplashScreen.tsx';

interface ResultCardProps {
  storm: StormData;
  savedCount: number;
  crashedCount: number;
  buoysLitCount: number;
  shipOutcomes: Array<'saved' | 'flare' | 'crashed'>;
  score: number;
  maxComboStreak: number;
  failedByWrecks: boolean;
  streak: number;
  practice: boolean;
  watchCleared: boolean;
  watchBest: number;
  topCrashRegion: RegionId | null;
  harborTotalSaved: number;
  harborWindows: HarborNightRecord[];
  keepersTonight: KeeperEntry[];
  candidates: StormNameCandidate[];
  userHandle: string;
  nextUtcRolloverMs: number;
  syncError: string | null;
  muted: boolean;
  onToggleMute: () => void;
  onRetrySync: (() => void) | null;
  onSubmitStormName: (
    name: string,
    handle: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onVoteCandidate: (candidateId: string) => Promise<void>;
  onShareNight: (line: string) => Promise<void>;
  onPracticeAgain: () => void;
  onStartWatch: (level: number) => void;
  onBackToSplash: () => void;
}

export function ResultCard({
  storm,
  savedCount,
  crashedCount,
  buoysLitCount,
  shipOutcomes,
  score,
  maxComboStreak,
  failedByWrecks,
  streak,
  practice,
  watchCleared,
  watchBest,
  topCrashRegion,
  harborTotalSaved,
  harborWindows,
  keepersTonight,
  candidates,
  userHandle,
  nextUtcRolloverMs,
  syncError,
  muted,
  onToggleMute,
  onRetrySync,
  onSubmitStormName,
  onVoteCandidate,
  onShareNight,
  onPracticeAgain,
  onStartWatch,
  onBackToSplash,
}: ResultCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [namingOpen, setNamingOpen] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [handleInput, setHandleInput] = useState(userHandle);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [nameConfirmed, setNameConfirmed] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  useEffect(() => {
    setHandleInput(userHandle);
  }, [userHandle]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const countdown = formatCountdown(nextUtcRolloverMs, nowMs);
  const isWatch = storm.mode === 'watch';
  const totalShips = Math.max(1, storm.spawns.length);
  const saveRatio = savedCount / totalShips;
  const harborRank =
    !failedByWrecks && saveRatio >= 0.92 && crashedCount <= 1
      ? 'S'
      : !failedByWrecks && saveRatio >= 0.8
      ? 'A'
      : !failedByWrecks && saveRatio >= 0.65
      ? 'B'
      : 'C';
  const shipsForRankS = Math.max(0, Math.ceil(totalShips * 0.92) - savedCount);

  const handleProposeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    const result = await onSubmitStormName(nameInput, handleInput);
    setSubmitting(false);
    if (!result.ok) {
      setFormError(result.error ?? 'That name could not be recorded.');
      return;
    }
    setNameInput('');
    setNameConfirmed(true);
  };

  const outcomeGridText = shipOutcomes
    .map((o) => (o === 'flare' ? '★' : o === 'saved' ? '▲' : '✕'))
    .join('');

  const buildRedditShare = () => {
    const header = isWatch
      ? `Night Shift · Watch ${storm.watchLevel}: ${storm.watchTitle}`
      : `Night Shift · Night ${storm.nightNumber} — ${storm.name} (${storm.dailyFeatureName})`;
    const stats = isWatch
      ? `${savedCount}/${totalShips} ships home · Rank ${harborRank} · ${score.toLocaleString()} pts (${watchCleared ? 'watch cleared' : `${storm.requiredSaves} needed`})`
      : `${savedCount}/${totalShips} ships home · Rank ${harborRank} · ${score.toLocaleString()} pts · Streak: ${streak} ${streak === 1 ? 'night' : 'nights'}`;
    const regionLine = topCrashRegion
      ? `Most ships were lost off ${REGION_LABELS[topCrashRegion]}.`
      : '';
    const appOrigin =
      typeof window !== 'undefined' ? window.location.origin : '';
    const lines = [header, stats, outcomeGridText, regionLine].filter(Boolean);
    const bodyLines = [stats, outcomeGridText, regionLine, appOrigin].filter(Boolean);
    const fullText = [...lines, appOrigin].filter(Boolean).join('\n');
    const redditUrl = `https://www.reddit.com/submit?title=${encodeURIComponent(
      `${header} · ${savedCount}/${totalShips} home (Rank ${harborRank})`
    )}&text=${encodeURIComponent(bodyLines.join('\n\n'))}`;
    return { header, stats, fullText, redditUrl };
  };

  const { redditUrl } = buildRedditShare();

  const handleCopyShareCard = async (isRedditFormat: boolean) => {
    const { header, stats, fullText } = buildRedditShare();

    await onShareNight(`${header} · ${stats}`);
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(fullText);
      } catch {
        // Clipboard optional
      }
    }
    setShareNote(
      isRedditFormat
        ? 'Copied Reddit post recap.'
        : 'Noted in the harbor log.'
    );
  };

  const keepersLine =
    keepersTonight.length === 0
      ? 'Be the first keeper tonight'
      : keepersTonight
          .slice(0, 3)
          .map((k) => `${k.isSelf ? 'you' : k.handle} ${k.saved}`)
          .join(' · ');

  return (
    <main className="relative w-full h-dvh overflow-hidden flex items-center justify-center px-4 py-4 bg-gradient-to-b from-[#070D1F] via-[#0B1530] to-[#112248]">
      <section
        aria-label="Shift result"
        className="w-full max-w-md max-h-full overflow-y-auto px-6 py-6 bg-[#0B1530]/95 border border-[#9AA6C4]/20 rounded-sm flex flex-col gap-4"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <span
              className="text-5xl font-semibold text-[#F5C451] tabular-nums leading-none"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {savedCount}
            </span>
            <span className="ml-2 text-base text-[#EEF1FA] tabular-nums">
              / {totalShips} home
            </span>
            {crashedCount > 0 && (
              <span className="ml-2 text-sm text-[#FF6B5B] tabular-nums">
                · {crashedCount} lost
              </span>
            )}
            <div className="mt-1.5 flex items-center gap-3 text-xs text-[#9AA6C4] tabular-nums">
              {score > 0 && <span>{score.toLocaleString()} pts</span>}
              {maxComboStreak >= 2 && <span>best streak {maxComboStreak}×</span>}
              {!isWatch && <span>{storm.dailyFeatureName}</span>}
            </div>
          </div>

          <div className="flex flex-col items-end shrink-0 gap-1">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  audioEngine.unlock();
                  onToggleMute();
                }}
                aria-label={muted ? 'Unmute sound' : 'Mute sound'}
                className="min-w-[30px] min-h-[30px] flex items-center justify-center text-[#9AA6C4] hover:text-[#EEF1FA] transition-colors cursor-pointer rounded-sm"
              >
                {muted ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4 text-[#F5C451]" aria-hidden="true" />
                )}
              </button>
              <span className="px-2.5 py-0.5 text-sm font-semibold border border-[#F5C451]/60 text-[#F5C451] rounded-sm tabular-nums">
                Rank {harborRank}
              </span>
            </div>
            <span className="text-xs text-[#9AA6C4] tabular-nums whitespace-nowrap">
              {isWatch
                ? `Watch ${storm.watchLevel} · best ${Math.max(watchBest, savedCount)}`
                : practice
                ? 'Practice shift'
                : `Streak: ${streak} ${streak === 1 ? 'night' : 'nights'}`}
            </span>
          </div>
        </div>

        <p className="text-sm text-[#EEF1FA]/90">
          {isWatch
            ? failedByWrecks
              ? `Harbor closed: ${crashedCount} ships lost (limit ${storm.maxWrecks}).`
              : watchCleared
              ? `Watch ${storm.watchLevel} cleared (${savedCount} of ${storm.requiredSaves} needed).`
              : `Needed ${storm.requiredSaves} ships home to clear Watch ${storm.watchLevel}.`
            : savedCount > 0
            ? harborRank !== 'S' && shipsForRankS > 0
              ? `${savedCount} ships home. Guide ${shipsForRankS} more ${shipsForRankS === 1 ? 'ship' : 'ships'} home in Practice for Rank S.`
              : `${savedCount} ships home. Master keeper rating achieved tonight.`
            : 'The sea held its own tonight. Tomorrow opens clear.'}
        </p>

        {syncError && (
          <div className="flex items-center justify-between gap-3 py-2 px-3 border border-[#FF6B5B]/40 bg-[#070D1F]/60 text-sm text-[#FF6B5B]">
            <span>{syncError}</span>
            {onRetrySync && (
              <button
                type="button"
                onClick={() => {
                  audioEngine.playRetrySound();
                  onRetrySync();
                }}
                className="underline text-[#EEF1FA] cursor-pointer whitespace-nowrap"
              >
                Retry
              </button>
            )}
          </div>
        )}

        <HarborStrip
          harborWindows={harborWindows}
          tonightSaved={savedCount}
          harborTotalSaved={harborTotalSaved}
        />

        {shipOutcomes.length > 0 && (
          <div className="flex flex-col gap-1 pt-0.5">
            <div className="flex items-center justify-between text-xs text-[#9AA6C4]">
              <span>Fleet log</span>
              <span className="tabular-nums">
                {buoysLitCount > 0 ? `${buoysLitCount} relay buoys lit · ` : ''}
                ▲ home · ★ flare · ✕ lost
              </span>
            </div>
            <p
              className="font-mono text-sm tracking-wider leading-snug break-all select-all"
              aria-label={`Fleet log: ${savedCount} saved, ${crashedCount} lost`}
            >
              {shipOutcomes.map((o, idx) => (
                <span
                  key={idx}
                  className={
                    o === 'flare'
                      ? 'text-[#FFE9A8]'
                      : o === 'saved'
                      ? 'text-[#F5C451]'
                      : 'text-[#FF6B5B]'
                  }
                >
                  {o === 'flare' ? '★' : o === 'saved' ? '▲' : '✕'}
                </span>
              ))}
            </p>
          </div>
        )}

        <div className="border-t border-[#9AA6C4]/15 pt-3 flex flex-col gap-1.5 text-sm">
          {topCrashRegion && (
            <p className="text-[#9AA6C4]">
              Most ships were lost off {REGION_LABELS[topCrashRegion]} tonight.
            </p>
          )}
          {!isWatch && (
            <p className="text-[#9AA6C4] tabular-nums">
              <span className="text-[#EEF1FA]">Keepers tonight:</span>{' '}
              {keepersLine}
            </p>
          )}
        </div>

        {isWatch ? (
          <div className="flex flex-col gap-2.5 pt-1">
            {watchCleared ? (
              <button
                type="button"
                onClick={() => {
                  audioEngine.playUiClick(true);
                  onStartWatch(storm.watchLevel + 1);
                }}
                className="w-full min-h-[44px] px-5 py-2.5 text-sm font-semibold text-[#070D1F] bg-[#F5C451] hover:bg-[#FFE9A8] transition-colors rounded-sm cursor-pointer"
              >
                Begin Watch {storm.watchLevel + 1}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  audioEngine.playRetrySound();
                  onStartWatch(storm.watchLevel);
                }}
                className="w-full min-h-[44px] px-5 py-2.5 text-sm font-semibold text-[#070D1F] bg-[#F5C451] hover:bg-[#FFE9A8] transition-colors rounded-sm cursor-pointer"
              >
                Retry Watch {storm.watchLevel}
              </button>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playUiClick(false);
                    void handleCopyShareCard(true);
                  }}
                  className="min-h-[40px] px-1 py-1.5 text-sm text-[#EEF1FA] hover:text-[#F5C451] transition-colors cursor-pointer text-left"
                >
                  {shareNote ?? 'Copy for Reddit'}
                </button>
                <a
                  href={redditUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    audioEngine.playUiClick(false);
                  }}
                  className="min-h-[40px] inline-flex items-center px-1 py-1.5 text-sm text-[#F5C451] hover:text-[#FFE9A8] transition-colors whitespace-nowrap"
                >
                  Post to Reddit
                </a>
              </div>

              <div className="flex items-center gap-2">
                {watchCleared && (
                  <button
                    type="button"
                    onClick={() => {
                      audioEngine.playRetrySound();
                      onStartWatch(storm.watchLevel);
                    }}
                    className="min-h-[40px] px-2 py-1.5 text-sm text-[#9AA6C4] hover:text-[#EEF1FA] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Replay
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playUiClick(false);
                    onBackToSplash();
                  }}
                  className="min-h-[40px] px-2 py-1.5 text-sm text-[#9AA6C4] hover:text-[#EEF1FA] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Harbor
                </button>
              </div>
            </div>
          </div>
        ) : !namingOpen ? (
          <div className="flex flex-col gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                audioEngine.playUiClick(true);
                setNamingOpen(true);
              }}
              className="w-full min-h-[44px] px-5 py-2.5 text-sm font-semibold text-[#070D1F] bg-[#F5C451] hover:bg-[#FFE9A8] transition-colors rounded-sm cursor-pointer"
            >
              Name tomorrow’s storm
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playUiClick(false);
                    void handleCopyShareCard(true);
                  }}
                  className="min-h-[40px] px-1 py-1.5 text-sm text-[#EEF1FA] hover:text-[#F5C451] transition-colors cursor-pointer text-left"
                >
                  {shareNote ?? 'Copy for Reddit'}
                </button>
                <a
                  href={redditUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    audioEngine.playUiClick(false);
                  }}
                  className="min-h-[40px] inline-flex items-center px-1 py-1.5 text-sm text-[#F5C451] hover:text-[#FFE9A8] transition-colors whitespace-nowrap"
                >
                  Post to Reddit
                </a>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playUiClick(false);
                    onBackToSplash();
                  }}
                  className="min-h-[40px] px-2 py-1.5 text-sm text-[#9AA6C4] hover:text-[#EEF1FA] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Watches
                </button>

                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playRetrySound();
                    onPracticeAgain();
                  }}
                  className="min-h-[40px] px-2 py-1.5 text-sm text-[#EEF1FA] hover:text-[#F5C451] transition-colors cursor-pointer whitespace-nowrap font-medium"
                >
                  Retry
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="border-t border-[#9AA6C4]/15 pt-3 flex flex-col gap-3">
            <form onSubmit={handleProposeSubmit} className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="storm-name-input"
                  className="text-sm font-medium text-[#EEF1FA]"
                >
                  Propose tomorrow’s storm name
                </label>
                <button
                  type="button"
                  onClick={() => setNamingOpen(false)}
                  className="text-xs text-[#9AA6C4] hover:text-[#EEF1FA] cursor-pointer px-1 py-1"
                >
                  Close
                </button>
              </div>

              <input
                id="storm-name-input"
                type="text"
                maxLength={28}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. Salt and Static"
                className="w-full min-h-[42px] px-3 py-2 text-sm bg-[#070D1F] border border-[#9AA6C4]/30 text-[#EEF1FA] placeholder:text-[#9AA6C4]/50 rounded-sm"
              />

              <div className="flex items-center gap-2">
                <label
                  htmlFor="keeper-handle-input"
                  className="text-xs text-[#9AA6C4] shrink-0"
                >
                  Ship name
                </label>
                <input
                  id="keeper-handle-input"
                  type="text"
                  maxLength={18}
                  value={handleInput}
                  onChange={(e) => setHandleInput(e.target.value)}
                  className="flex-1 min-h-[38px] px-2.5 py-1.5 text-sm bg-[#070D1F] border border-[#9AA6C4]/25 text-[#EEF1FA] rounded-sm"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[38px] px-4 py-1.5 text-sm font-semibold text-[#070D1F] bg-[#F5C451] hover:bg-[#FFE9A8] disabled:opacity-50 transition-colors rounded-sm cursor-pointer whitespace-nowrap"
                >
                  {submitting ? 'Saving' : 'Post name'}
                </button>
              </div>

              {formError && (
                <p className="text-xs text-[#FF6B5B]" role="alert">
                  {formError}
                </p>
              )}
              {nameConfirmed && !formError && (
                <p className="text-xs text-[#F5C451]">
                  Entered for tomorrow’s forecast.
                </p>
              )}
            </form>

            {candidates.length > 0 && (
              <div className="flex flex-col gap-1.5 pt-1">
                <p className="text-xs text-[#9AA6C4]">Names proposed tonight</p>
                <div className="flex flex-col gap-1 max-h-28 overflow-y-auto">
                  {candidates.slice(0, 4).map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-2 text-sm py-1 border-b border-[#9AA6C4]/10 last:border-b-0"
                    >
                      <span className="text-[#EEF1FA] truncate">
                        {c.name}{' '}
                        <span className="text-xs text-[#9AA6C4]">
                          by {c.author}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onVoteCandidate(c.id)}
                        className={`px-2.5 py-1 text-xs tabular-nums rounded-sm cursor-pointer transition-colors whitespace-nowrap ${
                          c.votedByMe
                            ? 'bg-[#F5C451] text-[#070D1F] font-semibold'
                            : 'border border-[#9AA6C4]/30 text-[#9AA6C4] hover:text-[#EEF1FA]'
                        }`}
                      >
                        {c.votes}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#9AA6C4]/10">
              <button
                type="button"
                onClick={() => {
                  audioEngine.playUiClick(false);
                  onBackToSplash();
                }}
                className="min-h-[38px] px-2 py-1 text-sm text-[#9AA6C4] hover:text-[#EEF1FA] transition-colors cursor-pointer"
              >
                Harbor
              </button>
              <button
                type="button"
                onClick={() => {
                  audioEngine.playRetrySound();
                  onPracticeAgain();
                }}
                className="min-h-[38px] px-3 py-1 text-sm text-[#F5C451] hover:text-[#FFE9A8] transition-colors cursor-pointer font-medium"
              >
                Retry shift
              </button>
            </div>
          </div>
        )}

        <p className="border-t border-[#9AA6C4]/15 pt-3 text-xs text-[#9AA6C4] tabular-nums text-center">
          Tomorrow’s storm is sealed. It opens in {countdown}.
        </p>
      </section>
    </main>
  );
}
