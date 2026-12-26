/** 설정 창은 File 메뉴, MIDI 메뉴, 버퍼 안내에서 함께 엽니다. */
let open = false;
const listeners = new Set<() => void>();
const midiMenuListeners = new Set<() => void>();

export const isAudioSettingsOpen = () => open;

export function setAudioSettingsOpen(value: boolean): void {
  if (open === value) return;
  open = value;
  listeners.forEach(listener => listener());
}

export function subscribeAudioSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** MIDI 장치 선택은 MIDI 메뉴 한 곳에만 있어, 설정 창은 그 메뉴를 열어 달라고 알립니다. */
export function requestMidiMenu(): void {
  setAudioSettingsOpen(false);
  midiMenuListeners.forEach(listener => listener());
}

export function subscribeMidiMenuRequest(listener: () => void): () => void {
  midiMenuListeners.add(listener);
  return () => midiMenuListeners.delete(listener);
}
