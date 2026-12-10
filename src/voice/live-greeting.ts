/** Startup preferences are one-shot; internal lifecycle events never start a new social interaction. */
export const LIVE_CONTINUATION_POLICY = `Conversation continuity: The configured greeting applies only to the opening of this voice conversation. Backend worker renewals, checkpoints, context refreshes, canvas actions and brief pauses do not mean the participant left or a new conversation began. Continue the latest topic, pending question or agreed task. A short acknowledgment such as "okay" is not a return or a request to restart. Do not spontaneously repeat a welcome, introduce yourself again, ask how the participant is doing again, or imply that they went away. Greet again only when the participant explicitly asks for it, directly or through an instructed script step, or explicitly says they have returned. If you are unsure what a short reply refers to, ask one concise question about the current discussion. Do not invent an audio hiccup, reconnection or lost connection to explain your behavior; mention a technical interruption only when the application has confirmed it.`;

/** Claim startup once even if readiness is replayed or a checkpoint is restored. */
export class LiveGreetingGate {
  private claimed = false;
  constructor(
    private diagnostic: (
      stage:
        | "greeting_trigger_claimed"
        | "greeting_trigger_suppressed"
        | "greeting_state_restored",
      greeted: boolean,
    ) => void,
  ) {}
  claim(
    event: { type: string; client_event_id?: unknown },
    ready: boolean,
    stopping: boolean,
  ) {
    if (
      event.type !== "session.input_audio.unmuted" ||
      typeof event.client_event_id !== "string" ||
      !event.client_event_id.startsWith("voice-ready-") ||
      !ready ||
      stopping
    )
      return false;
    if (this.claimed) {
      this.diagnostic("greeting_trigger_suppressed", true);
      return false;
    }
    this.claimed = true;
    this.diagnostic("greeting_trigger_claimed", true);
    return true;
  }
  exportWorkerState() {
    return this.claimed;
  }
  restoreWorkerState(greeted: boolean) {
    this.claimed ||= greeted;
    this.diagnostic("greeting_state_restored", this.claimed);
  }
}
