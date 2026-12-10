/** Local-only, soft digital telephone ring. Never connected to microphone/provider streams. */
export class ConnectionRingback {
  private context?: AudioContext;
  private timer?: ReturnType<typeof setInterval>;
  private nodes = new Set<OscillatorNode>();
  start() {
    if (this.context || typeof window === "undefined" || !window.AudioContext)
      return;
    try {
      const context = new AudioContext();
      this.context = context;
      // Called from the user's start gesture, including before async preflight.
      void context
        .resume()
        .then(() => {
          if (this.context !== context) return;
          const pulse = () => {
            if (this.context !== context) return;
            try {
              for (const offset of [0, 0.7]) {
                const at = context.currentTime + offset;
                for (const frequency of [440, 480]) {
                  const oscillator = context.createOscillator();
                  const envelope = context.createGain();
                  oscillator.type = "sine";
                  oscillator.frequency.value = frequency;
                  envelope.gain.setValueAtTime(0, at);
                  envelope.gain.linearRampToValueAtTime(0.018, at + 0.06);
                  // Rounded 20 Hz flutter gives the paired tones a telephone
                  // character without a sharp, buzzy waveform.
                  for (let beat = 0; beat < 9; beat++) {
                    const edge = at + 0.075 + beat * 0.05;
                    envelope.gain.linearRampToValueAtTime(0.008, edge);
                    envelope.gain.linearRampToValueAtTime(0.018, edge + 0.025);
                  }
                  envelope.gain.linearRampToValueAtTime(0, at + 0.55);
                  oscillator.connect(envelope);
                  envelope.connect(context.destination);
                  this.nodes.add(oscillator);
                  oscillator.onended = () => {
                    this.nodes.delete(oscillator);
                    oscillator.disconnect();
                    envelope.disconnect();
                  };
                  oscillator.start(at);
                  oscillator.stop(at + 0.56);
                }
              }
            } catch {
              this.stop();
            }
          };
          pulse();
          if (this.context === context) this.timer = setInterval(pulse, 3600);
        })
        .catch(() => {
          if (this.context === context) this.stop();
        });
    } catch {
      this.stop();
    }
  }
  stop() {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    const context = this.context;
    this.context = undefined;
    for (const oscillator of this.nodes) {
      try {
        oscillator.stop();
        oscillator.disconnect();
      } catch {}
    }
    this.nodes.clear();
    if (context) {
      try {
        void context.close().catch(() => {});
      } catch {}
    }
  }
}
