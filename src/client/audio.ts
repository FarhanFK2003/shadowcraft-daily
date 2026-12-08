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

export type AudioPrefs = { enabled: boolean; volume: number };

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
let prefs: AudioPrefs = loadPrefs();
const lastPlayed = new Map<SoundName, number>();

function loadPrefs(): AudioPrefs {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (typeof parsed === 'object' && parsed !== null && 'enabled' in parsed && 'volume' in parsed) {
      const { enabled, volume } = parsed;
      if (typeof enabled === 'boolean' && typeof volume === 'number' && volume >= 0 && volume <= 1) {
        return { enabled, volume };
      }
    }
  } catch {
    // Storage may be unavailable inside the Reddit iframe; use defaults.
  }
  return { enabled: true, volume: 0.7 };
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
  } catch {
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
