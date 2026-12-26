import React, { useState, useRef, useEffect } from 'react';
import styles from './BpmControl.module.css';
import { useNonPassiveWheel } from '../../hooks/useNonPassiveWheel';

interface BpmControlProps {
  initialBpm?: number;
  onBpmChange?: (bpm: number) => void;
}

// 저장된 템포에서 역산한 BPM은 109.99991처럼 어긋나므로 표시할 때만 소수 첫째 자리로 맞춘다.
const formatBpm = (bpm: number) => String(Math.round(bpm * 10) / 10);

const BpmControl: React.FC<BpmControlProps> = ({ initialBpm = 120, onBpmChange }) => {
  const [bpm, setBpm] = useState(initialBpm);
  const [previousInitialBpm, setPreviousInitialBpm] = useState(initialBpm);
  const [inputValue, setInputValue] = useState<string>(formatBpm(initialBpm));
  const [isDragging, setIsDragging] = useState(false);
  const [dragStartY, setDragStartY] = useState(0);
  const [dragStartBpm, setDragStartBpm] = useState(0);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // BPM이 바뀌면 드래그 구독이 다시 만들어지므로 이동 여부는 ref에 둔다.
  const hasMovedRef = useRef(false);

  // Prop 변경은 다음 렌더 전에 내부 표시 상태에 반영합니다.
  if (initialBpm !== previousInitialBpm) {
    setPreviousInitialBpm(initialBpm);
    if (!isInputFocused && initialBpm !== bpm) {
      setBpm(initialBpm);
      setInputValue(formatBpm(initialBpm));
    }
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let value = e.target.value;
    
    // 빈 문자열이면 그대로 허용 (입력 중일 수 있음)
    if (value === '') {
      setInputValue('');
      return;
    }
    
    // 숫자가 아닌 문자 제거
    value = value.replace(/[^0-9]/g, '');
    
    // 앞의 0 제거 (예: "0120" -> "120")
    value = value.replace(/^0+/, '') || '';
    
    // 빈 문자열이면 '0'으로 설정하지 않고 그대로 둠
    setInputValue(value);
  };

  const handleInputBlur = () => {
    // 입력하지 않았으면 가져온 소수 템포나 그 사이의 원격 변경을 덮어쓰지 않는다.
    if (inputValue === formatBpm(bpm)) {
      setBpm(initialBpm);
      setInputValue(formatBpm(initialBpm));
      setIsInputFocused(false);
      return;
    }
    
    let numValue: number;
    
    if (inputValue === '' || inputValue === '0') {
      numValue = 120; // 기본값
    } else {
      numValue = parseInt(inputValue, 10);
      if (isNaN(numValue)) {
        numValue = 120;
      } else {
        // 범위 제한
        numValue = Math.max(30, Math.min(400, numValue));
      }
    }
    
    setBpm(numValue);
    setInputValue(numValue.toString());
    onBpmChange?.(numValue);
    setIsInputFocused(false);
  };

  const handleInputFocus = () => {
    setIsInputFocused(true);
    setInputValue(formatBpm(bpm));
  };

  const handleWheel = (e: WheelEvent) => {
    // 입력 필드가 포커스되어 있으면 휠 스크롤 비활성화
    if (isInputFocused) {
      return;
    }
    
    e.preventDefault();
    
    // deltaY가 양수면 아래로 스크롤 (감소), 음수면 위로 스크롤 (증가)
    const delta = e.deltaY > 0 ? -1 : 1;
    const newBpm = Math.max(30, Math.min(400, bpm + delta));
    
    if (newBpm !== bpm) {
      setBpm(newBpm);
      setInputValue(newBpm.toString());
      onBpmChange?.(newBpm);
    }
  };
  const wheelRef = useNonPassiveWheel<HTMLDivElement>(handleWheel);

  const handleMouseDown = (e: React.MouseEvent) => {
    // 입력 필드가 포커스되어 있으면 드래그 비활성화
    if (isInputFocused) {
      return;
    }
    
    // 입력 필드를 직접 클릭한 경우도 드래그 시작 가능 (마우스 이동 시에만 드래그)
    hasMovedRef.current = false;
    setIsDragging(true);
    setDragStartY(e.clientY);
    setDragStartBpm(bpm);
    
    // 입력 필드를 클릭한 경우가 아니면 기본 동작 방지
    if (!(e.target instanceof HTMLElement) || e.target.tagName !== 'INPUT') {
      e.preventDefault();
    }
  };

  useEffect(() => {
    if (!isDragging) return;

    const moveThreshold = 3; // 3픽셀 이상 움직여야 드래그로 인식

    const handleMouseMove = (e: MouseEvent) => {
      const deltaY = Math.abs(dragStartY - e.clientY);
      
      // 일정 거리 이상 움직였을 때만 드래그로 인식
      if (deltaY > moveThreshold) {
        hasMovedRef.current = true;
        const deltaY = dragStartY - e.clientY; // 위로 드래그하면 증가
        const sensitivity = 0.5; // 드래그 감도
        const newBpm = Math.round(dragStartBpm + deltaY * sensitivity);
        const clampedBpm = Math.max(30, Math.min(400, newBpm));
        
        if (clampedBpm !== bpm) {
          setBpm(clampedBpm);
          setInputValue(clampedBpm.toString());
          onBpmChange?.(clampedBpm);
        }
      }
    };

    const handleMouseUp = () => {
      // 클릭만 했고 드래그하지 않았으면 입력 필드 포커스, 드래그했으면 포커스를 남기지 않는다.
      if (hasMovedRef.current) {
        inputRef.current?.blur();
      } else if (inputRef.current && !isInputFocused) {
        // 약간의 지연을 두어 클릭 이벤트가 먼저 처리되도록 함
        setTimeout(() => {
          if (inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
          }
        }, 0);
      }
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, dragStartY, dragStartBpm, bpm, onBpmChange, isInputFocused]);

  return (
    <div className={styles.bpmControl} ref={containerRef}>
      <div className={styles.bpmDisplay}>
        <span className={styles.label}>BPM</span>
        <span className={styles.separator}>|</span>
        <div 
          className={`${styles.inputWrapper} ${isDragging ? styles.dragging : ''}`}
          onMouseDown={handleMouseDown}
          ref={wheelRef}
        >
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            className={styles.input}
            value={isInputFocused ? inputValue : formatBpm(bpm)}
            onChange={handleInputChange}
            onFocus={handleInputFocus}
            onBlur={handleInputBlur}
            // Enter로 입력을 확정한다. 남겨 두면 다음 조작 도중에 반영되어 그 조작의 되돌리기 단계가 나뉜다.
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          />
        </div>
      </div>
    </div>
  );
};

export default BpmControl;
