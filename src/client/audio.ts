// Synthesized sound effects (Web Audio API, no audio files).
//
// The palette is physical and quiet: filtered noise for knocks and ticks,
// short sine/triangle tones for confirmations. The AudioContext is only
// created after a real user gesture, and every call is a safe no-op when
// audio is unavailable, muted or not yet unlocked.

export type SoundName =
  | 'select'
  | 'place'
  | 'remove'
  | 'invalid'
  | 'limit'
  | 'rotate'
  | 'layer'
  | 'undo'
  | 'reset'
  | 'hint'
  | 'improve'
  | 'wallMatch'
  | 'complete'
  | 'threeStars'
  | 'unlock';

export type AudioPrefs = { enabled: boolean; volume: number; musicEnabled: boolean; musicVolume: number };
export type MusicScene = 'menu' | 'play';

const STORAGE_KEY = 'shadowcraft:audio:v1';
const MAX_VOICES = 8;

/** Minimum spacing per sound (ms) so rapid input never turns into noise. */
const MIN_GAP: Partial<Record<SoundName, number>> = {
  place: 40,
  remove: 40,
  select: 60,
  rotate: 180,
  layer: 70,
  invalid: 150,
  limit: 300,
  improve: 220,
  wallMatch: 400,
  complete: 1500,
  threeStars: 1500,
  unlock: 1500,
};

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let voices = 0;
// Declared before `prefs` so loadPrefs() never reads it uninitialised.
const DEFAULT_PREFS: AudioPrefs = { enabled: true, volume: 0.7, musicEnabled: true, musicVolume: 0.22 };
let prefs: AudioPrefs = loadPrefs();
const lastPlayed = new Map<SoundName, number>();

function loadPrefs(): AudioPrefs {
  const prefs = { ...DEFAULT_PREFS };
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof parsed !== 'object' || parsed === null) return prefs;
    const read = (key: string): unknown => Reflect.get(parsed, key);
    const level = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1;
    const enabled = read('enabled');
    const volume = read('volume');
    const musicEnabled = read('musicEnabled');
    const musicVolume = read('musicVolume');
    if (typeof enabled === 'boolean') prefs.enabled = enabled;
    if (level(volume)) prefs.volume = volume;
    if (typeof musicEnabled === 'boolean') prefs.musicEnabled = musicEnabled;
    if (level(musicVolume)) prefs.musicVolume = musicVolume;
  } catch {
    // Storage may be unavailable inside the Reddit iframe; use defaults.
  }
  return prefs;
}

function savePrefs(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Preference stays for this session only.
  }
}

function applyGain(): void {
  if (!ctx || !master) return;
  const target = prefs.enabled ? prefs.volume * 0.9 : 0;
  master.gain.cancelScheduledValues(ctx.currentTime);
  master.gain.setTargetAtTime(target, ctx.currentTime, 0.015);
}

/** Creates or resumes the context; only ever called from a user gesture. */
function unlock(): void {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    return;
  }
  if (typeof AudioContext !== 'function') return;
  try {
    ctx = new AudioContext();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = prefs.enabled ? prefs.volume * 0.9 : 0;
    master.connect(compressor);
    compressor.connect(ctx.destination);
    const length = Math.floor(ctx.sampleRate * 0.4);
    noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    setupMusic(ctx);
  } catch (error) {
    console.warn('Audio unavailable:', error);
    ctx = null;
    master = null;
  }
}

/** Arms audio on the first real interaction (browser autoplay rules). */
export function initAudio(): void {
  const gesture = (): void => unlock();
  window.addEventListener('pointerdown', gesture, { capture: true, passive: true });
  window.addEventListener('keydown', gesture, { capture: true, passive: true });
}

// ---------------------------------------------------------------------------
// Ambient music: an original generative piece, synthesized live
// ---------------------------------------------------------------------------
//
// Four slow chords (Cmaj9, Am9, Fmaj7#11, G6sus) of detuned sine/triangle
// pads through a gently breathing low-pass filter, with sparse pentatonic
// glints and a soft echo. Long attacks and releases overlap between chords,
// so the 36-second cycle loops without a seam. Music has its own bus straight
// to the output, separate from the effects bus and its compressor.

const CHORD_SECONDS = 9;
const CHORDS: number[][] = [
  [130.81, 196.0, 329.63, 493.88],
  [110.0, 164.81, 261.63, 392.0],
  [87.31, 130.81, 220.0, 329.63],
  [98.0, 146.83, 220.0, 293.66],
];
/** [offset in seconds, frequency] — identical every cycle. */
const GLINTS: [number, number][][] = [
  [[2.5, 659.25], [6.2, 783.99]],
  [[4.0, 523.25]],
  [[1.8, 880.0], [5.6, 659.25]],
  [[3.4, 587.33]],
];

