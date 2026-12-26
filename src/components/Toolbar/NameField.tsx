import React, { useState } from 'react';
import styles from './CollaborationButtons.module.css';
import { DISPLAY_NAME_LIMIT, setDisplayName } from '../../utils/displayName';
import { useDisplayName } from '../../hooks/usePresence';

interface NameFieldProps {
  className: string;
  /** 비워 두었을 때 다른 사람에게 보이는 이름 */
  fallback?: string;
  onFocus?: () => void;
}

const NameField: React.FC<NameFieldProps> = ({ className, fallback = 'Optional', onFocus }) => {
  const saved = useDisplayName();
  // 저장하는 값은 앞뒤 공백을 지우므로, 입력 중인 글자는 따로 둡니다.
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <label className={`${styles.nameField} ${className}`}>
      Your name
      <input
        type="text"
        value={draft ?? saved}
        placeholder={fallback}
        autoComplete="off"
        onFocus={onFocus}
        onChange={(event) => {
          // 앞 공백을 지운 뒤에 길이를 잘라, 붙여넣은 이름이 공백만큼 짧아지지 않게 합니다.
          const next = Array.from(event.target.value.trimStart()).slice(0, DISPLAY_NAME_LIMIT).join('');
          setDraft(next);
          setDisplayName(next);
        }}
        onBlur={() => setDraft(null)}
      />
    </label>
  );
};

export default NameField;
