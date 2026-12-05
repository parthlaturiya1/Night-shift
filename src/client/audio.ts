export type CrashReason = 'wrecked' | 'aground' | 'collision';
export type AudioSceneMode = 'menu' | 'play' | 'result';

interface SongSpec {
  id: string;
  title: string;
  stepMs: number;
  hasGroove: boolean;
  chords: readonly (readonly [number, number, number, number])[];
  bassRoots: readonly number[];
  arpPattern: readonly number[];
  melodyOffsets: readonly (number | null)[];
  melodyScale: readonly number[];
}

const SONGS: Record<'harbor' | 'midnight' | 'squall', SongSpec> = {
  // Song 1 (Menu / Result): Warm nostalgic coastal ballad ("Harbor Lanterns")
  harbor: {
    id: 'harbor',
    title: 'Harbor Lanterns',
    stepMs: 360,
    hasGroove: false,
    chords: [
      [146.83, 220.0, 329.63, 369.99], // Dmaj9
      [123.47, 185.0, 293.66, 329.63], // Bm11
      [98.0, 146.83, 246.94, 440.0],   // Gmaj9
      [110.0, 164.81, 277.18, 493.88], // A6/9
    ],
    bassRoots: [73.42, 61.74, 49.0, 55.0],
    arpPattern: [0, 1, 2, 3, 2, 1, 0, 2],
    // Lyrical floating coastal chime phrase over 16 steps
    melodyOffsets: [4, null, 3, null, 2, null, 1, 2, 4, null, 5, null, 3, null, 2, null],
    melodyScale: [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66],
  },
  // Song 2 (Gameplay A): Driving cinematic lighthouse theme ("Midnight Channel")
  midnight: {
    id: 'midnight',
    title: 'Midnight Channel',
    stepMs: 265,
    hasGroove: true,
    chords: [
      [164.81, 246.94, 293.66, 369.99], // Em9
      [130.81, 196.0, 246.94, 329.63],  // Cmaj9
      [98.0, 146.83, 196.0, 293.66],    // G6
      [146.83, 220.0, 277.18, 369.99],  // Dmaj7/F#
    ],
    bassRoots: [82.41, 65.41, 49.0, 73.42],
    arpPattern: [0, 2, 1, 3, 0, 2, 3, 1],
    melodyOffsets: [0, null, 2, 3, 4, null, 3, 2, 1, null, 2, 4, 3, null, 2, null],
    melodyScale: [493.88, 587.33, 659.25, 739.99, 783.99, 987.77],
  },
  // Song 3 (Gameplay B): Uplifting urgent storm runner ("Squall Runner")
  squall: {
    id: 'squall',
    title: 'Squall Runner',
    stepMs: 245,
    hasGroove: true,
    chords: [
      [110.0, 164.81, 246.94, 329.63],  // Am9
      [87.31, 130.81, 196.0, 261.63],   // Fmaj9
      [130.81, 196.0, 246.94, 329.63],  // Cmaj7
      [98.0, 146.83, 196.0, 293.66],    // G6
    ],
    bassRoots: [55.0, 43.65, 65.41, 49.0],
    arpPattern: [0, 2, 3, 1, 2, 3, 1, 0],
    melodyOffsets: [2, null, 4, 3, 5, null, 4, 2, 3, null, 1, 2, 4, null, 3, null],
    melodyScale: [440.0, 493.88, 523.25, 659.25, 783.99, 880.0],
  },
};

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private sceneMode: AudioSceneMode = 'menu';

  private ambienceGain: GainNode | null = null;
  private ambienceNodes: AudioNode[] = [];
  private choirOscs: Array<{ osc: OscillatorNode; detuneCents: number; voiceIdx: number }> = [];
  private seqTimerId: number | null = null;
  private seqStep = 0;
  private playSongToggle = 0;
  private currentSongKey: 'harbor' | 'midnight' | 'squall' = 'harbor';

  private lastCreakAt = 0;
  private lastLitPingAt = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.muted) {
      this.stopDrone();
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05);
      }
    } else if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(0.92, this.ctx.currentTime, 0.06);
    }
  }

  public setSceneMode(mode: AudioSceneMode): void {
    const prevMode = this.sceneMode;
    this.sceneMode = mode;
    if (mode === 'play' && prevMode !== 'play') {
      this.playSongToggle = (this.playSongToggle + 1) % 2;
      this.currentSongKey = this.playSongToggle === 0 ? 'midnight' : 'squall';
    } else if (mode !== 'play') {
      this.currentSongKey = 'harbor';
    }

    if (!this.ambienceGain || !this.ctx || this.muted) return;
    const targetLevel = mode === 'play' ? 0.38 : 0.28;
    this.ambienceGain.gain.setTargetAtTime(targetLevel, this.ctx.currentTime, 0.35);

    if (prevMode !== mode) {
      this.syncChoirToCurrentBar();
      this.restartSequencer();
    }
  }

  public isRunning(): boolean {
    return this.ambienceGain !== null;
  }

  public unlock(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-14, this.ctx.currentTime);
      compressor.knee.setValueAtTime(16, this.ctx.currentTime);
      compressor.ratio.setValueAtTime(6, this.ctx.currentTime);
      compressor.attack.setValueAtTime(0.005, this.ctx.currentTime);
      compressor.release.setValueAtTime(0.18, this.ctx.currentTime);

      const master = this.ctx.createGain();
      master.gain.setValueAtTime(this.muted ? 0.0001 : 0.92, this.ctx.currentTime);

      master.connect(compressor);
      compressor.connect(this.ctx.destination);
      this.masterGain = master;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    return this.ctx.state === 'running';
  }

  private getOutput(): AudioNode | null {
    return this.masterGain ?? this.ctx?.destination ?? null;
  }

  private getNoiseBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    if (this.noiseBuffer) return this.noiseBuffer;

    const length = Math.floor(this.ctx.sampleRate * 3.0);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);

    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.045 * white) / 1.045;
      data[i] = lastOut * 2.8;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private syncChoirToCurrentBar(): void {
    if (!this.ctx || this.choirOscs.length === 0) return;
    const song = SONGS[this.currentSongKey];
    const barIdx = Math.floor(this.seqStep / 8) % song.chords.length;
    const chord = song.chords[barIdx];
    const t = this.ctx.currentTime;
    for (const item of this.choirOscs) {
      const freq = chord[item.voiceIdx] ?? chord[0];
      item.osc.frequency.setTargetAtTime(freq, t, 0.55);
    }
  }

  private playSynthNote(
    freq: number,
    durationSec: number,
    amp: number,
    wave: OscillatorType,
    cutoffHz: number,
    harmMult = 1.5
  ): void {
    if (this.muted || !this.ctx || !this.ambienceGain || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const harm = this.ctx.createOscillator();
    const harmGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = wave;
    osc.frequency.setValueAtTime(freq, now);

    harm.type = 'sine';
    harm.frequency.setValueAtTime(freq * harmMult, now);
    harmGain.gain.setValueAtTime(0.18, now);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(amp, now + 0.022);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(filter);
    harm.connect(harmGain);
    harmGain.connect(filter);
    filter.connect(gain);
    gain.connect(this.ambienceGain);

    osc.start(now);
    harm.start(now);
    osc.stop(now + durationSec + 0.04);
    harm.stop(now + durationSec + 0.04);
  }

  private playSoftPercTick(accent: boolean): void {
    if (this.muted || !this.ctx || !this.ambienceGain || this.ctx.state !== 'running') {
      return;
    }
    const buf = this.getNoiseBuffer();
    if (!buf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(accent ? 1900 : 2800, now);
    filter.Q.setValueAtTime(2.2, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(accent ? 0.07 : 0.038, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ambienceGain);
    src.start(now, (this.seqStep % 5) * 0.25, 0.08);
  }

  private tickSequencer(): void {
    if (this.muted || !this.ctx || !this.ambienceGain || this.ctx.state !== 'running') {
      return;
    }

    const song = SONGS[this.currentSongKey];
    const barIdx = Math.floor(this.seqStep / 8) % song.chords.length;
    const stepInBar = this.seqStep % 8;
    const stepInPhrase = this.seqStep % 16;
    const chord = song.chords[barIdx];

    // Switch choir chord smoothly at bar boundaries
    if (stepInBar === 0) {
      this.syncChoirToCurrentBar();
    }

    // 1. Deep coastal bass root/fifth pulse
    if (stepInBar === 0 || (song.hasGroove && (stepInBar === 3 || stepInBar === 6))) {
      const bassRoot = song.bassRoots[barIdx] ?? chord[0] * 0.5;
      const bassFreq = stepInBar === 6 ? bassRoot * 1.5 : bassRoot;
      this.playSynthNote(
        bassFreq,
        song.hasGroove ? 0.42 : 1.15,
        stepInBar === 0 ? 0.22 : 0.14,
        'triangle',
        340,
        2
      );
    }

    // 2. Warm Rhodes/marimba broken chord arpeggio
    const arpVoice = song.arpPattern[stepInBar] ?? 0;
    const arpFreq = chord[arpVoice] ?? chord[0];
    this.playSynthNote(
      arpFreq * 1.0,
      song.hasGroove ? 0.46 : 0.88,
      song.hasGroove ? 0.13 : 0.11,
      'sine',
      1350,
      2
    );

    // 3. Lyrical lead coastal melody voice
    const melIdx = song.melodyOffsets[stepInPhrase];
    if (typeof melIdx === 'number') {
      const melFreq = song.melodyScale[melIdx % song.melodyScale.length];
      this.playSynthNote(
        melFreq,
        song.hasGroove ? 0.72 : 1.35,
        song.hasGroove ? 0.17 : 0.15,
        'triangle',
        1850,
        1.5
      );
    }

    // 4. Subtle maritime groove shaker on active gameplay songs
    if (song.hasGroove && stepInBar % 2 === 0) {
      this.playSoftPercTick(stepInBar === 0 || stepInBar === 4);
    }

    this.seqStep = (this.seqStep + 1) % 64;
  }

  private restartSequencer(): void {
    if (typeof window === 'undefined') return;
    if (this.seqTimerId !== null) {
      window.clearInterval(this.seqTimerId);
      this.seqTimerId = null;
    }
    const song = SONGS[this.currentSongKey];
    this.seqTimerId = window.setInterval(() => {
      this.tickSequencer();
    }, song.stepMs);
  }

  public startDrone(mode?: AudioSceneMode): void {
    if (mode) {
      if (mode === 'play' && this.sceneMode !== 'play') {
        this.playSongToggle = (this.playSongToggle + 1) % 2;
        this.currentSongKey = this.playSongToggle === 0 ? 'midnight' : 'squall';
      } else if (mode !== 'play') {
        this.currentSongKey = 'harbor';
      }
      this.sceneMode = mode;
    }
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    if (this.ambienceGain) {
      this.setSceneMode(this.sceneMode);
      return;
    }

    const now = this.ctx.currentTime;
    const masterAmb = this.ctx.createGain();
    const targetLevel = this.sceneMode === 'play' ? 0.38 : 0.28;
    masterAmb.gain.setValueAtTime(0.0001, now);
    masterAmb.gain.exponentialRampToValueAtTime(targetLevel, now + 0.9);
    masterAmb.connect(out);

    const nodes: AudioNode[] = [masterAmb];

    // 1. Soft vocal-formant choir pad ("background voices")
    const formantA = this.ctx.createBiquadFilter();
    formantA.type = 'lowpass';
    formantA.frequency.setValueAtTime(580, now);
    formantA.Q.setValueAtTime(1.5, now);

    const formantB = this.ctx.createBiquadFilter();
    formantB.type = 'bandpass';
    formantB.frequency.setValueAtTime(940, now);
    formantB.Q.setValueAtTime(1.2, now);

    const breathLfo = this.ctx.createOscillator();
    breathLfo.type = 'sine';
    breathLfo.frequency.setValueAtTime(0.18, now);
    const breathDepth = this.ctx.createGain();
    breathDepth.gain.setValueAtTime(125, now);
    breathLfo.connect(breathDepth);
    breathDepth.connect(formantA.frequency);

    const choirGain = this.ctx.createGain();
    choirGain.gain.setValueAtTime(0.72, now);

    const formantMixA = this.ctx.createGain();
    formantMixA.gain.setValueAtTime(0.85, now);
    const formantMixB = this.ctx.createGain();
    formantMixB.gain.setValueAtTime(0.42, now);

    formantA.connect(formantMixA);
    formantB.connect(formantMixB);
    formantMixA.connect(choirGain);
    formantMixB.connect(choirGain);
    choirGain.connect(masterAmb);

    breathLfo.start(now);
    nodes.push(formantA, formantB, breathLfo, breathDepth, choirGain, formantMixA, formantMixB);

    const song = SONGS[this.currentSongKey];
    const initialChord = song.chords[0];
    this.choirOscs = [];
    initialChord.forEach((freq, idx) => {
      if (!this.ctx) return;
      for (const detuneCents of [-5, 5]) {
        const osc = this.ctx.createOscillator();
        osc.type = idx === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.detune.setValueAtTime(detuneCents, now);

        const voiceGain = this.ctx.createGain();
        voiceGain.gain.setValueAtTime(idx === 0 ? 0.34 : 0.22, now);

        osc.connect(voiceGain);
        voiceGain.connect(formantA);
        voiceGain.connect(formantB);
        osc.start(now);

        this.choirOscs.push({ osc, detuneCents, voiceIdx: idx });
        nodes.push(osc, voiceGain);
      }
    });

    // 2. Gentle rolling ocean surf & coastal night breeze
    const surfBuffer = this.getNoiseBuffer();
    if (surfBuffer) {
      const surfSrc = this.ctx.createBufferSource();
      surfSrc.buffer = surfBuffer;
      surfSrc.loop = true;

      const surfFilter = this.ctx.createBiquadFilter();
      surfFilter.type = 'lowpass';
      surfFilter.frequency.setValueAtTime(280, now);
      surfFilter.Q.setValueAtTime(0.65, now);

      const waveLfo = this.ctx.createOscillator();
      waveLfo.type = 'sine';
      waveLfo.frequency.setValueAtTime(0.13, now);

      const lfoDepth = this.ctx.createGain();
      lfoDepth.gain.setValueAtTime(135, now);
      waveLfo.connect(lfoDepth);
      lfoDepth.connect(surfFilter.frequency);

      const surfGain = this.ctx.createGain();
      surfGain.gain.setValueAtTime(0.28, now);

      surfSrc.connect(surfFilter);
      surfFilter.connect(surfGain);
      surfGain.connect(masterAmb);

      surfSrc.start(now);
      waveLfo.start(now);
      nodes.push(surfSrc, surfFilter, waveLfo, lfoDepth, surfGain);
    }

    this.ambienceGain = masterAmb;
    this.ambienceNodes = nodes;
    this.seqStep = 0;

    this.tickSequencer();
    this.restartSequencer();
  }

  public stopDrone(): void {
    if (typeof window !== 'undefined') {
      if (this.seqTimerId !== null) {
        window.clearInterval(this.seqTimerId);
        this.seqTimerId = null;
      }
    }

    if (!this.ctx || !this.ambienceGain) return;
    const now = this.ctx.currentTime;
    const gain = this.ambienceGain;
    const nodes = this.ambienceNodes;

    this.ambienceGain = null;
    this.ambienceNodes = [];
    this.choirOscs = [];

    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
      setTimeout(() => {
        for (const node of nodes) {
          try {
            if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
              (node as AudioScheduledSourceNode).stop();
            }
            node.disconnect();
          } catch {
            // Ignore cleanup errors
          }
        }
      }, 340);
    } catch {
      // Ignore teardown issues
    }
  }

  public playUiClick(accent = false): void {
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = accent ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(accent ? 523.25 : 415.3, now);
    osc.frequency.exponentialRampToValueAtTime(accent ? 783.99 : 311.13, now + 0.065);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(accent ? 0.08 : 0.055, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playRetrySound(): void {
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;

    // Tactile brass relay switch click
    const clickOsc = this.ctx.createOscillator();
    const clickGain = this.ctx.createGain();
    clickOsc.type = 'triangle';
    clickOsc.frequency.setValueAtTime(240, now);
    clickOsc.frequency.exponentialRampToValueAtTime(110, now + 0.045);
    clickGain.gain.setValueAtTime(0.0001, now);
    clickGain.gain.linearRampToValueAtTime(0.11, now + 0.006);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    clickOsc.connect(clickGain);
    clickGain.connect(out);
    clickOsc.start(now);
    clickOsc.stop(now + 0.075);

    // Sweet rising three-note coastal relight chime (E4 -> A4 -> D5)
    const notes = [329.63, 440.0, 587.33];
    notes.forEach((freq, i) => {
      if (!this.ctx) return;
      const start = now + 0.03 + i * 0.07;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.09, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + 0.45);
    });
  }

  public playTurnCreak(angularDeltaRad: number): void {
    if (this.muted || !this.ctx || Math.abs(angularDeltaRad) < 0.04) return;
    const out = this.getOutput();
    if (!out) return;
    const nowMs = performance.now();
    if (nowMs - this.lastCreakAt < 560) return;
    this.lastCreakAt = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(98, now + 0.09);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(210, now);
    filter.Q.setValueAtTime(3.0, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.024, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playShipLit(): void {
    if (this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastLitPingAt < 180) return;
    this.lastLitPingAt = nowMs;

    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(739.99, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.04, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playSaveChime(streak = 1, hasFlare = false): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(14);
      } catch {
        // Ignore unsupported vibration
      }
    }
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const stepLift = Math.min(6, Math.max(0, streak - 1)) * 0.04;
    const baseFreq = 523.25 * Math.pow(2, stepLift / 12);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(hasFlare ? 0.14 : 0.11, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (hasFlare ? 0.85 : 0.68));

    const fundamental = this.ctx.createOscillator();
    fundamental.type = 'sine';
    fundamental.frequency.setValueAtTime(baseFreq, now);

    const overtone = this.ctx.createOscillator();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(baseFreq * 1.5, now);

    const overGain = this.ctx.createGain();
    overGain.gain.setValueAtTime(0.32, now);

    fundamental.connect(gain);
    overtone.connect(overGain);
    overGain.connect(gain);
    gain.connect(out);

    fundamental.start(now);
    overtone.start(now);
    fundamental.stop(now + 0.88);
    overtone.stop(now + 0.88);

    if (hasFlare) {
      const shimmer = this.ctx.createOscillator();
      const shimGain = this.ctx.createGain();
      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(baseFreq * 2, now + 0.07);
      shimGain.gain.setValueAtTime(0.0001, now + 0.07);
      shimGain.gain.linearRampToValueAtTime(0.075, now + 0.09);
      shimGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
      shimmer.connect(shimGain);
      shimGain.connect(out);
      shimmer.start(now + 0.07);
      shimmer.stop(now + 0.68);
    }
  }

  public playCollisionCrash(): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([40, 30, 60]);
      } catch {
        // Ignore
      }
    }
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;

    // 1. Hull splinter / metallic crunch burst
    const buf = this.getNoiseBuffer();
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1050, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.42);
      filter.Q.setValueAtTime(1.4, now);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.28, now + 0.015);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(out);
      src.start(now, 0, 0.5);
    }

    // 2. Double heavy hull impact sub-thuds
    [0, 0.075].forEach((offset, idx) => {
      if (!this.ctx) return;
      const t = now + offset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(idx === 0 ? 132 : 94, t);
      osc.frequency.exponentialRampToValueAtTime(30, t + 0.34);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(320, t);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.24, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);

      osc.connect(lp);
      lp.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.4);
    });

    // 3. Dissonant ship bell clank
    [466.16, 622.25].forEach((freq) => {
      if (!this.ctx) return;
      const bell = this.ctx.createOscillator();
      const bGain = this.ctx.createGain();
      bell.type = 'triangle';
      bell.frequency.setValueAtTime(freq, now + 0.02);
      bell.frequency.exponentialRampToValueAtTime(freq * 0.96, now + 0.45);
      bGain.gain.setValueAtTime(0.0001, now + 0.02);
      bGain.gain.linearRampToValueAtTime(0.085, now + 0.03);
      bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
      bell.connect(bGain);
      bGain.connect(out);
      bell.start(now + 0.02);
      bell.stop(now + 0.54);
    });
  }

  public playCrashThud(reason: CrashReason = 'wrecked'): void {
    if (reason === 'collision') {
      this.playCollisionCrash();
      return;
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(28);
      } catch {
        // Ignore
      }
    }
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;

    // Granite / shoal low thud
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(108, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.32);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.38);

    // Breaking reef splash
    const buf = this.getNoiseBuffer();
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(620, now);
      filter.frequency.exponentialRampToValueAtTime(160, now + 0.35);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.14, now + 0.02);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(out);
      src.start(now, 0.4, 0.38);
    }
  }

  public playSteadyBonus(): void {
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const notes = [440, 659.25, 880];
    notes.forEach((freq, i) => {
      if (!this.ctx) return;
      const start = now + i * 0.075;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.08, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.48);
      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + 0.5);
    });
  }

  public playFocusEngage(): void {
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.18);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playFocusEnd(): void {
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.22);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.27);
  }

  public playHornPulse(): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(20);
      } catch {
        // Ignore
      }
    }
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(320, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);

    const oscA = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(110, now);

    const oscB = this.ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(146.83, now);

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + 1.2);
    oscB.stop(now + 1.2);
  }

  public playBuoyBell(): void {
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

    const oscA = this.ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(659.25, now);

    const oscB = this.ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(1318.5, now);

    const overGain = this.ctx.createGain();
    overGain.gain.setValueAtTime(0.22, now);

    oscA.connect(gain);
    oscB.connect(overGain);
    overGain.connect(gain);
    gain.connect(out);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + 0.68);
    oscB.stop(now + 0.68);
  }

  public playCloseCall(): void {
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

    osc.connect(gain);
    gain.connect(out);

    osc.start(now);
    osc.stop(now + 0.28);
  }

  public playShiftComplete(success: boolean): void {
    if (this.muted) return;
    this.unlock();
    const out = this.getOutput();
    if (!this.ctx || !out) return;

    const now = this.ctx.currentTime;
    const chord = success ? [392, 493.88, 587.33, 783.99] : [146.83, 110];
    chord.forEach((freq, i) => {
      if (!this.ctx) return;
      const t = now + i * (success ? 0.08 : 0.18);
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = success ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.095, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.72);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.75);
    });
  }
}

export const audioEngine = new AudioEngine();