let musicBus: GainNode | null = null;
let musicInput: BiquadFilterNode | null = null;
let musicEcho: GainNode | null = null;
let musicTimer: number | null = null;
let nextChordAt = 0;
let chordIndex = 0;
let musicScene: MusicScene = 'menu';
let duckUntil = 0;

function setupMusic(audio: AudioContext): void {
  musicBus = audio.createGain();
  musicBus.gain.value = 0;
  musicBus.connect(audio.destination);

  // Warm, slowly breathing low-pass shared by every pad voice.
  musicInput = audio.createBiquadFilter();
  musicInput.type = 'lowpass';
  musicInput.frequency.value = 1300;
  musicInput.Q.value = 0.4;
  const lfo = audio.createOscillator();
  const depth = audio.createGain();
  lfo.frequency.value = 0.045;
  depth.gain.value = 380;
  lfo.connect(depth);
  depth.connect(musicInput.frequency);
  lfo.start();
  musicInput.connect(musicBus);

  // Soft echo for the glints.
  const delay = audio.createDelay(2);
  delay.delayTime.value = 0.48;
  const feedback = audio.createGain();
  feedback.gain.value = 0.32;
  const tone = audio.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 2200;
  musicEcho = audio.createGain();
  musicEcho.gain.value = 0.5;
  musicEcho.connect(delay);
  delay.connect(tone);
  tone.connect(feedback);
  feedback.connect(delay);
  tone.connect(musicBus);

  document.addEventListener('visibilitychange', () => applyMusicGain(document.hidden ? 0.3 : 1.5));
  if (prefs.musicEnabled) startMusic();
}

function musicTarget(): number {
  if (!prefs.musicEnabled || document.hidden) return 0;
  const scene = musicScene === 'play' ? 0.7 : 1;
  const duck = performance.now() < duckUntil ? 0.35 : 1;
  return prefs.musicVolume * scene * duck;
}

/** Smoothly moves the music level; `seconds` is the approximate fade time. */
function applyMusicGain(seconds = 1.2): void {
  if (!ctx || !musicBus) return;
  musicBus.gain.cancelScheduledValues(ctx.currentTime);
  musicBus.gain.setTargetAtTime(musicTarget(), ctx.currentTime, seconds / 3);
}

function pad(frequency: number, start: number, level: number): void {
  if (!ctx || !musicInput) return;
  const end = start + CHORD_SECONDS + 1;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(level, start + 2.8);
  env.gain.setValueAtTime(level, end);
  env.gain.linearRampToValueAtTime(0.0001, end + 3.5);
  env.connect(musicInput);
  // Two slightly detuned voices give the pad its slow shimmer.
  const voices: { type: OscillatorType; detune: number }[] = [
    { type: 'sine', detune: -5 },
    { type: 'triangle', detune: 6 },
  ];
  for (const voice of voices) {
    const osc = ctx.createOscillator();
    osc.type = voice.type;
    osc.frequency.value = frequency;
    osc.detune.value = voice.detune;
    osc.connect(env);
    osc.start(start);
    osc.stop(end + 3.6);
  }
}

function glint(frequency: number, start: number): void {
  if (!ctx || !musicInput || !musicEcho) return;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.frequency.value = frequency;
  env.gain.setValueAtTime(0.0001, start);
  env.gain.exponentialRampToValueAtTime(0.045, start + 0.03);
  env.gain.exponentialRampToValueAtTime(0.0001, start + 2.4);
  osc.connect(env);
  env.connect(musicInput);
  env.connect(musicEcho);
  osc.start(start);
  osc.stop(start + 2.5);
}

function scheduleMusic(): void {
  if (!ctx || ctx.state !== 'running') return;
  if (nextChordAt < ctx.currentTime) nextChordAt = ctx.currentTime + 0.1;
  while (nextChordAt < ctx.currentTime + 2.5) {
    const notes = CHORDS[chordIndex] ?? [];
    notes.forEach((f, i) => pad(f, nextChordAt, i === 0 ? 0.07 : 0.045));
    for (const [offset, f] of GLINTS[chordIndex] ?? []) glint(f, nextChordAt + offset);
    const log: unknown = Reflect.get(window, '__scAudioLog');
    if (Array.isArray(log)) log.push(`music:${chordIndex}`);
    nextChordAt += CHORD_SECONDS;
    chordIndex = (chordIndex + 1) % CHORDS.length;
  }
}

