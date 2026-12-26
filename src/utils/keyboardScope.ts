/** 이 속성이 붙은 영역 안에서 누른 키는 앱 단축키가 가로채지 않습니다. */
export const OWN_KEYBOARD_ATTRIBUTE = 'data-own-keyboard';

export const ownsKeyboard = (target: HTMLElement): boolean =>
  Boolean(target.closest?.(`[${OWN_KEYBOARD_ATTRIBUTE}]`));
