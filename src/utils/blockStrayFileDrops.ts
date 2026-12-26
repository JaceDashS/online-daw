/**
 * 받는 곳이 없는 자리에 파일을 놓으면 브라우저가 그 파일을 열며 앱을 떠납니다. 창 전체에서 막습니다.
 * 먼저 처리한 곳(어레인지)은 기본 동작을 이미 막았으므로 건드리지 않습니다.
 */
export function blockStrayFileDrops(target: Window = window): void {
  const block = (event: DragEvent) => {
    if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return;
    // 파일 입력 칸은 놓은 파일을 스스로 받습니다.
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'none';
  };
  target.addEventListener('dragover', block);
  target.addEventListener('drop', block);
}
