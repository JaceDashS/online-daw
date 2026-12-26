import React, { useState, useEffect, useRef } from 'react';
import styles from './LevelMeter.module.css';
import { audioLevelStore } from '../../utils/audioLevelStore';
import { getPartyTimeFakeLevel, subscribePartyTime, isPartyTimeEnabled } from '../../utils/partyTime';
import { useUIStateOnly } from '../../store/uiStore';
import { countActiveBars } from './levelMeterBars';
import { createMeterPainter, type MeterPainter } from './levelMeterCanvas';

interface LevelMeterProps {
  trackId: string;
  channel?: 'left' | 'right'; // 'left' or 'right' channel
}

const LevelMeter: React.FC<LevelMeterProps> = ({ trackId, channel = 'left' }) => {
  const ui = useUIStateOnly();
  // 레벨은 초당 30번 바뀌므로 React 상태를 거치지 않고 캔버스에 바로 그린다.
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const painterRef = useRef<MeterPainter | null>(null);
  const activeBarCountRef = useRef<number>(0);
  const smoothedLevelRef = useRef<number>(-Infinity);
  const lastLevelUpdateRef = useRef<number>(0);
  const [isPartyTimeMode, setIsPartyTimeMode] = useState(() => isPartyTimeEnabled());

  useEffect(() => {
    if (!canvasRef.current) return;
    const painter = createMeterPainter(canvasRef.current, activeBarCountRef.current);
    painterRef.current = painter;
    return () => {
      painter.dispose();
      painterRef.current = null;
    };
  }, [ui.levelMeterEnabled]);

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
        painterRef.current?.setCount(nextCount);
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
        <canvas ref={canvasRef} className={styles.meterCanvas} data-level-meter={channel} />
      </div>
    </div>
  );
};

export default LevelMeter;