function startMusic(): void {
  if (!ctx || musicTimer !== null) return;
  nextChordAt = ctx.currentTime + 0.1;
  scheduleMusic();
  musicTimer = window.setInterval(scheduleMusic, 500);
  applyMusicGain(2.5);
}

function stopMusic(): void {
  applyMusicGain(0.8);
  if (musicTimer !== null) window.clearInterval(musicTimer);
  musicTimer = null;
}

export function setMusicEnabled(enabled: boolean): void {
  prefs = { ...prefs, musicEnabled: enabled };
  savePrefs();
  if (enabled) startMusic();
  else stopMusic();
}

export function setMusicVolume(volume: number): void {
  prefs = { ...prefs, musicVolume: Math.min(1, Math.max(0, volume)) };
  savePrefs();
  applyMusicGain(0.3);
}

/** Music sits slightly lower during play; the change is a slow fade, never a restart. */
export function setMusicScene(scene: MusicScene): void {
  if (scene === musicScene) return;
  musicScene = scene;
  applyMusicGain(1.8);
}

export function getAudioPrefs(): AudioPrefs {
  return { ...prefs };
}

export function setSoundEnabled(enabled: boolean): void {
  prefs = { ...prefs, enabled };
  applyGain();
  savePrefs();
}

export function setVolume(volume: number): void {
  prefs = { ...prefs, volume: Math.min(1, Math.max(0, volume)) };
  applyGain();
  savePrefs();
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

type ToneOptions = {
  delay?: number;
  type?: OscillatorType;
  attack?: number;
  decay: number;
  gain: number;
  glideTo?: number;
};

function tone(frequency: number, options: ToneOptions): number {
  if (!ctx || !master) return 0;
  const start = ctx.currentTime + (options.delay ?? 0);
  const attack = options.attack ?? 0.004;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = options.type ?? 'sine';
  osc.frequency.setValueAtTime(frequency, start);
  if (options.glideTo) osc.frequency.exponentialRampToValueAtTime(options.glideTo, start + options.decay);
  env.gain.setValueAtTime(0.0001, start);
  env.gain.exponentialRampToValueAtTime(options.gain, start + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, start + attack + options.decay);
  osc.connect(env);
  env.connect(master);
  osc.start(start);
  osc.stop(start + attack + options.decay + 0.02);
  return (options.delay ?? 0) + attack + options.decay;
}

type NoiseOptions = {
  delay?: number;
  filter: BiquadFilterType;
  frequency: number;
  q?: number;
  decay: number;
  gain: number;
};

function burst(options: NoiseOptions): number {
  if (!ctx || !master || !noise) return 0;
  const start = ctx.currentTime + (options.delay ?? 0);
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = options.filter;
  filter.frequency.value = options.frequency;
  filter.Q.value = options.q ?? 1;
  const env = ctx.createGain();
  env.gain.setValueAtTime(options.gain, start);
  env.gain.exponentialRampToValueAtTime(0.0001, start + options.decay);
  source.connect(filter);
  filter.connect(env);
  env.connect(master);
  source.start(start);
  source.stop(start + options.decay + 0.02);
  return (options.delay ?? 0) + options.decay;
}

// ---------------------------------------------------------------------------
// Sound recipes: wood, stone and soft chimes
// ---------------------------------------------------------------------------

const RECIPES: Record<SoundName, () => number> = {
  // A small knock: block set down on the floor or another block.
  place: () =>
    Math.max(
      burst({ filter: 'bandpass', frequency: 1700, q: 1.3, decay: 0.05, gain: 0.32 }),
      tone(190, { type: 'triangle', decay: 0.09, gain: 0.3, glideTo: 125 })
    ),
  // Lighter and higher: block lifted away.
  remove: () =>
    Math.max(
      burst({ filter: 'bandpass', frequency: 2600, q: 1.5, decay: 0.04, gain: 0.22 }),
      tone(330, { decay: 0.06, gain: 0.14, glideTo: 230 })
    ),
  // Tool switch: a dry click.
  select: () => burst({ filter: 'highpass', frequency: 3200, decay: 0.022, gain: 0.16 }),
  // Nowhere to put it: two dull thuds.
  invalid: () =>
    Math.max(tone(118, { decay: 0.07, gain: 0.22 }), tone(104, { delay: 0.075, decay: 0.08, gain: 0.18 })),
  // Block limit: a heavier stone clunk.
  limit: () =>
    Math.max(
      burst({ filter: 'lowpass', frequency: 650, decay: 0.12, gain: 0.34 }),
      tone(88, { decay: 0.15, gain: 0.28 })
    ),
  // Camera detent: a tiny mechanical tick.
  rotate: () => burst({ filter: 'bandpass', frequency: 4200, q: 6, decay: 0.016, gain: 0.13 }),
  // Layer step: two ticks, like a ratchet.
  layer: () =>
    Math.max(
      burst({ filter: 'bandpass', frequency: 2300, q: 4, decay: 0.018, gain: 0.14 }),
      burst({ delay: 0.035, filter: 'bandpass', frequency: 2900, q: 4, decay: 0.018, gain: 0.11 })
    ),
  // Undo: a soft reversed tap.
  undo: () =>
    Math.max(
      tone(240, { attack: 0.02, decay: 0.07, gain: 0.12, glideTo: 190 }),
      burst({ filter: 'bandpass', frequency: 1400, decay: 0.03, gain: 0.08 })
    ),
  // Reset: three taps settling downward.
  reset: () =>
    Math.max(
      burst({ filter: 'bandpass', frequency: 1900, q: 2, decay: 0.035, gain: 0.16 }),
      burst({ delay: 0.06, filter: 'bandpass', frequency: 1500, q: 2, decay: 0.035, gain: 0.14 }),
      burst({ delay: 0.12, filter: 'bandpass', frequency: 1150, q: 2, decay: 0.05, gain: 0.12 })
    ),
  // Hint: a quiet glassy ping.
  hint: () =>
    Math.max(tone(880, { decay: 0.35, gain: 0.06 }), tone(1320, { delay: 0.01, decay: 0.25, gain: 0.025 })),
  // A shadow got closer to its target: barely there.
  improve: () => tone(520, { decay: 0.12, gain: 0.04 }),
  // One wall matches exactly: a soft fifth.
  wallMatch: () =>
    Math.max(tone(523.25, { decay: 0.4, gain: 0.06 }), tone(783.99, { delay: 0.07, decay: 0.45, gain: 0.05 })),
  // Both walls match: a warm, staggered chord over a low settle.
  complete: () =>
    Math.max(
      tone(130.8, { type: 'triangle', decay: 0.5, gain: 0.12 }),
      ...[261.63, 329.63, 392.0, 523.25].map((f, i) =>
        tone(f, { delay: 0.05 + i * 0.06, type: 'triangle', attack: 0.012, decay: 1.1, gain: 0.05 })
      )
    ),
  // Three stars: taps timed to the star animation (0, 0.14, 0.28 s).
  threeStars: () =>
    Math.max(
      ...[392.0, 493.88, 587.33].map((f, i) => tone(f, { delay: i * 0.14, decay: 0.22, gain: 0.06 })),
      tone(783.99, { delay: 0.42, decay: 0.6, gain: 0.04 })
    ),
  // Next level unlocked: a latch, then a small tone.
  unlock: () =>
    Math.max(
      burst({ filter: 'bandpass', frequency: 900, q: 1.2, decay: 0.06, gain: 0.2 }),
      tone(659.25, { delay: 0.06, decay: 0.28, gain: 0.045 })
    ),
};

/** Plays a named effect, respecting mute, spacing and the voice cap. */
export function playSound(name: SoundName, delayMs = 0): void {
  if (delayMs > 0) {
    window.setTimeout(() => playSound(name), delayMs);
    return;
  }
  if (!ctx || !master || !prefs.enabled || prefs.volume <= 0 || ctx.state !== 'running') return;
  const now = performance.now();
  const gap = MIN_GAP[name] ?? 50;
  if (now - (lastPlayed.get(name) ?? -Infinity) < gap || voices >= MAX_VOICES) return;
  lastPlayed.set(name, now);
  if (name === 'complete' || name === 'threeStars') {
    duckUntil = now + 2400;
    applyMusicGain(0.3);
    window.setTimeout(() => applyMusicGain(2), 2450);
  }
  try {
    const duration = RECIPES[name]();
    voices++;
    window.setTimeout(() => (voices = Math.max(0, voices - 1)), duration * 1000 + 50);
    // Opt-in test hook: only records when a test has set window.__scAudioLog.
    const log: unknown = Reflect.get(window, '__scAudioLog');
    if (Array.isArray(log)) log.push(name);
  } catch {
    // Never let audio break gameplay.
  }
}
