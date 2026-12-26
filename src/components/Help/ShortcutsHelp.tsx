import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './ShortcutsHelp.module.css';
import modalStyles from '../Toolbar/SaveLoadButtons.module.css';
import { SHORTCUT_GROUPS } from './shortcuts';
import { isModalOpen, ownsKeyboard } from '../../utils/keyboardScope';

/** 단축키와 마우스 동작 목록을 여는 버튼과 창입니다. `?` 키로도 열립니다. */
const ShortcutsHelp: React.FC = () => {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      const openOnKey = (e: KeyboardEvent) => {
        if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
        const target = e.target;
        if (isModalOpen()) return;
        if (target instanceof HTMLElement && (ownsKeyboard(target) || target.isContentEditable
          || target.closest('input:not([type="range"]), textarea, select'))) return;
        e.preventDefault();
        setOpen(true);
      };
      window.addEventListener('keydown', openOnKey);
      return () => window.removeEventListener('keydown', openOnKey);
    }

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    // 창이 열려 있는 동안에는 뒤의 편집 단축키가 듣지 않게 한다.
    const keydown = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') setOpen(false);
      if (e.key === 'Tab') {
        e.preventDefault();
        closeRef.current?.focus();
      }
    };
    window.addEventListener('keydown', keydown, true);
    return () => {
      window.removeEventListener('keydown', keydown, true);
      previous?.focus();
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        className={styles.helpButton}
        aria-label="Keyboard shortcuts"
        title="Keyboard shortcuts and mouse gestures (?)"
        onClick={() => setOpen(true)}
      >
        ?
      </button>
      {open && createPortal(
        <div className={modalStyles.modalOverlay} onClick={() => setOpen(false)}>
          <div
            className={styles.panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className={styles.header}>
              <h2 id="shortcuts-title" className={styles.title}>Shortcuts and gestures</h2>
              <button ref={closeRef} type="button" className={styles.close} aria-label="Close shortcuts" onClick={() => setOpen(false)}>
                ×
              </button>
            </div>
            <div className={styles.groups}>
              {SHORTCUT_GROUPS.map(group => (
                <section key={group.title}>
                  <h3 className={styles.groupTitle}>{group.title}</h3>
                  <dl className={styles.list}>
                    {group.items.map(([keys, action]) => (
                      <div key={keys} className={styles.row}>
                        <dt className={styles.keys}>{keys}</dt>
                        <dd>{action}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
};

export default ShortcutsHelp;
