class SoundBoard {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType = "sine",
    gainPeak = 0.14,
    delaySec = 0,
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  playCountdownBeep(isGo = false) {
    this.playTone(isGo ? 880 : 523.25, isGo ? 0.25 : 0.14, "triangle", 0.18);
  }

  playTimerTick() {
    this.playTone(660, 0.08, "sine", 0.09);
  }

  playRevealChime() {
    this.playTone(523.25, 0.14, "triangle", 0.15, 0);
    this.playTone(659.25, 0.16, "triangle", 0.15, 0.1);
    this.playTone(783.99, 0.28, "triangle", 0.16, 0.2);
  }

  playPodiumFanfare() {
    this.playTone(523.25, 0.15, "triangle", 0.16, 0);
    this.playTone(659.25, 0.15, "triangle", 0.16, 0.14);
    this.playTone(783.99, 0.15, "triangle", 0.16, 0.28);
    this.playTone(1046.5, 0.45, "triangle", 0.2, 0.42);
  }
}

export const soundBoard = new SoundBoard();
