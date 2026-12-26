import React, { useRef } from 'react';
import styles from './InspectorTabs.module.css';
import { useUIState, type InspectorTab } from '../../store/uiStore';
import { OWN_KEYBOARD_ATTRIBUTE } from '../../utils/keyboardScope';

const TABS: Array<{ id: InspectorTab; label: string }> = [
  { id: 'effects', label: 'Effects' },
  { id: 'todo', label: 'Todo' },
];
const ownKeyboard = { [OWN_KEYBOARD_ATTRIBUTE]: true };

/** 두 패널을 모두 둔 채 숨겨서, 탭을 오가도 Todo의 필터와 입력 중인 글이 남습니다. */
const InspectorTabs: React.FC<Record<InspectorTab, React.ReactNode>> = (panels) => {
  const { inspectorTab, setInspectorTab } = useUIState();
  const buttons = useRef(new Map<InspectorTab, HTMLButtonElement>());

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const index = TABS.findIndex(tab => tab.id === inspectorTab);
    const next = event.key === 'ArrowRight' ? index + 1
      : event.key === 'ArrowLeft' ? index - 1
        : event.key === 'Home' ? 0
          : event.key === 'End' ? TABS.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const { id } = TABS[(next + TABS.length) % TABS.length];
    setInspectorTab(id);
    buttons.current.get(id)?.focus();
  };

  return (
    <>
      <div role="tablist" aria-label="Inspector" className={styles.tabList} onKeyDown={handleKeyDown} {...ownKeyboard}>
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            ref={element => { if (element) buttons.current.set(id, element); }}
            type="button"
            role="tab"
            id={`inspector-tab-${id}`}
            aria-selected={inspectorTab === id}
            aria-controls={`inspector-panel-${id}`}
            tabIndex={inspectorTab === id ? 0 : -1}
            className={styles.tab}
            onClick={() => setInspectorTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {TABS.map(({ id }) => (
        <div
          key={id}
          role="tabpanel"
          id={`inspector-panel-${id}`}
          aria-labelledby={`inspector-tab-${id}`}
          className={styles.panel}
          hidden={inspectorTab !== id}
          // Effects 패널의 단축키 동작은 그대로 둡니다.
          {...(id === 'todo' ? ownKeyboard : {})}
        >
          {panels[id]}
        </div>
      ))}
    </>
  );
};

export default InspectorTabs;
