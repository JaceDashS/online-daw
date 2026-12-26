export type AudioVoice = {
  sources: AudioScheduledSourceNode[];
  interrupt: GainNode;
  start: number;
  end: number;
  interrupted?: boolean;
  trackId?: string;
  /** 건반을 누르고 있는 음. 예약한 길이가 없으므로 반복 끝에서 끊지 않는다. */
  live?: boolean;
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

/**
 * Fade a sounding group at a later time. The voice stays interruptible, so Stop or Pause
 * before that time still silences it at once.
 */
export function releaseVoiceAt(voice: AudioVoice, time: number): void {
  if (voice.interrupted || voice.end <= time) return;
  voice.end = Math.min(time + 0.005, voice.end);
  voice.interrupt.gain.setValueAtTime(1, time);
  voice.interrupt.gain.linearRampToValueAtTime(0, voice.end);
  for (const source of voice.sources) {
    try {
      source.stop(voice.end);
    } catch {
      // Continue stopping the group if this source has already ended.
    }
  }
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
