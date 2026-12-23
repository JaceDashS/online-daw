export type AudioVoice = {
  sources: AudioScheduledSourceNode[];
  interrupt: GainNode;
  start: number;
  end: number;
  interrupted?: boolean;
  trackId?: string;
  finish?: () => void;
};

/** Keep a group connected until its last source ends. The returned cleanup is idempotent. */
export function trackVoice(voices: Set<AudioVoice>, voice: AudioVoice, onFinished?: () => void): () => void {
  voices.add(voice);
  const finish = () => {
    if (!voices.delete(voice)) return;
    voice.interrupt.disconnect();
    onFinished?.();
  };
  voice.finish = finish;
  let remaining = voice.sources.length;
  for (const source of voice.sources) {
    source.onended = () => {
      remaining -= 1;
      if (remaining === 0) finish();
    };
  }
  return finish;
}

/** Cancel future starts immediately and fade sounding groups on the audio clock. */
export function interruptVoice(voice: AudioVoice, now: number): void {
  if (voice.interrupted || voice.end <= now) return;
  voice.interrupted = true;
  if (voice.start < now) {
    voice.end = Math.min(now + 0.005, voice.end);
    voice.interrupt.gain.setValueAtTime(1, now);
    voice.interrupt.gain.linearRampToValueAtTime(0, voice.end);
  } else {
    voice.end = now;
  }
  for (const source of voice.sources) {
    try {
      source.stop(voice.end);
    } catch {
      // Continue stopping the group if this source has already ended.
    }
  }
}
