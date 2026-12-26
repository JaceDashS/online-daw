/** 이 속성이 붙은 영역 안에서 누른 키는 앱 단축키가 가로채지 않습니다. */
export const OWN_KEYBOARD_ATTRIBUTE = 'data-own-keyboard';

export const ownsKeyboard = (target: HTMLElement): boolean =>
  Boolean(target.closest?.(`[${OWN_KEYBOARD_ATTRIBUTE}]`));

/** 모달 대화상자가 열려 있으면 포커스가 어디에 있든 화면 뒤의 단축키는 듣지 않습니다. */
export const isModalOpen = (): boolean => Boolean(document.querySelector('[aria-modal="true"]'));
