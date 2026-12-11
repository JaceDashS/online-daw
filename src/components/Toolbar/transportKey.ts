export function handleTransportKey(event: KeyboardEvent, togglePlayback: () => void): void {
  if (event.code !== 'Space' && event.key !== ' ' && event.key !== 'Spacebar') return;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const slider = target instanceof HTMLInputElement && target.type === 'range';
  if (!slider && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
  event.preventDefault();
  if (slider || target.tagName === 'BUTTON' || target.tagName === 'SELECT') event.stopPropagation();
  if (slider) event.stopImmediatePropagation();
  togglePlayback();
}
