import { impact } from './native';

// Audio is opt-in for this reader session. Unlock on the user's tap, before
// iOS hands control to a permission prompt. No media file or network request.
export function prepareStampSound(context: AudioContext | null) {
  try {
    const audio = context && context.state !== 'closed' ? context : new AudioContext();
    if (audio.state !== 'running') void audio.resume().catch(() => undefined);
    return audio;
  } catch {
    return null;
  }
}

export function strikeStamp(context: AudioContext | null) {
  if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Native impact() observes the app-wide touch feedback preference.
  void impact().catch(() => undefined);
  if (context?.state !== 'running') return;
  try {
    // A low wooden knock and the short, softer rustle of paper.
    const length = Math.ceil(context.sampleRate * .14);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / context.sampleRate;
      phase += 2 * Math.PI * (98 + 210 * Math.exp(-82 * t)) / context.sampleRate;
      samples[i] = .27 * Math.sin(phase) * Math.exp(-43 * t)
        + .11 * (Math.random() * 2 - 1) * Math.exp(-85 * t);
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.onended = () => source.disconnect();
    source.start();
  } catch {
    // A suspended or interrupted sound output must not affect the stamp.
  }
}
