/**
 * Synthesizes a subtle two-note turn notification chime via WebAudio API.
 * Safe no-op in headless/test environments or when AudioContext is blocked.
 */
export function playTurnChime(): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playNote = (freq: number, startOffset: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.08, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.02);
    };

    playNote(587.33, 0, 0.22); // D5
    playNote(880, 0.12, 0.34); // A5
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 700);
  } catch {
    // ignore audio autoplay restrictions
  }
}

/**
 * Plays a distinct WebAudio alert chime for incoming Reaction or Save/Check Prompts.
 * Safe no-op in headless/test environments or when AudioContext is blocked.
 */
export function playAlertChime(kind: 'reaction' | 'prompt'): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, offset: number, dur: number, vol: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'reaction' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(vol, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.02);
    };

    if (kind === 'reaction') {
      playTone(880, 0, 0.14, 0.1); // A5
      playTone(1108.73, 0.1, 0.22, 0.1); // C#6
    } else {
      playTone(659.25, 0, 0.16, 0.08); // E5
      playTone(987.77, 0.12, 0.28, 0.08); // B5
    }

    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 650);
  } catch {
    // ignore audio autoplay restrictions
  }
}
