import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import styles from './MasterChannel.module.css';
import LevelMeter from './LevelMeter';
import { useNonPassiveWheel } from '../../hooks/useNonPassiveWheel';
import { getProject, subscribeToProjectChanges } from '../../store/projectStore';
import { editMasterVolume, editMasterPan } from '../../store/actions/userEdits';
import { AUDIO_CONSTANTS } from '../../constants/ui';
import { faderPositionToVolume, formatVolumeDb, volumeToFaderPosition } from '../../utils/volumeFader';

interface MasterChannelProps {
  isSelected?: boolean;
  onClick?: () => void;
}

const MasterChannel: React.FC<MasterChannelProps> = ({ isSelected, onClick }) => {
  const sliderContainerRef = useRef<HTMLDivElement>(null);
  const [sliderWidth, setSliderWidth] = useState(200);
  const [, setUpdateCounter] = useState(0);

  // 마스터 채널을 위한 가상 트랙 ID
  const masterTrackId = 'master';
  
  // 프로젝트 변경 감지 (pub-sub 패턴)
  useEffect(() => {
    // 프로젝트 교체는 master 이벤트 없이 bpm 등만 알리므로 모든 이벤트에서 다시 읽는다.
    const unsubscribe = subscribeToProjectChanges((event) => {
      if (event.type === 'todos' || event.type === 'settings') return;
      setUpdateCounter(prev => prev + 1);
    });
    return unsubscribe;
  }, []);

  const project = getProject();
  
  // 마스터 볼륨/패닝 기본값
  const masterVolume = project.masterVolume ?? faderPositionToVolume(AUDIO_CONSTANTS.VOLUME_DEFAULT);
  const masterPan = project.masterPan ?? AUDIO_CONSTANTS.PAN_DEFAULT / AUDIO_CONSTANTS.PAN_MAX_DISPLAY;

  // 컨테이너 높이에 맞춰 슬라이더 너비 조정
  useEffect(() => {
    const updateSliderWidth = () => {
      if (sliderContainerRef.current) {
        const height = sliderContainerRef.current.clientHeight;
        setSliderWidth(Math.max(0, height - 20));
      }
    };

    updateSliderWidth();
    const resizeObserver = new ResizeObserver(updateSliderWidth);
    if (sliderContainerRef.current) {
      resizeObserver.observe(sliderContainerRef.current);
    }

    return () => {
      resizeObserver.disconnect();
    };
  }, []);

  const handleVolumeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    editMasterVolume(faderPositionToVolume(parseInt(e.target.value)));
  }, []);

  const handlePanChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value);
    const panNormalized = value / AUDIO_CONSTANTS.PAN_MAX_DISPLAY;
    editMasterPan(panNormalized);
  }, []);

  const handleVolumeWheel = useCallback((e: WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -1 : 1; // 아래로 스크롤: 감소, 위로 스크롤: 증가
    const position = volumeToFaderPosition(masterVolume);
    const nextPosition = Math.max(AUDIO_CONSTANTS.VOLUME_MIN, Math.min(AUDIO_CONSTANTS.VOLUME_MAX, position + delta));
    // 페이더가 움직이지 않으면 저장값을 바꾸지 않는다.
    if (nextPosition === position) return;
    editMasterVolume(faderPositionToVolume(nextPosition));
  }, [masterVolume]);

  const handlePanWheel = useCallback((e: WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -1 : 1; // 아래로 스크롤: 왼쪽, 위로 스크롤: 오른쪽
    const currentValue = Math.round(masterPan * AUDIO_CONSTANTS.PAN_MAX_DISPLAY);
    const newValue = Math.max(AUDIO_CONSTANTS.PAN_MIN, Math.min(AUDIO_CONSTANTS.PAN_MAX, currentValue + delta));
    const panNormalized = newValue / AUDIO_CONSTANTS.PAN_MAX_DISPLAY;
    editMasterPan(panNormalized);
  }, [masterPan]);

  const volumeWheelRef = useNonPassiveWheel<HTMLDivElement>(handleVolumeWheel);
  const panWheelRef = useNonPassiveWheel<HTMLDivElement>(handlePanWheel);

  const handleVolumeReset = useCallback((e: React.MouseEvent<HTMLInputElement>) => {
    e.preventDefault();
    editMasterVolume(faderPositionToVolume(AUDIO_CONSTANTS.VOLUME_UNITY));
  }, []);

  const handlePanReset = useCallback((e: React.MouseEvent<HTMLInputElement>) => {
    e.preventDefault();
    e.stopPropagation();
    
    // thumb 영역인지 확인
    const slider = e.currentTarget;
    const rect = slider.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const sliderWidth = rect.width;
    
    // 현재 thumb 위치 계산
    const min = AUDIO_CONSTANTS.PAN_MIN;
    const max = AUDIO_CONSTANTS.PAN_MAX;
    const value = Math.round(masterPan * AUDIO_CONSTANTS.PAN_MAX_DISPLAY);
    const percentage = (value - min) / (max - min);
    const thumbPosition = percentage * sliderWidth;
    
    // thumb 크기 (약 16px, 브라우저 기본값)
    const thumbSize = 16;
    const thumbLeft = thumbPosition - thumbSize / 2;
    const thumbRight = thumbPosition + thumbSize / 2;
    
    // 클릭한 위치가 thumb 영역인지 확인
    if (clickX >= thumbLeft && clickX <= thumbRight) {
      editMasterPan(AUDIO_CONSTANTS.PAN_DEFAULT / AUDIO_CONSTANTS.PAN_MAX_DISPLAY);
    }
  }, [masterPan]);

  const formatPan = useCallback((pan: number): string => {
    const panValue = Math.round(Math.abs(pan) * AUDIO_CONSTANTS.PAN_MAX_DISPLAY);
    if (panValue === 0) return 'C';
    if (pan > 0) return `R${panValue}`;
    return `L${panValue}`;
  }, []);

  // 계산된 값들을 메모이제이션
  const volumeDisplay = volumeToFaderPosition(masterVolume);
  
  const panDisplay = useMemo(() => Math.round(masterPan * AUDIO_CONSTANTS.PAN_MAX_DISPLAY), [masterPan]);
  const panFormatted = useMemo(() => formatPan(masterPan), [masterPan, formatPan]);
  const volumeFormatted = formatVolumeDb(masterVolume);

  return (
    <div 
      className={`${styles.masterChannel} ${isSelected ? styles.channelSelected : ''}`}
      onClick={onClick}
    >
      <div className={styles.masterHeader}>
        <div className={styles.masterLabel}>MASTER</div>
      </div>
      
      <div className={styles.masterControls}>
        <div className={styles.metersAndVolumeRow}>
          <div className={styles.metersContainer}>
            <div className={styles.meterWrapper}>
              <div className={styles.meterLabel}>L</div>
              <LevelMeter trackId={masterTrackId} channel="left" />
            </div>
            <div className={styles.meterWrapper}>
              <div className={styles.meterLabel}>R</div>
              <LevelMeter trackId={masterTrackId} channel="right" />
            </div>
          </div>
          
          <div className={styles.volumeControl} ref={volumeWheelRef}>
            <div className={styles.controlLabel}>Vol</div>
            <div 
              ref={sliderContainerRef}
              className={styles.verticalSliderContainer}
            >
              <input
                type="range"
                className={styles.verticalSlider}
                style={{
                  width: `${sliderWidth}px`,
                  marginLeft: `${-sliderWidth / 2}px`,
                }}
                min={AUDIO_CONSTANTS.VOLUME_MIN}
                max={AUDIO_CONSTANTS.VOLUME_MAX}
                value={volumeDisplay}
                onChange={handleVolumeChange}
                onDoubleClick={handleVolumeReset}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              />
            </div>
            <div className={styles.controlValue}>{volumeFormatted}</div>
          </div>
        </div>
        
        <div className={styles.panControl} ref={panWheelRef}>
          <div className={styles.controlLabel}>Pan</div>
          <div className={styles.sliderContainer}>
            <input
              type="range"
              className={styles.slider}
              min={AUDIO_CONSTANTS.PAN_MIN.toString()}
              max={AUDIO_CONSTANTS.PAN_MAX.toString()}
              value={panDisplay}
              onChange={handlePanChange}
              onDoubleClick={handlePanReset}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            />
          </div>
          <div className={styles.controlValue}>{panFormatted}</div>
        </div>
      </div>
    </div>
  );
};

export default MasterChannel;
