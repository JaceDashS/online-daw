import React, { useEffect, useState } from 'react';
import styles from './CollaborationButtons.module.css';
import { showError } from '../../utils/toastStore';

interface CopyButtonProps {
  label: string;
  value: string;
  title: string;
  /** 클립보드를 쓸 수 없을 때 직접 복사할 값을 보여주도록 알립니다. */
  onRefused: (value: string) => void;
}

const CopyButton: React.FC<CopyButtonProps> = ({ label, value, title, onRefused }) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      // 보안 연결이 아닌 주소에는 navigator.clipboard가 없습니다.
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      showError('Could not copy. Select the text in the room panel and copy it yourself.');
      onRefused(value);
    }
  };

  return (
    <button type="button" className={styles.copyButton} title={title} onClick={copy}>
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
};

export default CopyButton;
