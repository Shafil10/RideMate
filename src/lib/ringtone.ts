// A small synthesised ring — no audio asset to ship. Browsers only allow audio
// after a user gesture, so an incoming call that arrives while the app has never
// been tapped may ring silently (the vibration and on-screen call UI still fire).
let ctx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function burst(freqs: number[], durationSec: number) {
  if (!ctx) return;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationSec);
  gain.connect(ctx.destination);
  for (const f of freqs) {
    const osc = ctx.createOscillator();
    osc.frequency.value = f;
    osc.connect(gain);
    osc.start();
    osc.stop(ctx.currentTime + durationSec);
  }
}

// "incoming" is the phone's double-ring; "outgoing" is the softer single ring-back
// the caller hears while waiting.
export function startRingtone(kind: "incoming" | "outgoing") {
  stopRingtone();
  try {
    ctx = new AudioContext();
  } catch {
    return;
  }
  const ring = () => {
    if (kind === "incoming") {
      burst([440, 480], 0.4);
      setTimeout(() => burst([440, 480], 0.4), 550);
      try {
        navigator.vibrate?.([300, 150, 300]);
      } catch {
        // vibration unsupported — ignore
      }
    } else {
      burst([425], 1.0);
    }
  };
  ring();
  timer = setInterval(ring, kind === "incoming" ? 2400 : 3000);
}

export function stopRingtone() {
  if (timer) clearInterval(timer);
  timer = null;
  try {
    navigator.vibrate?.(0);
  } catch {
    // ignore
  }
  ctx?.close().catch(() => {});
  ctx = null;
}
