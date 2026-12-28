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
