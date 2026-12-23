"use client";

const SOUND_STORAGE_KEY = "monitora:sound-enabled";
const GENERIC_COOLDOWN_MS = 45;

let soundEnabled = true;
let hydrated = false;
let audioCtx: AudioContext | null = null;
let lastGenericPlayAt = 0;

const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

export function hydrateSoundPreference(): void {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const stored = window.localStorage.getItem(SOUND_STORAGE_KEY);
    if (stored === "false" && soundEnabled) {
      soundEnabled = false;
      notifyListeners();
    } else if (stored === "true" && !soundEnabled) {
      soundEnabled = true;
      notifyListeners();
    }
  } catch {
    // Abaikan jika localStorage tidak tersedia
  }
}

export function subscribeSoundEnabled(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSoundEnabledSnapshot(): boolean {
  return soundEnabled;
}

export function getSoundEnabledServerSnapshot(): boolean {
  return true;
}

export function setSoundEnabled(next: boolean): void {
  if (soundEnabled !== next) {
    soundEnabled = next;
    notifyListeners();
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, String(next));
    } catch {
      // Abaikan jika localStorage tidak tersedia
    }
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audioCtx) {
      audioCtx = new AudioCtor();
    }
    if (audioCtx.state === "suspended") {
      void audioCtx.resume().catch(() => undefined);
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function canPlayGeneric(): boolean {
  const now = performance.now();
  if (now - lastGenericPlayAt < GENERIC_COOLDOWN_MS) return false;
  lastGenericPlayAt = now;
  return true;
}

function playNoiseBurst({
  frequency,
  Q,
  duration,
  volume,
}: {
  frequency: number;
  Q: number;
  duration: number;
  volume: number;
}): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const frameCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
  const buffer = ctx.createBuffer(1, frameCount, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < frameCount; i++) {
    channel[i] = Math.random() * 2 - 1;
  }

  const source = ctx.createBufferSource();
  source.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = frequency;
  filter.Q.value = Q;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(Math.min(volume, 0.8), now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  source.onended = () => {
    source.disconnect();
    filter.disconnect();
    gain.disconnect();
  };

  source.start(now);
  source.stop(now + duration + 0.01);
}

/** Koleksi efek suara sintetis Web Audio API berkarakter Calm & Crisp. */
export const tactileSound = {
  click(): void {
    if (!soundEnabled || !canPlayGeneric()) return;
    playNoiseBurst({
      frequency: 1800,
      Q: 1.8,
      duration: 0.032,
      volume: 0.11,
    });
  },

  tick(): void {
    if (!soundEnabled || !canPlayGeneric()) return;
    playNoiseBurst({
      frequency: 2400,
      Q: 1.5,
      duration: 0.022,
      volume: 0.075,
    });
  },

  toggle(isOn: boolean, options?: {force?: boolean}): void {
    if (!options?.force && !soundEnabled) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const duration = 0.095;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(isOn ? 520 : 680, now);
    osc.frequency.exponentialRampToValueAtTime(isOn ? 680 : 520, now + duration);

    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  },

  success(): void {
    if (!soundEnabled) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const baseFreq = 523;
    const freqs = [baseFreq, Math.round(baseFreq * 1.25)];
    const noteDuration = 0.09;
    const gap = 0.055;

    freqs.forEach((freq, index) => {
      const startTime = now + index * (noteDuration + gap);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, startTime);
      gain.gain.setValueAtTime(0.12, startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + noteDuration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + noteDuration + 0.01);
    });
  },

  error(): void {
    if (!soundEnabled) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const duration = 0.18;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = "triangle";
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + duration);

    filter.type = "lowpass";
    filter.frequency.value = 1200;
    filter.Q.value = 1;

    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  },
};
