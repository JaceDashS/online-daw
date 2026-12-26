import { ownsKeyboard } from '../../utils/keyboardScope';

export function handleTransportKey(event: KeyboardEvent, togglePlayback: () => void): void {
  if (event.code !== 'Space' && event.key !== ' ' && event.key !== 'Spacebar') return;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (ownsKeyboard(target)) return;
  // 모달 대화상자의 버튼에서 누른 Space는 그 버튼의 것이다.
  if (target.closest?.('[aria-modal="true"]')) return;
  const slider = target instanceof HTMLInputElement && target.type === 'range';
  if (!slider && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
  event.preventDefault();
  if (slider || target.tagName === 'BUTTON' || target.tagName === 'SELECT') event.stopPropagation();
  if (slider) event.stopImmediatePropagation();
  togglePlayback();
}
