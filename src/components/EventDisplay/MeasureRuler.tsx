import React, { useRef, useEffect, useState, useMemo, useCallback } from 'react';
import styles from './MeasureRuler.module.css';
import { useUIState } from '../../store/uiStore';
import { getProject } from '../../store/projectStore';
import { setSongRange } from '../../store/projectActions';
import { removeSongRange } from '../../store/loopActions';
import { moveRangeEdge, readSongRange, type SongRange } from '../../domain/songRange';
import { useSongRange } from '../../hooks/useSongRange';
import { getPlaybackLoop, subscribePlaybackTime } from '../../utils/playbackTimeStore';
import { calculateTotalWidth } from './EventDisplayCalculations';
import { useArrangementTiming } from '../../hooks/useArrangementTiming';
import type { EditorBeat } from '../../domain/timing/partTimeMapper';
import { useNonPassiveWheel } from '../../hooks/useNonPassiveWheel';

interface MeasureRulerProps {
  editorBeats?: EditorBeat[];
  bpm: number;
  timeSignature: [number, number]; // [beatsPerMeasure, beatUnit]
  pixelsPerSecond?: number; // 초당 픽셀 수 (줌 레벨)
  startTime?: number; // 시작 시간 (초)
  isRecording?: boolean; // 녹음 중 여부
  disableInteraction?: boolean; // 로케이터 조작 비활성화 (에디터에서 사용)
  /**
   * 어레인지 화면의 하단 스크롤바(#timeline-scrollbar)와 그 스타일을 이 룰러가 관리할지 여부.
   * 미디 에디터 안의 룰러는 자체 스크롤 동기화를 쓰므로 false로 둔다.
   */
  ownsTimelineScrollbar?: boolean;
  extendPlayhead?: boolean;
  playheadExtendPx?: number;
}

/** 룰러를 다시 그리는 스크롤 단위(px) */
const SCROLL_CHUNK_PX = 1000;

/** 끝 하나를 옮기거나, 누른 위치에서 범위를 새로 긋는 드래그 */
type RangeDrag = { edge: 'start' | 'end' } | { anchorTick: number };

function commitRange(next: SongRange): void {
  const current = readSongRange(getProject());
  if (current?.startTick !== next.startTick || current.endTick !== next.endTick) setSongRange(next);
}

