/** 저장하지 않은 소리를 잃는 일을 하기 전에 묻습니다. 창은 SoundLossDialog가 그립니다. */
import { hasUnsavedSounds } from './soundStore';

let answer: ((proceed: boolean) => void) | null = null;
const listeners = new Set<() => void>();
const publish = () => listeners.forEach(listener => listener());

export const subscribeSoundLoss = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const isAskingSoundLoss = () => answer !== null;

export function answerSoundLoss(proceed: boolean): void {
  const resolve = answer;
  answer = null;
  publish();
  resolve?.(proceed);
}

/** 잃을 것이 없으면 바로 true */
export function confirmSoundLoss(): Promise<boolean> {
  if (!hasUnsavedSounds()) return Promise.resolve(true);
  // 먼저 물은 일은 취소합니다.
  answer?.(false);
  return new Promise(resolve => {
    answer = resolve;
    publish();
  });
}
