import { useCallback, useEffect, useRef, useState } from 'react';
import type { FocusEvent, MouseEvent as ReactMouseEvent } from 'react';
import { OWN_KEYBOARD_ATTRIBUTE } from '../utils/keyboardScope';

type MenuState = 'closed' | 'hover' | 'pinned';

/**
 * 호버로도 클릭으로도 열리는 툴바 메뉴의 상태입니다.
 * 클릭(터치, Enter, Space 포함)은 메뉴를 고정하고, 고정된 메뉴는 다시 클릭하거나
 * Escape, 바깥 클릭, 포커스 이탈로만 닫힙니다.
 */
export function useHoverMenu() {
  const [state, setState] = useState<MenuState>('closed');
  const ref = useRef<HTMLDivElement>(null);
  const open = state !== 'closed';
  const close = useCallback(() => setState('closed'), []);
  /** 메뉴 안에서 글자를 입력하는 동안 포인터가 벗어나도 닫히지 않게 합니다. */
  const pin = useCallback(() => setState('pinned'), []);

  useEffect(() => {
    if (!open) return;
    const clickOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (ref.current?.contains(document.activeElement)) ref.current.querySelector('button')?.focus();
      close();
    };
    document.addEventListener('pointerdown', clickOutside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', clickOutside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open, close]);

  return {
    open,
    close,
    pin,
    containerProps: {
      ref,
      // 메뉴에 포커스가 있는 동안 Enter와 Space는 누른 버튼의 것이다.
      [OWN_KEYBOARD_ATTRIBUTE]: true,
      onMouseEnter: () => setState(current => current === 'closed' ? 'hover' : current),
      onMouseLeave: () => setState(current => current === 'hover' ? 'closed' : current),
      onBlur: (event: FocusEvent) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) close();
      },
    },
    buttonProps: {
      'aria-haspopup': 'menu' as const,
      'aria-expanded': open,
      onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
        // 마우스와 터치로 누른 버튼에는 포커스를 남기지 않아, 이어서 누르는 단축키가 그대로 듣는다.
        if (event.detail > 0) event.currentTarget.blur();
        setState(current => current === 'pinned' ? 'closed' : 'pinned');
      },
    },
  };
}