const MeasureRuler: React.FC<MeasureRulerProps> = ({
  editorBeats,
  bpm = 120,
  pixelsPerSecond = 50,
  startTime = 0,
  isRecording = false,
  disableInteraction = false,
  ownsTimelineScrollbar = true,
  extendPlayhead = false,
  playheadExtendPx = 1200,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rulerContentRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const ui = useUIState();
  const isQuantizeEnabledRef = useRef(ui.isQuantizeEnabled);
  
  // isQuantizeEnabled 변경 시 ref 업데이트
  useEffect(() => {
    isQuantizeEnabledRef.current = ui.isQuantizeEnabled;
  }, [ui.isQuantizeEnabled]);
  
  const [isDraggingPlayhead, setIsDraggingPlayhead] = useState(false);
  const [rangeDrag, setRangeDrag] = useState<RangeDrag | null>(null);
  const songRange = useSongRange();
  // 어레인지 룰러는 에디터에 가려지면 조작을 막는다. 에디터 룰러에서는 범위 끝만 끌 수 있다.
  const rangeLocked = disableInteraction ? ownsTimelineScrollbar : ui.editingPartId !== null;

  // 격자는 템포맵을 따르고, 폭은 마지막 클립까지 늘어난다.
  const { grid, contentEndSeconds } = useArrangementTiming();
  const totalWidth = useMemo(() => {
    return calculateTotalWidth(bpm, pixelsPerSecond, contentEndSeconds);
  }, [bpm, pixelsPerSecond, contentEndSeconds]);

  // 어레인지 룰러는 보이는 범위 주변의 눈금만 그린다. 에디터 눈금은 파트 길이만큼이라 모두 그린다.
  const [scrollChunk, setScrollChunk] = useState(0);
  useEffect(() => {
    if (!ownsTimelineScrollbar) return;
    const scrollbar = document.getElementById('timeline-scrollbar');
    if (!scrollbar) return;
    const update = () => setScrollChunk(Math.floor(scrollbar.scrollLeft / SCROLL_CHUNK_PX));
    update();
    scrollbar.addEventListener('scroll', update, { passive: true });
    return () => scrollbar.removeEventListener('scroll', update);
  }, [ownsTimelineScrollbar]);
  const drawFromPx = ownsTimelineScrollbar ? (scrollChunk - 1) * SCROLL_CHUNK_PX : -Infinity;
  const drawToPx = ownsTimelineScrollbar ? (scrollChunk + 2) * SCROLL_CHUNK_PX + window.innerWidth : totalWidth;

  /** 화면 위치를 tick으로 바꿉니다. 퀀타이즈가 켜져 있으면 박에 맞춥니다. */
  const tickAt = useCallback((x: number) => {
    const time = Math.max(0, x / pixelsPerSecond + startTime);
    return grid.timeTick(isQuantizeEnabledRef.current ? grid.snapTime(time) : time);
  }, [grid, pixelsPerSecond, startTime]);

  const moveEdge = useCallback((edge: 'start' | 'end', tick: number, keepOtherEnd: boolean) => {
    commitRange(moveRangeEdge(readSongRange(getProject()), edge, tick, {
      measureTicks: grid.measureTicks,
      minTicks: isQuantizeEnabledRef.current ? grid.beatTicks : Math.ceil(grid.beatTicks / 4),
      keepOtherEnd,
    }));
  }, [grid]);

  // 하단 스크롤바와 동기화
  useEffect(() => {
    // 어레인지 룰러만 공용 스크롤바의 너비·스크롤·스타일을 관리한다.
    if (!ownsTimelineScrollbar) return;
    if (!rulerContentRef.current) return;

    const rulerContent = rulerContentRef.current;
    const rulerContainer = containerRef.current;
    const bottomScrollbar = document.getElementById('timeline-scrollbar');
    
    if (!rulerContent || !bottomScrollbar) return;

    // 하단 스크롤바의 너비를 룰러 콘텐츠와 동일하게 설정
    const updateScrollbarWidth = () => {
      const scrollbarContent = bottomScrollbar.firstElementChild;
      if (scrollbarContent && scrollbarContent instanceof HTMLElement) {
        scrollbarContent.style.width = `${totalWidth}px`;
      }
    };

    updateScrollbarWidth();

    // 스크롤 동기화: 하단 스크롤바를 움직이면 룰러도 움직임
    // EventDisplay와 동일하게 container.scrollLeft도 업데이트해야 함
    let isUpdating = false;
    const handleScroll = (e: Event) => {
      if (isUpdating) return;
      if (!(e.target instanceof HTMLElement)) return;
      const target = e.target;
      if (target === bottomScrollbar) {
        isUpdating = true;
        const scrollLeft = target.scrollLeft;
        rulerContent.style.transform = `translateX(-${scrollLeft}px)`;
        // EventDisplay와 동일하게 container.scrollLeft도 업데이트
        if (rulerContainer) {
          rulerContainer.scrollLeft = scrollLeft;
        }
        requestAnimationFrame(() => {
          isUpdating = false;
        });
      }
    };

    // 스크롤바 스타일 주입
    const styleId = 'timeline-scrollbar-style';
    let styleElement = document.getElementById(styleId);
    
    if (!styleElement || !(styleElement instanceof HTMLStyleElement)) {
      styleElement = document.createElement('style');
      styleElement.id = styleId;
      document.head.appendChild(styleElement);
    }

    styleElement.textContent = `
      #timeline-scrollbar {
        -webkit-overflow-scrolling: auto !important;
        scrollbar-width: thin !important;
        scrollbar-color: var(--scrollbar-thumb) var(--bg-quaternary) !important;
      }
      #timeline-scrollbar::-webkit-scrollbar {
        height: 8px !important;
        display: block !important;
        -webkit-appearance: none !important;
      }
      #timeline-scrollbar::-webkit-scrollbar-track {
        background: var(--bg-quaternary) !important;
      }
      #timeline-scrollbar::-webkit-scrollbar-thumb {
        background: var(--scrollbar-thumb) !important;
        border-radius: 4px !important;
      }
      #timeline-scrollbar::-webkit-scrollbar-thumb:hover {
        background: var(--scrollbar-thumb-hover) !important;
      }
      @media (max-width: 768px) {
        #timeline-scrollbar::-webkit-scrollbar {
          height: 8px !important;
          display: block !important;
        }
      }
    `;

    bottomScrollbar.addEventListener('scroll', handleScroll);
    window.addEventListener('resize', updateScrollbarWidth);

    // MeasureRuler container의 스크롤 이벤트 처리 (EventDisplay와 동기화)
    const handleRulerContainerScroll = () => {
      if (isUpdating) return;
      if (!rulerContainer) return;
      isUpdating = true;
      const scrollLeft = rulerContainer.scrollLeft;
      bottomScrollbar.scrollLeft = scrollLeft;
      requestAnimationFrame(() => {
        isUpdating = false;
      });
    };

    if (rulerContainer) {
      rulerContainer.addEventListener('scroll', handleRulerContainerScroll, { passive: true });
    }

    return () => {
      bottomScrollbar.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', updateScrollbarWidth);
      if (rulerContainer) {
        rulerContainer.removeEventListener('scroll', handleRulerContainerScroll);
      }
      const element = document.getElementById(styleId);
      if (element) {
        element.remove();
      }
    };
  }, [totalWidth, ownsTimelineScrollbar]);

  // 플레이 헤드 드래그 처리
  useEffect(() => {
    if (!isDraggingPlayhead) return;

    const handleGlobalMouseMove = (e: MouseEvent) => {
      if (!rulerContentRef.current) return;
      const rect = rulerContentRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const newTime = Math.max(0, (x / pixelsPerSecond) + startTime);
      ui.setCurrentPlaybackTime(newTime);
    };

    const handleGlobalMouseUp = () => {
      setIsDraggingPlayhead(false);
    };

    document.addEventListener('mousemove', handleGlobalMouseMove);
    document.addEventListener('mouseup', handleGlobalMouseUp);
    window.addEventListener('blur', handleGlobalMouseUp);

    return () => {
      document.removeEventListener('mousemove', handleGlobalMouseMove);
      document.removeEventListener('mouseup', handleGlobalMouseUp);
      window.removeEventListener('blur', handleGlobalMouseUp);
    };
  }, [isDraggingPlayhead, pixelsPerSecond, startTime, ui, disableInteraction]);

  // 범위 드래그 처리 (Ctrl 계열 드래그와 양 끝 핸들)
  useEffect(() => {
    if (!rangeDrag) return;
    // 에디터가 열려 가려진 경우 드래그 중단
    if (rangeLocked) {
      const timer = window.setTimeout(() => setRangeDrag(null), 0);
      return () => window.clearTimeout(timer);
    }

    // rect를 드래그 시작 시 한 번만 계산하여 캐시
    const rectLeft = rulerContentRef.current?.getBoundingClientRect().left ?? 0;

    const handleGlobalMouseMove = (e: MouseEvent) => {
      const tick = tickAt(e.clientX - rectLeft);
      if ('edge' in rangeDrag) {
        moveEdge(rangeDrag.edge, tick, true);
      } else if (tick !== rangeDrag.anchorTick) {
        commitRange({ startTick: Math.min(tick, rangeDrag.anchorTick), endTick: Math.max(tick, rangeDrag.anchorTick) });
      }
    };

    const handleGlobalMouseUp = () => setRangeDrag(null);

    document.addEventListener('mousemove', handleGlobalMouseMove);
    document.addEventListener('mouseup', handleGlobalMouseUp);
    window.addEventListener('blur', handleGlobalMouseUp);

    return () => {
      document.removeEventListener('mousemove', handleGlobalMouseMove);
      document.removeEventListener('mouseup', handleGlobalMouseUp);
      window.removeEventListener('blur', handleGlobalMouseUp);
    };
  }, [rangeDrag, rangeLocked, tickAt, moveEdge]);

  // 통합 마커 생성 (마디 마커와 박자 마커를 하나의 배열로)
  // 마커 타입: 'strong' (마디 시작), 'medium' (중간 강도), 'weak' (약한 박자)
  type MarkerType = 'strong' | 'medium' | 'weak';
  interface UnifiedMarker {
    type: MarkerType;
    measure: number;
    beat?: number;
    x: number;
    time: number;
    markerIndex: number;
  }
  
  const allMarkers = useMemo<UnifiedMarker[]>(() => {
    if (editorBeats) {
      return editorBeats.map(({ index, measure, beat, localTime }) => ({
        type: beat === 0 ? 'strong' : beat % 4 === 0 ? 'medium' : 'weak',
        measure, beat, x: localTime * pixelsPerSecond, time: localTime + startTime, markerIndex: index,
      }));
    }
    const markers: UnifiedMarker[] = [];
    
    const beatsPerMeasure = grid.beatsPerMeasure;
    const endTime = startTime + Math.min(totalWidth, drawToPx) / pixelsPerSecond;
    const firstTime = startTime + Math.max(0, drawFromPx) / pixelsPerSecond;
    for (let measureIndex = Math.max(0, grid.measureAt(firstTime)); grid.measureTime(measureIndex) <= endTime; measureIndex++) {
      const measureNumber = measureIndex + 1;
      
      // 각 마디 내의 모든 박자 마커 생성 (마디 시작 포함)
      for (let beatIndex = 0; beatIndex < beatsPerMeasure; beatIndex++) {
        const beatTime = grid.beatTime(measureIndex * beatsPerMeasure + beatIndex);
        const xPosition = (beatTime - startTime) * pixelsPerSecond;
        
        // 전체 마커 순서 계산 (마디 시작을 포함)
        // 마디 시작 = 0, 첫 박자 = 1, 둘째 박자 = 2, ...
        const markerIndex = measureIndex * beatsPerMeasure + beatIndex;
        
        // 마커 타입 결정: 강약약약중약약약중약...강 패턴
        // 마디 시작(beatIndex === 0) = 강한 마커
        // 4박자마다(beatIndex % 4 === 0 && beatIndex !== 0) = 중간 마커
        // 나머지 = 약한 마커
        let markerType: MarkerType = 'weak';
        if (beatIndex === 0) {
          // 마디 시작 = 강한 마커
          markerType = 'strong';
        } else if (beatIndex % 4 === 0) {
          // 4박자마다 중간 마커 (마디 시작 제외)
          markerType = 'medium';
        }
        
        markers.push({
          type: markerType,
          measure: measureNumber,
          beat: beatIndex,
          x: xPosition,
          time: beatTime,
          markerIndex: markerIndex,
        });
      }
    }
    
    // 시간 순서로 정렬 (같은 위치의 마커는 강한 마커가 먼저)
    markers.sort((a, b) => {
      if (Math.abs(a.time - b.time) < 0.001) {
        // 같은 위치면 강한 마커가 먼저
        const typeOrder = { strong: 0, medium: 1, weak: 2 };
        return typeOrder[a.type] - typeOrder[b.type];
      }
      return a.time - b.time;
    });
    
    return markers;
  }, [editorBeats, grid, pixelsPerSecond, startTime, totalWidth, drawFromPx, drawToPx]);

  // 초 마커 생성 (10초마다, 메모이제이션)
  // totalWidth와 일치하도록 고정된 시간 범위 사용 (4/4 박자 기준)
  const totalSeconds = startTime + totalWidth / pixelsPerSecond;
  const secondMarkers = useMemo(() => {
    const markers = [];
    
    const first = Math.max(0, Math.ceil((startTime + drawFromPx / pixelsPerSecond) / 10) * 10) || 0;
    const last = Math.min(totalSeconds, startTime + drawToPx / pixelsPerSecond);
    for (let seconds = first; seconds <= last; seconds += 10) {
      const xPosition = (seconds - startTime) * pixelsPerSecond;
      
      // 화면에 보이는 범위 내의 마커만 추가
      if (xPosition >= -100 && xPosition <= totalWidth + 100) {
        markers.push({
          seconds: seconds,
          x: xPosition,
        });
      }
    }
    
    return markers;
  }, [totalSeconds, startTime, pixelsPerSecond, totalWidth, drawFromPx, drawToPx]);

  // 플레이헤드나 로케이터만 바뀌는 렌더에서는 눈금 요소를 다시 만들지 않는다.
  const markerElements = useMemo(() => (
    <>
      {/* 통합 마커 (마디 마커 + 박자 마커) - 같은 레이어에서 렌더링 */}
      {allMarkers.map((marker) => {
          // 모든 마커를 같은 레이어에서 렌더링, 타입에 따라 CSS 클래스만 다르게 적용
          const baseClass = marker.type === 'strong' 
            ? styles.measureMarker 
            : styles.beatMarker;
          const typeClass = marker.type === 'strong' 
            ? styles.strongMeasure 
            : marker.type === 'medium' 
            ? styles.mediumBeat 
            : '';
          
          return (
            <div
              key={`marker-${marker.measure}-${marker.beat}`}
              data-measure={marker.type === 'strong' ? marker.measure : undefined}
              className={`${baseClass} ${typeClass}`}
              style={{ left: `${marker.x}px` }}
            >
              {marker.type === 'strong' ? (
                <>
                  <div className={styles.measureLine} />
                  <div className={styles.measureLabel}>{marker.measure}</div>
                </>
              ) : (
                <div className={styles.beatLine} />
              )}
            </div>
          );
        })}
      {/* 초 마커 (10초마다) */}
      {secondMarkers.map((marker) => (
          <div
            key={`second-${marker.seconds}`}
            className={styles.secondMarker}
            style={{ left: `${marker.x}px` }}
          >
            <div className={styles.secondLine} />
            <div className={styles.secondLabel}>{marker.seconds}s</div>
          </div>
        ))}
    </>
  ), [allMarkers, secondMarkers]);

  const playheadTargetRef = useRef(0);
  const playheadRenderRef = useRef<number | null>(null);
  const playheadRafRef = useRef<number | null>(null);
  const playheadPerfRef = useRef<number | null>(null);

  useEffect(() => {
    const updatePlayhead = (renderTime: number) => {
      if (!playheadRef.current) return;
      const x = (renderTime - startTime) * pixelsPerSecond;
      const isVisible = x >= 0 && x <= totalWidth;
      const canInteract = !(disableInteraction || ui.editingPartId !== null);
      playheadRef.current.style.transform = `translateX(${x}px)`;
      playheadRef.current.style.opacity = isVisible ? '1' : '0';
      playheadRef.current.style.pointerEvents = isVisible && canInteract ? 'auto' : 'none';
    };

    const tick = (now: number) => {
      playheadRafRef.current = null;
      const targetTime = playheadTargetRef.current;
      let renderTime = playheadRenderRef.current ?? targetTime;
      const lastPerf = playheadPerfRef.current;
      const elapsed = lastPerf ? Math.max(0, (now - lastPerf) / 1000) : 0;
      playheadPerfRef.current = now;

      const delta = targetTime - renderTime;
      const absDelta = Math.abs(delta);
      const maxStep = Math.max(0.01, elapsed * 2);

      // 반복 끝에서 되돌아갈 때 구간을 거꾸로 훑지 않고 바로 옮긴다.
      if (absDelta > 1.5 || (delta < 0 && getPlaybackLoop())) {
        renderTime = targetTime;
      } else if (absDelta > maxStep) {
        renderTime += Math.sign(delta) * maxStep;
      } else {
        renderTime = targetTime;
      }

      playheadRenderRef.current = renderTime;
      updatePlayhead(renderTime);

      if (Math.abs(playheadTargetRef.current - renderTime) > 0.001) {
        playheadRafRef.current = requestAnimationFrame(tick);
      }
    };

    const unsubscribe = subscribePlaybackTime((time) => {
      playheadTargetRef.current = time;
      if (playheadRafRef.current === null) {
        playheadRafRef.current = requestAnimationFrame(tick);
      }
    });

    return () => {
      unsubscribe();
      if (playheadRafRef.current !== null) {
        cancelAnimationFrame(playheadRafRef.current);
        playheadRafRef.current = null;
      }
      playheadPerfRef.current = null;
      playheadRenderRef.current = null;
    };
  }, [pixelsPerSecond, startTime, totalWidth, disableInteraction, ui.editingPartId]);

  // 플레이헤드 위치 계산 (메모이제이션)

  // 룰러 클릭 핸들러 (플레이 헤드를 클릭한 위치로 이동하고 드래그 시작)
  const handleRulerMouseDown = useCallback((e: React.MouseEvent) => {
    // 에디터가 열려있거나 상호작용이 비활성화된 경우 로케이터 조작 비활성화
    if (disableInteraction || ui.editingPartId !== null) {
      return;
    }

    // 플레이 헤드 자체를 클릭한 경우는 무시 (플레이 헤드의 onMouseDown에서 처리)
    if (e.target instanceof HTMLElement && e.target.classList.contains(styles.playhead)) {
      return;
    }

    if (!rulerContentRef.current) return;
    const rect = rulerContentRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const newTime = Math.max(0, (x / pixelsPerSecond) + startTime);
    
    // Ctrl+Alt: 범위 긋기, Ctrl: 시작 끝, Alt: 마지막 끝
    const withCtrl = e.ctrlKey || e.metaKey;
    if (withCtrl || e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      const tick = tickAt(x);
      const edge = withCtrl ? 'start' : 'end';
      moveEdge(edge, tick, false);
      setRangeDrag(withCtrl && e.altKey ? { anchorTick: tick } : { edge });
      return;
    }
    
    // 일반 클릭: 플레이 헤드를 클릭한 위치로 이동
    ui.setCurrentPlaybackTime(newTime);
    
    // 드래그 모드 시작
    setIsDraggingPlayhead(true);
    
    e.preventDefault();
    e.stopPropagation();
  }, [pixelsPerSecond, startTime, ui, tickAt, moveEdge, disableInteraction]);

  const attachWheel = useNonPassiveWheel<HTMLDivElement>((e) => {
    // disableInteraction이 true이면 모든 휠 상호작용 차단
    if (disableInteraction) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Shift 키를 누르고 있을 때 횡 이동 (가로 스크롤)
    if (e.shiftKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      const bottomScrollbar = document.getElementById('timeline-scrollbar');
      if (bottomScrollbar) {
        const scrollDelta = e.deltaY > 0 ? 50 : -50;
        bottomScrollbar.scrollLeft += scrollDelta;
      }
    }
    // Alt 키를 누르고 있을 때 횡 확대/축소 (줌)
    else if (e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      const min = 10;
      const max = 200;
      const delta = e.deltaY > 0 ? -5 : 5;
      const newValue = Math.max(min, Math.min(max, pixelsPerSecond + delta));
      ui.setPixelsPerSecond(newValue);
    }
  });
  const setRulerContent = useCallback((element: HTMLDivElement | null) => {
    rulerContentRef.current = element;
    const detach = attachWheel(element);
    return () => {
      detach?.();
      rulerContentRef.current = null;
    };
  }, [attachWheel]);

  const playheadStyle = extendPlayhead
    ? ({ ['--playhead-extend' as string]: `${playheadExtendPx}px` } as React.CSSProperties)
    : undefined;

  return (
    <div
      className={`${styles.measureRuler} ${extendPlayhead ? styles.measureRulerExtended : ''}`}
      ref={containerRef}
    >
      <div 
        ref={setRulerContent} 
        className={styles.rulerContent} 
        style={{ width: `${totalWidth}px`, minWidth: '100%' }}
        onMouseDown={handleRulerMouseDown}
      >
        {markerElements}
        {/* 반복·내보내기 범위 */}
        {songRange && (() => {
          const rangeStartX = (songRange.start - startTime) * pixelsPerSecond;
          const rangeEndX = (songRange.end - startTime) * pixelsPerSecond;
          const handleStyle = (left: number): React.CSSProperties => ({
            left: `${left}px`,
            pointerEvents: rangeLocked ? 'none' : 'auto',
            cursor: rangeLocked ? 'default' : 'ew-resize',
          });
          const startDrag = (edge: 'start' | 'end') => (e: React.MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (!rangeLocked && e.button === 0) setRangeDrag({ edge });
          };
          return (
            <>
              <div
                className={styles.exportRangeOverlay}
                data-song-range={`${songRange.startTick}-${songRange.endTick}`}
                style={{ left: `${rangeStartX}px`, width: `${rangeEndX - rangeStartX}px` }}
              />
              <div className={styles.leftLocatorHandle} data-range-handle="start"
                style={handleStyle(rangeStartX)} onMouseDown={startDrag('start')} />
              <div className={styles.leftLocatorLine} style={{ left: `${rangeStartX}px` }} />
              <div className={styles.rightLocatorHandle} data-range-handle="end"
                style={handleStyle(rangeEndX)} onMouseDown={startDrag('end')} />
              <div className={styles.rightLocatorLine} style={{ left: `${rangeEndX}px` }} />
              {!rangeLocked && (
                <button
                  type="button"
                  className={styles.removeRange}
                  style={{ left: `${rangeEndX + 4}px` }}
                  aria-label="Remove range"
                  title="Remove range"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => removeSongRange(ui)}
                >
                  ×
                </button>
              )}
            </>
          );
        })()}

        {/* 플레이 헤드 */}
        <div
          ref={playheadRef}
          className={`${styles.playhead} ${isRecording ? styles.playheadRecording : ''} ${extendPlayhead ? styles.playheadExtended : ''}`}
          style={{ 
            transform: 'translateX(0px)',
            cursor: disableInteraction || ui.editingPartId !== null ? 'default' : 'ew-resize', 
            pointerEvents: disableInteraction || ui.editingPartId !== null ? 'none' : 'auto',
            ...playheadStyle
          }}
          onMouseDown={(e) => {
            if (disableInteraction || ui.editingPartId !== null) {
              e.preventDefault();
              e.stopPropagation();
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            setIsDraggingPlayhead(true);
          }}
        />
      </div>
    </div>
  );
};

export default MeasureRuler;

