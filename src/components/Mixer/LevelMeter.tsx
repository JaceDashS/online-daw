import React, { useState, useEffect, useRef } from 'react';
import styles from './LevelMeter.module.css';
import { audioLevelStore } from '../../utils/audioLevelStore';
import { getPartyTimeFakeLevel, subscribePartyTime, isPartyTimeEnabled } from '../../utils/partyTime';
import { useUIStateOnly } from '../../store/uiStore';
import { BAR_COLORS, TOTAL_BARS, countActiveBars } from './levelMeterBars';

interface LevelMeterProps {
  trackId: string;
  channel?: 'left' | 'right'; // 'left' or 'right' channel
}

const LevelMeter: React.FC<LevelMeterProps> = ({ trackId, channel = 'left' }) => {
  const ui = useUIStateOnly();
  // 렌더링에는 켜진 바 개수만 필요하므로, 레벨이 바뀌어도 개수가 같으면 다시 렌더링하지 않는다.
  const [activeBarCount, setActiveBarCount] = useState<number>(0);
  const activeBarCountRef = useRef<number>(0);
  const smoothedLevelRef = useRef<number>(-Infinity);
  const lastLevelUpdateRef = useRef<number>(0);
  const [isPartyTimeMode, setIsPartyTimeMode] = useState(() => isPartyTimeEnabled());

  useEffect(() => {
    if (!ui.levelMeterEnabled) {
      return;
    }

    const unsubscribePartyTime = subscribePartyTime((isActive) => {
      setIsPartyTimeMode(isActive);
    });

    const updateSmoothedLevel = (target: number) => {
      const now = performance.now();
      const elapsedMs = lastLevelUpdateRef.current > 0
        ? now - lastLevelUpdateRef.current
        : 1000 / 30;
      lastLevelUpdateRef.current = now;
      const current = smoothedLevelRef.current;
      let nextLevel = target;

      if (!Number.isFinite(target)) {
        nextLevel = Number.isFinite(current)
          ? current - Math.max(3, elapsedMs * 0.09)
          : -Infinity;
        if (nextLevel <= -60) {
          nextLevel = -Infinity;
        }
      } else if (Number.isFinite(current) && target < current) {
        const frameCount = Math.max(1, elapsedMs / (1000 / 60));
        const decay = Math.pow(0.85, frameCount);
        nextLevel = target + (current - target) * decay;
      }

      smoothedLevelRef.current = nextLevel;
      const nextCount = countActiveBars(nextLevel);
      if (nextCount !== activeBarCountRef.current) {
        activeBarCountRef.current = nextCount;
        setActiveBarCount(nextCount);
      }
    };

    const unsubscribe = audioLevelStore.subscribe(trackId, (audioLevel) => {
      if (isPartyTimeEnabled()) {
        const fakeLevel = getPartyTimeFakeLevel(trackId, channel);
        updateSmoothedLevel(
          fakeLevel ? (channel === 'left' ? fakeLevel.left : fakeLevel.right) : -Infinity
        );
      } else if (audioLevel) {
        updateSmoothedLevel(channel === 'left' ? audioLevel.left : audioLevel.right);
      } else {
        updateSmoothedLevel(-Infinity);
      }
    });

    return () => {
      unsubscribe();
      unsubscribePartyTime();
      lastLevelUpdateRef.current = 0;
    };
  }, [trackId, channel, isPartyTimeMode, ui.levelMeterEnabled]);

  if (!ui.levelMeterEnabled) {
    return null;
  }

  return (
    <div className={styles.levelMeter}>
      <div className={styles.meterBars}>
        {Array.from({ length: TOTAL_BARS }, (_, i) => {
          const barIndex = TOTAL_BARS - 1 - i; // 아래에서 위로 (0 = 맨 아래, 19 = 맨 위)
          const isActive = barIndex < activeBarCount;
          const barColor = isActive ? BAR_COLORS[barIndex] : 'var(--meter-off)';
          
          return (
            <div
              key={i}
              className={`${styles.meterBar} ${isActive ? styles.meterBarActive : ''}`}
              style={{
                height: `${100 / TOTAL_BARS}%`,
                backgroundColor: barColor,
              }}
            />
          );
        })}
      </div>
    </div>
  );
};

export default LevelMeter;
