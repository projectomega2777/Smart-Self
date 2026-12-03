/**
 * Audio chime feedback helper for Voice Billing using the Web Audio API.
 * SSR-safe and safely no-ops when AudioContext or localStorage is unavailable.
 */

const SOUND_ENABLED_KEY = 'kirana_voice_sound_enabled';

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx();
  }
  if (sharedAudioContext.state === 'suspended') {
    sharedAudioContext.resume().catch(() => {});
  }
  return sharedAudioContext;
}

/**
 * Returns whether voice chime feedback is enabled (defaults to `true`).
 */
export function isVoiceSoundEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(SOUND_ENABLED_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

/**
 * Persist whether voice chime feedback is enabled.
 */
export function setVoiceSoundEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOUND_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

function scheduleTone(
  ctx: AudioContext,
  frequency: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(frequency, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + durationSec + 0.01);
}

/**
 * Play a short non-intrusive chime for voice billing feedback.
 * Safely no-ops if sound is muted or Web Audio API is unavailable.
 */
export function playVoiceChime(kind: 'added' | 'warning' | 'error'): void {
  if (typeof window === 'undefined' || !isVoiceSoundEnabled()) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    if (kind === 'added') {
      scheduleTone(ctx, 587.33, 0, 0.09, 0.11, 'sine');
      scheduleTone(ctx, 880, 0.08, 0.13, 0.11, 'sine');
    } else if (kind === 'warning') {
      scheduleTone(ctx, 440, 0, 0.1, 0.1, 'triangle');
      scheduleTone(ctx, 392, 0.11, 0.12, 0.1, 'triangle');
    } else {
      scheduleTone(ctx, 300, 0, 0.12, 0.12, 'sawtooth');
      scheduleTone(ctx, 210, 0.12, 0.16, 0.1, 'sawtooth');
    }
  } catch {
    // Ignore audio playback errors
  }
}
