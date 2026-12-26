import { clipSpan, isAudioTrack } from '../../domain/audio/audioClips';
import { getAudioClips } from '../../store/actions/audioClipActions';
import { groupPartHistory } from '../../store/history/partHistory';
import { findTrackById } from '../../store/projectState';
import { moveSelectedClips } from './audioClipDrag';
import { useAudioFileDrop } from './useAudioFileDrop';
import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { addMidiPart, updateMidiPart, trimMidiPartStart, updateMultipleMidiParts, splitMidiPart, cloneMultipleMidiParts, mergeMidiParts, preparePartLevelHistoryEntries, addPartLevelHistoryEntry, setFlushPendingHistoryCallback } from '../../store/projectStore';
import { getHistoryGeneration } from '../../store/history/partHistory';
import { selectProject } from '../../store/selectors';
import { useEventDisplayData } from '../../hooks/useEventDisplayData';
import { useUIState, isSplitMode, isSplitByKey3Mode, isSplitByAltMode } from '../../store/uiStore';
import { useCursorModeKeyboard } from '../../hooks/useCursorModeKeyboard';
import { TIMELINE_CONSTANTS, UI_CONSTANTS } from '../../constants/ui';
import type { MidiPart } from '../../types/project';
import styles from './EventDisplay.module.css';
import { ticksToSecondsPure, secondsToTicksPure, ticksToMeasurePure, getPpqn, getBpm, getTimeSignature } from '../../utils/midiTickUtils';
import { getProject } from '../../store/projectStore';
import { findMidiPartById, findMidiPartsByTrackId } from '../../store/projectState';
import { isModalOpen, ownsKeyboard } from '../../utils/keyboardScope';
import { getNoteTool, setDrawTool, useNoteTool } from '../../store/noteToolStore';
import { MIDI_CONSTANTS } from '../../constants/midi';
import { TimelineView } from './TimelineView';
import type { EventDisplayProps, MeasureMarker } from './EventDisplayTypes';
import { RESIZE_HANDLE_WIDTH_PX } from './EventDisplayTypes';
import { subscribePlaybackTime } from '../../utils/playbackTimeStore';
import { setHoveredPartId, useHoveredPartId } from '../../store/partHoverStore';
import {
  calculateMeasureMarkersInRange,
  calculateTotalWidth,
  calculatePartDropPosition,
  calculatePartResizePreview,
  calculateMarqueeSelectedPartIds,
  calculateSelectionRectangle,
  calculateSplitPreviewX,
  calculateSplitMeasure,
  calculateBarPart
} from './EventDisplayCalculations';
import { useArrangementTiming } from '../../hooks/useArrangementTiming';
import { useSongRange } from '../../hooks/useSongRange';
import { canOpenPartEditor, createPartDragResetState, getPartClickSelectionMode } from './EventDisplayLogic';

const MidiEditor = React.lazy(() => import('../MidiEditor/MidiEditor'));

const PERF_LOG_THRESHOLD_MS = 8;
const PERF_LOG_THROTTLE_MS = 1000;
let lastEventDisplayPerfLogAt = 0;

const getPerfNow = (): number => {
  if (typeof performance !== 'undefined' && performance.now) {
    return performance.now();
  }
  return Date.now();
};

const EventDisplay: React.FC<EventDisplayProps> = ({
  bpm = 120,
  timeSignature = [4, 4],
  pixelsPerSecond = 50,
  startTime = 0,
  trackHeights = new Map(),
  onScrollSync,
  selectedTrackId,
  onTrackSelect,
}) => {
  // Step 10: EventDisplay? ??? ???(useEventDisplayData)? ? ???(TimelineView)? ???? ??? ?????
  const ui = useUIState();
  const songRange = useSongRange();
  const { drawTool } = useNoteTool();
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  
  // Step 10: ??? ??? - useEventDisplayData ??? ??? ????
  const projectSubscriptionEnabled = ui.devModeEnabled ? ui.timelineProjectSubscriptionEnabled : true;
  const { tracks } = useEventDisplayData({ freeze: ui.freezeTimelineRender, subscribeProjectChanges: projectSubscriptionEnabled });
  
  // PPQN ????
  const project = selectProject();
  const ppqn = getPpqn(project);
  const { grid, contentEndSeconds } = useArrangementTiming();
  const [isDragging, setIsDragging] = useState(false);
  
  // Alt ? ??
  const prevAltPressedRef = useRef(false);
  // ?? ??? ?? ?? (3? ?? ??? ? ?? ???? ? ???)
  const globalMousePositionRef = useRef<{ x: number; y: number } | null>(null);
  
  // ?? ??? ??? UI store?? ??
  const isDraggingPart = ui.isDraggingPart;
  const [draggedPartId, setDraggedPartId] = useState<string | null>(null); // ?? ???? (??? ??? ??)
  const [draggedPartsInfo, setDraggedPartsInfo] = useState<Array<{ partId: string; originalStartTick: number; originalTrackId: string }>>([]); // ?? ????? ????? (tick ??)
  const [partDragStart, setPartDragStart] = useState<{ x: number; y: number; partStartTick: number; partTrackId: string; clickOffsetX: number } | null>(null);
  const [partDragOffset, setPartDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const partDragOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 }); // ?? offset? ?? ???? ?? ref
  const [hasDraggedPart, setHasDraggedPart] = useState(false); // ??? ???? ????? ??
  const [isTrackMovingMode, setIsTrackMovingMode] = useState(false); // ?? ? ?? ???? ??
  const [isCtrlPressedDuringDrag, setIsCtrlPressedDuringDrag] = useState(false); // ??? ? Ctrl ? ?? (??? ?? ??? ?? ??)
  const dragOriginRef = useRef<{ startTick: number; trackId: string } | null>(null); // ??? ?? ??? ?? ?? (??? ????, tick ??)
  const isCtrlPressedRef = useRef(false); // ?? Ctrl ? ??? ?? ref
  const lastClickTimeRef = useRef<number>(0); // ???? ??? ?? ??? ?? ??
  const pendingUpdateTimerRef = useRef<number | null>(null); // ??? ???? ?? ???
  const pendingHistoryEntriesRef = useRef<{ generation: number; updates: Array<{ partId: string; oldPart: MidiPart; newPart: Partial<MidiPart> }> } | null>(null);
  const isHistoryFlushedRef = useRef<boolean>(false); // ????? ?? ?????? ???

  // hoveredPartId? UI store?? ??
  // 호버 ID는 전역 UI reducer가 아닌 partHoverStore에서 구독한다 (앱 전체 리렌더 방지)
  const hoveredPartId = useHoveredPartId();
  // 언마운트 시 mouseleave가 오지 않을 수 있으므로 호버 상태를 비운다 (툴바 커서 표시가 남지 않도록)
  useEffect(() => {
    return () => setHoveredPartId(null);
  }, []);
  const [splitPreviewX, setSplitPreviewX] = useState<number | null>(null); // ?? ?? ???? X ??
  const [splitPreviewPartId, setSplitPreviewPartId] = useState<string | null>(null); // ????? ???? ?? ID

  const resetSplitPreview = useCallback(() => {
    setSplitPreviewX(null);
    setSplitPreviewPartId(null);
  }, []);

  const updateSplitPreview = useCallback((partId: string, clientX: number) => {
    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return;

    const part = findMidiPartById(partId);
    if (!part) return;

    const project = getProject();
    const previewX = calculateSplitPreviewX({
      mouseX: clientX - rect.left,
      part,
      pixelsPerSecond,
      timeSignature: timeSignature || getTimeSignature(project),
      ppqn: ppqn || getPpqn(project),
      tempoMap: project.timing?.tempoMap ?? [],
      isQuantizeEnabled: ui.isQuantizeEnabled,
      bpm: bpm ?? getBpm(project)
    });

    if (previewX === null) {
      resetSplitPreview();
      return;
    }

    setSplitPreviewX(previewX);
    setSplitPreviewPartId(partId);
  }, [bpm, pixelsPerSecond, ppqn, resetSplitPreview, timeSignature, ui.isQuantizeEnabled]);

  // ?? ?? ??? ???
  const { handleKey3, handleKey4, handleKey1, handleAltKey } = useCursorModeKeyboard({
    onSplitModeDeactivate: () => {
      resetSplitPreview();
    },
    onAltKeyPress: () => {
      prevAltPressedRef.current = true;
    },
    shouldActivateSplitOnAlt: !isDraggingPart,
    stopPropagation: false,
  });
  
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // ?? ??, ??, select ?? ???? ??? ??? ??? ??
      if (!(e.target instanceof HTMLElement)) return;
      const target = e.target;
      // 키를 직접 쓰는 영역과 열려 있는 대화상자 앞에서는 도구 키가 듣지 않는다.
      if (ownsKeyboard(target) || isModalOpen()) return;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.isContentEditable
      ) {
        return;
      }

      // 2 키로 그리기 도구를 켜고 끈다.
      if (e.key === '2' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        if (!getNoteTool().drawTool) ui.setCursorMode(null);
        setDrawTool(!getNoteTool().drawTool);
        return;
      }

      // 3? ?: splitByKey3 ?? ?? (EventDisplay ?? ??: ???? ? ??)
      if (e.key === '3' || e.key === 'Digit3') {
        handleKey3(e);
        // 3? ?? ??? ? ???? ?? ?? ??? ???? ? ??
        if (!isSplitByKey3Mode(ui.cursorMode) && hoveredPartId && contentRef.current && globalMousePositionRef.current) {
          const part = findMidiPartById(hoveredPartId);
          if (part) {
            const rect = contentRef.current.getBoundingClientRect();
            const x = globalMousePositionRef.current.x - rect.left;
            
            // Tick ?? ?? ?? ?? ?? (SMF ?? ??)
            // props? ?? timeSignature? ?? ???? ?? ???? ?? ? ?? ??
            const project = getProject();
            const partStartTick = part.startTick;
            const partDurationTicks = part.durationTicks;
            const projectTimeSignature = timeSignature || getTimeSignature(project);
            const projectPpqn = ppqn || getPpqn(project);
            const tempoMap = project.timing?.tempoMap ?? [];
            const { startTime: partStartTime, duration: partDuration } = ticksToSecondsPure(
              partStartTick,
              partDurationTicks,
              tempoMap,
              projectTimeSignature,
              projectPpqn
            );
            const partX = partStartTime * pixelsPerSecond;
            const partWidth = partDuration * pixelsPerSecond;
            
            // ?? ??? ??? ??
            if (x >= partX && x <= partX + partWidth) {
              setSplitPreviewX(x);
              setSplitPreviewPartId(part.id);
            }
          }
        }
      }
      // Alt ?: splitByAlt ?? ???? handleMouseMove?? ?? (?? ?? ??)
      // keydown ?????? ???? ??
      // 4? ?: mergeByKey4 ?? ?? (MIDI ???? ????? MIDI ????? ????? ???)
      else if ((e.key === '4' || e.key === 'Digit4') && !ui.editingPartId) {
        handleKey4(e);
      }
      // 1? ?: splitByKey3 ? mergeByKey4 ?? ????
      else if (e.key === '1' || e.key === 'Digit1') {
        handleKey1(e);
      }
    };
    
    const handleKeyUp = (e: KeyboardEvent) => {
      // ?? ??, ??, select ?? ???? ??? ??? ??? ??
      if (!(e.target instanceof HTMLElement)) return;
      const target = e.target;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.isContentEditable
      ) {
        return;
      }

      // Alt ?? ??? ? splitByAlt ?? ????
      if (e.key === 'Alt') {
        if (isSplitByAltMode(ui.cursorMode)) {
          ui.setCursorMode(null);
          resetSplitPreview();
        }
        prevAltPressedRef.current = false;
      }
    };
    
    // ??? ?????? Alt ? ?? ?? (Alt ?? ??? ?? ? ???? ???? keydown ???? ???? ?? ? ??)
    const handleMouseMove = (e: MouseEvent) => {
      // ?? ??? ?? ??
      globalMousePositionRef.current = { x: e.clientX, y: e.clientY };
      
      // ?? ?? ???? ?? ??? ??? split ?? ????? ??
      if (isDraggingPart || isDragging) {
        return;
      }
      
      const wasAltPressed = prevAltPressedRef.current;
      const isAltPressedNow = e.altKey;
      // Alt ? ??? ????? ?? ???? (splitByKey3 ??? ??)
      if (isAltPressedNow !== wasAltPressed && !isSplitByKey3Mode(ui.cursorMode)) {
        prevAltPressedRef.current = isAltPressedNow;
        // Alt ?? ??? ?? ??? ???? ?? ?? splitByAlt ?? ???
        if (isAltPressedNow && hoveredPartId) {
          ui.setCursorMode('splitByAlt');
        } else if (isSplitByAltMode(ui.cursorMode)) {
          ui.setCursorMode(null);
          resetSplitPreview();
        }
      }
      // Alt ?? ??? ??? ??? ???? ??? ?? splitByAlt ?? ????
      if (isAltPressedNow && !hoveredPartId && isSplitByAltMode(ui.cursorMode)) {
        ui.setCursorMode(null);
        resetSplitPreview();
      }
      // Alt ?? ??? ??? ??? ???? ?? splitByAlt ??? ?? ????
      if (!isAltPressedNow && isSplitByAltMode(ui.cursorMode)) {
        ui.setCursorMode(null);
        resetSplitPreview();
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousemove', handleMouseMove);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousemove', handleMouseMove);
    };
  }, [hoveredPartId, ui.cursorMode, ui, handleKey3, handleKey4, handleKey1, handleAltKey, isDraggingPart, isDragging, bpm, timeSignature, ppqn, pixelsPerSecond, contentRef, resetSplitPreview]);

  // split ??? ? ?? ??? ?? ???? ???? ? ????
  useEffect(() => {
    if (!isSplitMode(ui.cursorMode)) {
      resetSplitPreview();
      return;
    }

    const handleGlobalMouseMove = (e: MouseEvent) => {
      if (!hoveredPartId) return;
      updateSplitPreview(hoveredPartId, e.clientX);
    };

    window.addEventListener('mousemove', handleGlobalMouseMove);
    return () => {
      window.removeEventListener('mousemove', handleGlobalMouseMove);
    };
  }, [hoveredPartId, ui.cursorMode, resetSplitPreview, updateSplitPreview]);

  // Alt ?? ??? ??? ??? ? Split ???
  useEffect(() => {
    // splitByKey3 ??? ?? ? ??? ???? ??
    if (isSplitByKey3Mode(ui.cursorMode)) {
      return;
    }
    
    // ??? ??? split ??? ????
    if (isDraggingPart) {
      if (isSplitByAltMode(ui.cursorMode)) {
        ui.setCursorMode(null);
      }
      return;
    }
    
    // splitByAlt ??? ????? ?? ??? ???? ??? ????
    if (!hoveredPartId && isSplitByAltMode(ui.cursorMode)) {
      ui.setCursorMode(null);
    }
  }, [hoveredPartId, isDraggingPart, ui]);

  // ??? ? Ctrl ? ?? ?? (?? ???)
  useEffect(() => {
    if (!isDraggingPart) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // ?? ??, ??, select ?? ???? ??? ??? ??? ??
      if (!(e.target instanceof HTMLElement)) return;
      const target = e.target;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.isContentEditable
      ) {
        return;
      }

      if (e.key === 'Control' || e.key === 'Meta' || e.ctrlKey || e.metaKey) {
        isCtrlPressedRef.current = true;
        setIsCtrlPressedDuringDrag(true);
        ui.setDuplicateModeActive(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      // ?? ??, ??, select ?? ???? ??? ??? ??? ??
      if (!(e.target instanceof HTMLElement)) return;
      const target = e.target;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.isContentEditable
      ) {
        return;
      }

      if (e.key === 'Control' || e.key === 'Meta') {
        isCtrlPressedRef.current = false;
        setIsCtrlPressedDuringDrag(false);
        ui.setDuplicateModeActive(false);
      }
    };

    // ??? ?????? Ctrl ? ?? ??
    const handleMouseMove = (e: MouseEvent) => {
      const wasCtrlPressed = isCtrlPressedRef.current;
      const isCtrlPressedNow = e.ctrlKey || e.metaKey;
      if (wasCtrlPressed !== isCtrlPressedNow) {
        isCtrlPressedRef.current = isCtrlPressedNow;
        setIsCtrlPressedDuringDrag(isCtrlPressedNow);
        ui.setDuplicateModeActive(isCtrlPressedNow);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousemove', handleMouseMove);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousemove', handleMouseMove);
    };
  }, [isDraggingPart, ui]);
  
  // Step 8: ???? ?? ?? ? ??? ??????? useEventDisplayData ? ??? ???

  // ?? ?? ? ?? ??? ????? ???
  // ???? ??? ????? ??? ?? ? ??? ????? ??
  // MIDI ?? ?? ??? ??? ???? ?? (handlePartClick?? ??)

  // MeasureRuler? ??? ?? ?? (??????)
  // ?? ?? ??? ??/??? ?? ??? timeSignature? ???? ??? ?? ?? ??
  // 4/4 ?? ???? 300??? ?? ??? ??
  const totalWidth = useMemo(() => {
    const startPerf = getPerfNow();
    const value = calculateTotalWidth(bpm, pixelsPerSecond, contentEndSeconds);
    const elapsedMs = getPerfNow() - startPerf;
    const now = getPerfNow();
    if (elapsedMs > PERF_LOG_THRESHOLD_MS && now - lastEventDisplayPerfLogAt > PERF_LOG_THROTTLE_MS) {
      lastEventDisplayPerfLogAt = now;
      console.log('[perf] EventDisplay.calculateTotalWidth', {
        elapsedMs: Math.round(elapsedMs),
        bpm,
        pixelsPerSecond,
      });
    }
    return value;
  }, [bpm, pixelsPerSecond, contentEndSeconds]);

  // EventDisplay ??? ??? ?? ? TrackList? ???
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !onScrollSync) return;

    let isScrolling = false;

    const handleScroll = () => {
      if (!isScrolling) {
        isScrolling = true;
        const scrollTop = container.scrollTop;
        onScrollSync(scrollTop);
        requestAnimationFrame(() => {
          isScrolling = false;
        });
      }
    };

    container.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      container.removeEventListener('scroll', handleScroll);
    };
  }, [onScrollSync]);

  // ?????: ?????? ??? ??
  const autoScrollPixelsPerSecondRef = useRef(pixelsPerSecond);
  const autoScrollViewportWidthRef = useRef<number>(0);
  const virtualScrollLeftRef = useRef(0);
  const [visibleWindow, setVisibleWindow] = useState({
    startPx: 0,
    endPx: 0,
    startTime: startTime,
    endTime: startTime,
  });
  const pendingVisibleUpdateRef = useRef<number | null>(null);
  const lastVisibleWindowRef = useRef(visibleWindow);
  const overscanMultiplier = Math.max(0, ui.timelineOverscanMultiplier || 0);

  const updateVisibleWindow = useCallback((scrollLeftPx: number) => {
    const viewportWidth = autoScrollViewportWidthRef.current || containerRef.current?.clientWidth || 0;
    if (viewportWidth <= 0) return;
    const overscan = viewportWidth * overscanMultiplier;
    const startPx = Math.max(0, scrollLeftPx - overscan);
    const endPx = scrollLeftPx + viewportWidth + overscan;
    const startTimeSec = startTime + startPx / pixelsPerSecond;
    const endTimeSec = startTime + endPx / pixelsPerSecond;
    const nextWindow = { startPx, endPx, startTime: startTimeSec, endTime: endTimeSec };
    const prev = lastVisibleWindowRef.current;
    if (prev.startPx === nextWindow.startPx && prev.endPx === nextWindow.endPx) return;
    lastVisibleWindowRef.current = nextWindow;
    setVisibleWindow(nextWindow);
  }, [overscanMultiplier, pixelsPerSecond, startTime]);

  useEffect(() => {
    lastVisibleWindowRef.current = visibleWindow;
  }, [visibleWindow]);

  const scheduleVisibleWindowUpdate = useCallback((scrollLeftPx: number) => {
    if (pendingVisibleUpdateRef.current !== null) {
      return;
    }
    pendingVisibleUpdateRef.current = requestAnimationFrame(() => {
      pendingVisibleUpdateRef.current = null;
      updateVisibleWindow(scrollLeftPx);
    });
  }, [updateVisibleWindow]);

  // ?? ??? ??? (MeasureRuler? ??? ??)
  // container? bottomScrollbar? ????? ???
  useEffect(() => {
    if (!contentRef.current || !containerRef.current) return;

    const content = contentRef.current;
    const bottomScrollbar = document.getElementById('timeline-scrollbar');
    
    if (!content || !bottomScrollbar) return;

    let isUpdating = false;

    // ?? ????? ???? ???? container? ???
    const handleBottomScrollbarScroll = (e: Event) => {
      if (isUpdating) return;
      const target = e.target;
      if (target && target instanceof HTMLElement && target === bottomScrollbar) {
        isUpdating = true;
        const scrollLeft = target.scrollLeft;
        virtualScrollLeftRef.current = scrollLeft;
        content.style.transform = `translateX(-${scrollLeft}px)`;
        scheduleVisibleWindowUpdate(scrollLeft);
        requestAnimationFrame(() => {
          isUpdating = false;
        });
      }
    };
    bottomScrollbar.addEventListener('scroll', handleBottomScrollbarScroll);

    return () => {
      bottomScrollbar.removeEventListener('scroll', handleBottomScrollbarScroll);
    };
  }, [scheduleVisibleWindowUpdate, totalWidth]);

  useEffect(() => {
    autoScrollPixelsPerSecondRef.current = pixelsPerSecond;
  }, [pixelsPerSecond]);

  useEffect(() => {
    scheduleVisibleWindowUpdate(virtualScrollLeftRef.current);
  }, [pixelsPerSecond, scheduleVisibleWindowUpdate, startTime]);

  useEffect(() => {
    scheduleVisibleWindowUpdate(virtualScrollLeftRef.current);
  }, [overscanMultiplier, scheduleVisibleWindowUpdate]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateViewportWidth = () => {
      const nextWidth = container.clientWidth;
      if (nextWidth > 0 && nextWidth !== autoScrollViewportWidthRef.current) {
        autoScrollViewportWidthRef.current = nextWidth;
      }
    };

    updateViewportWidth();
    scheduleVisibleWindowUpdate(virtualScrollLeftRef.current);

    if (typeof ResizeObserver !== 'undefined') {
      const resizeObserver = new ResizeObserver(() => {
        updateViewportWidth();
        scheduleVisibleWindowUpdate(virtualScrollLeftRef.current);
      });
      resizeObserver.observe(container);
      return () => {
        resizeObserver.disconnect();
      };
    }

    const handleResize = () => updateViewportWidth();
    scheduleVisibleWindowUpdate(virtualScrollLeftRef.current);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [scheduleVisibleWindowUpdate]);

  // 오토스크롤: 재생 시간을 React 상태로 구독하지 않고 effect 안에서 직접 구독한다.
  // (재생 중 매 프레임마다 EventDisplay/TimelineView 전체가 다시 렌더링되지 않도록)
  // 오토스크롤이 꺼져 있거나 디버그용 타임라인 렌더 고정(freeze)이 켜져 있으면 구독하지 않는다.
  useEffect(() => {
    if (!ui.isAutoScrollEnabled || ui.freezeTimelineRender) {
      return;
    }

    const followPlayhead = (playbackTime: number) => {
      const container = containerRef.current;
      const content = contentRef.current;
      const bottomScrollbar = document.getElementById('timeline-scrollbar');
      if (!container || !content || !bottomScrollbar) {
        return;
      }

      const viewportWidth = autoScrollViewportWidthRef.current || container.clientWidth;
      if (viewportWidth <= 0) {
        return;
      }
      if (autoScrollViewportWidthRef.current !== viewportWidth) {
        autoScrollViewportWidthRef.current = viewportWidth;
      }

      const currentScrollLeft = virtualScrollLeftRef.current;
      const playheadPixelX = (playbackTime - startTime) * autoScrollPixelsPerSecondRef.current;
      const viewStart = currentScrollLeft;
      const viewEnd = currentScrollLeft + viewportWidth;

      if (playheadPixelX < viewStart || playheadPixelX > viewEnd) {
        const maxScrollLeft = Math.max(0, container.scrollWidth - viewportWidth);
        const targetScrollLeft = Math.min(
          maxScrollLeft,
          Math.max(0, playheadPixelX)
        );
        virtualScrollLeftRef.current = targetScrollLeft;
        content.style.transform = `translateX(-${targetScrollLeft}px)`;
        bottomScrollbar.scrollLeft = targetScrollLeft;
        scheduleVisibleWindowUpdate(targetScrollLeft);
      }
    };

    // 켜지는 순간(또는 freeze 해제, 시작 시간 변경)에도 현재 위치를 한 번 맞춘다.
    return subscribePlaybackTime(followPlayhead);
  }, [scheduleVisibleWindowUpdate, startTime, ui.isAutoScrollEnabled, ui.freezeTimelineRender]);

  // ?? ??? ?? (??????)
  // ?? ????? ??? ?? ?? ?? ??
  // props? ?? timeSignature? ???? ?? ???? ?? ? ?? ??
  const measureMarkers = useMemo<MeasureMarker[]>(() => {
    const startPerf = getPerfNow();
    const markers = calculateMeasureMarkersInRange(
      grid,
      pixelsPerSecond,
      startTime,
      visibleWindow.startTime,
      visibleWindow.endTime
    );
    const elapsedMs = getPerfNow() - startPerf;
    const now = getPerfNow();
    if (elapsedMs > PERF_LOG_THRESHOLD_MS && now - lastEventDisplayPerfLogAt > PERF_LOG_THROTTLE_MS) {
      lastEventDisplayPerfLogAt = now;
      console.log('[perf] EventDisplay.calculateMeasureMarkersInRange', {
        elapsedMs: Math.round(elapsedMs),
        bpm,
        pixelsPerSecond,
        measures: markers.length,
      });
    }
    return markers;
  }, [bpm, grid, pixelsPerSecond, startTime, visibleWindow.endTime, visibleWindow.startTime]);

  // Step 9.2: ????? ?? ????? TimelineView ??? ???

  // ????? ?? ?? (??????)

  // Ctrl+???? ?? ??
  const [dragStart, setDragStart] = useState<{ x: number; y: number; trackId: string; draw: boolean } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);
  const [editingPartId, setEditingPartId] = useState<string | null>(null);
  
  // ???? ??
  const [isSelectingClips, setIsSelectingClips] = useState(false);
  const [selectionStart, setSelectionStart] = useState<{ x: number; y: number } | null>(null);
  const [selectionEnd, setSelectionEnd] = useState<{ x: number; y: number } | null>(null);
  const justFinishedMarqueeSelectionRef = useRef(false); // ????? ?? ?????? ??
  const marqueeClickResetTimerRef = useRef<number | null>(null);
  
  // ??? ?? ??? ??
    
  // ?? ???? ??
  const [isResizingPart, setIsResizingPart] = useState(false);
  const [resizePartId, setResizePartId] = useState<string | null>(null);
  const [resizeSide, setResizeSide] = useState<'left' | 'right' | null>(null);
  const [resizeStart, setResizeStart] = useState<{ x: number; originalDurationTicks: number; originalStartTick: number } | null>(null);
  const [resizePreview, setResizePreview] = useState<{ startTick: number; durationTicks: number } | null>(null);

  const discardPendingPartUpdate = useCallback(() => {
    if (pendingUpdateTimerRef.current === null) {
      return;
    }

    window.clearTimeout(pendingUpdateTimerRef.current);
    pendingUpdateTimerRef.current = null;
    pendingHistoryEntriesRef.current = null;
    isHistoryFlushedRef.current = false;
  }, []);

  const resetPartResizeState = useCallback(() => {
    setIsResizingPart(false);
    setResizePartId(null);
    setResizeSide(null);
    setResizeStart(null);
    setResizePreview(null);
  }, []);

  const resetPartDragState = useCallback(() => {
    const resetState = createPartDragResetState();

    ui.setIsDraggingPart(false);
    setDraggedPartId(resetState.draggedPartId);
    setDraggedPartsInfo(resetState.draggedPartsInfo);
    setPartDragStart(resetState.partDragStart);
    partDragOffsetRef.current = resetState.partDragOffset;
    setPartDragOffset(resetState.partDragOffset);
    setIsTrackMovingMode(resetState.isTrackMovingMode);
    setIsCtrlPressedDuringDrag(resetState.isCtrlPressedDuringDrag);
    dragOriginRef.current = null;
    ui.setDuplicateModeActive(false);
    setHasDraggedPart(resetState.hasDraggedPart);
  }, [ui]);

  const finishMarqueeSelection = useCallback(() => {
    setIsSelectingClips(false);
    setSelectionStart(null);
    setSelectionEnd(null);
    justFinishedMarqueeSelectionRef.current = true;

    if (marqueeClickResetTimerRef.current !== null) {
      window.clearTimeout(marqueeClickResetTimerRef.current);
    }

    marqueeClickResetTimerRef.current = window.setTimeout(() => {
      justFinishedMarqueeSelectionRef.current = false;
      marqueeClickResetTimerRef.current = null;
    }, 100);
  }, []);

  useEffect(() => () => {
    if (marqueeClickResetTimerRef.current !== null) {
      window.clearTimeout(marqueeClickResetTimerRef.current);
      marqueeClickResetTimerRef.current = null;
    }
  }, []);

  // ???? ? ?? ??
  useEffect(() => {
    if (isResizingPart) {
      document.body.style.cursor = 'none';
      return () => {
        document.body.style.cursor = '';
      };
    }
  }, [isResizingPart]);

  // merge ??? ? ??? ???? ??
  useEffect(() => {
    if (ui.cursorMode === 'mergeByKey4') {
      // ??? ??? ?? SVG ??? URL ??
      const svg = `
        <svg width="24" height="24" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 2 L22 12 L12 22 L2 12 Z" fill="black" stroke="white" stroke-width="1"/>
        </svg>
      `;
      const svgBlob = new Blob([svg], { type: 'image/svg+xml' });
      const url = URL.createObjectURL(svgBlob);
      const cursorStyle = `url(${url}) 12 12, crosshair`;
      
      document.body.style.cursor = cursorStyle;
      return () => {
        document.body.style.cursor = '';
        URL.revokeObjectURL(url);
      };
    }
  }, [ui.cursorMode]);

  // 두 지점이 걸친 마디를 채우는 파트의 범위. 첫 지점이 파트 위라면 null이다.
  const barPartRange = useCallback((trackId: string, anchorX: number, otherX: number) => {
    const project = getProject();
    const signature = timeSignature || getTimeSignature(project);
    const resolution = ppqn || getPpqn(project);
    const tickAt = (x: number) => secondsToTicksPure(
      Math.max(0, x / pixelsPerSecond), 0, project.timing?.tempoMap ?? [], signature, resolution).startTick;
    const barTicks = resolution * 4 * signature[0] / signature[1];
    return calculateBarPart(tickAt(anchorX), tickAt(otherX), barTicks, findMidiPartsByTrackId(trackId));
  }, [pixelsPerSecond, timeSignature, ppqn]);

  const createBarPart = useCallback((trackId: string, anchorX: number, otherX: number) => {
    const range = barPartRange(trackId, anchorX, otherX);
    if (!range) return;
    const id = `part-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    addMidiPart({ id, trackId, ...range, notes: [] });
    ui.setSelectedClipIds(new Set([id]));
    onTrackSelect?.(trackId);
  }, [barPartRange, ui, onTrackSelect]);

  const handleLaneDoubleClick = (e: React.MouseEvent, trackId: string) => {
    if (ui.cursorMode !== null || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (isAudioTrack(findTrackById(trackId))) return;
    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    createBarPart(trackId, x, x);
  };

  const handleMouseDown = (e: React.MouseEvent, trackId: string) => {
    // Alt ?? ??? ?? ?? ??? ?? (? ?? ??)
    if (e.altKey || (drawTool && e.button === 0)) {
      e.preventDefault();
      e.stopPropagation(); // split ?? ??? ??
      const rect = contentRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (!e.altKey) {
        ui.clearSelectedClipIds();
        onTrackSelect?.(trackId);
      }
      
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      setIsDragging(true);
      setDragStart({ x, y, trackId, draw: !e.altKey });
      setDragCurrent({ x, y });
    } else {
      // ?? ????? ?? ??? ???? ?? (??? ????? ????? ??)
      // ?? ??? ??
      if (onTrackSelect && selectedTrackId !== trackId) {
        onTrackSelect(trackId);
      }
      
      // ??? ?? ? ?? ?? ? ?? ??
      ui.clearSelectedClipIds();
    }
  };

  // ? ?? ??? ?? ? ?? ?? ?? (??? ?? ?? ??)
  const handleContentMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // ?? ??? ??
    if (e.button !== 0) {
      return;
    }
    
    // ???? ??? ?? ? ??? ??? ???? ??
    if (!(e.target instanceof HTMLElement)) {
      return;
    }
    const target = e.target;
    
    const clipClosest = target.closest(`.${styles.clip}`);
    const trackClosest = target.closest(`.${styles.eventTrack}`);

    const rect = contentRef.current?.getBoundingClientRect();
    if (rect) {
      const x = e.clientX - rect.left;
      void x;
    }
    
    // ??? ??? ??? ?? (?? ????? ??)
    if (clipClosest) {
      return;
    }
    
    // ?? ?? ??? ? ??? ??? ??? ?? ?? ?? (??? ????? ???? ??)
    // eventContent ??? ?????, measureDivider? ?????, ?? ?? ??? ? ??? ??? ?? ??
    const isCurrentTarget = target === e.currentTarget;
    const hasMeasureDivider = target.classList.contains(styles.measureDivider);
    const isTrackLaneEmptySpace = trackClosest !== null; // ?? ?? ??? ? ??
    
    if (isCurrentTarget || hasMeasureDivider || isTrackLaneEmptySpace) {
      // Alt ?? ??? ??? ??? ?? ?? ??? ??? ? ???? ??
      if (e.altKey) {
        return;
      }
      
      // ?? ?? ??
      const rect = contentRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }
      
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      setIsSelectingClips(true);
      setSelectionStart({ x, y });
      setSelectionEnd({ x, y });
      
      // ?? ?? ??
      ui.clearSelectedClipIds();
      
      // ?? ??? ?? (??? ?? ?)
      if (onTrackSelect) {
        onTrackSelect(null);
      }
    }
  }, [contentRef, ui, onTrackSelect]);

  // ? ?? ?? ? ??? ??
  const handleContentClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // ????? ?? ?????? click ??? ??
    if (justFinishedMarqueeSelectionRef.current) {
      justFinishedMarqueeSelectionRef.current = false;
      if (marqueeClickResetTimerRef.current !== null) {
        window.clearTimeout(marqueeClickResetTimerRef.current);
        marqueeClickResetTimerRef.current = null;
      }
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    
    // ???? ??? ?? ? ??? ??? ???? ??? ??
    if (!(e.target instanceof HTMLElement)) return;
    const target = e.target;
    // eventContent ??? ?????, measureDivider? ??? ??
    if ((target === e.currentTarget || target.classList.contains(styles.measureDivider)) && onTrackSelect) {
      onTrackSelect(null);
      // ?? ??? ??
      ui.clearSelectedClipIds();
    }
  }, [onTrackSelect, ui]);

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging && dragStart && dragCurrent) {
      const rect = contentRef.current?.getBoundingClientRect();
      if (!rect) return;
      
      const x = e.clientX - rect.left;
      setDragCurrent({ x, y: dragCurrent.y });
    }
    
    
    // ???? ??? ?
    if (isDraggingPart && partDragStart) {
      const rect = contentRef.current?.getBoundingClientRect();
      if (!rect) return;
      
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      let offsetX = x - partDragStart.x;
      const offsetY = y - partDragStart.y;
      
      // ????? ????? ??? ??? ??? ??
      if (ui.isQuantizeEnabled && draggedPartId) {
        const basePart = findMidiPartById(draggedPartId);
        if (basePart) {
          // ?? startTime ?? (tick ??)
          // props? ?? timeSignature? ?? ???? ?? ???? ?? ? ?? ??
          const projectTimeSignature = timeSignature || getTimeSignature(project);
          const projectPpqn = ppqn || getPpqn(project);
          const tempoMap = project.timing?.tempoMap ?? [];
          const { startTime: currentStartTime } = ticksToSecondsPure(
            partDragStart.partStartTick,
            basePart.durationTicks,
            tempoMap,
            projectTimeSignature,
            projectPpqn
          );
          
          // ?? startTime + offset? ?? ??? ??
          const rawStartTime = currentStartTime + offsetX / pixelsPerSecond;
          const snappedStartTime = grid.snapTime(rawStartTime);
          
          // ??? ??? ?? ?? ????? ??
          offsetX = (snappedStartTime - currentStartTime) * pixelsPerSecond;
        }
      }
      
      // ?? ?? ?? ????? ???? ?? (5px ??)
      if (Math.abs(offsetX) > 5 || Math.abs(offsetY) > 5) {
        setHasDraggedPart(true);
      }
      
      // ??? ?? ? x?? y? ? ? ?? ??? ? ??
      // x??? ? ?? ????? ?? ????? ??
      // ?? ? ?? ?? ??: Y ???? ??? ?? ? ?? ??
      const absOffsetY = Math.abs(offsetY);
      const MIN_MOVE_THRESHOLD = 5;
      
      // ?? ?? ???? ??? ?? (isTrackMovingMode? true?? Y ???? ?? ??)? ?? ??
      // ??? ?? ?? ???? ??? ? x???? ???? ??? ???? ??
      let shouldAllowTrackMoving = false;
      
      if (isTrackMovingMode && Math.abs(partDragOffsetRef.current.y) > 0) {
        // ?? ?? ???? ??? ??: ?? ??
        shouldAllowTrackMoving = true;
      } else if (absOffsetY > MIN_MOVE_THRESHOLD) {
        // Y ???? ???? ??? ?? ? ?? ??
        setIsTrackMovingMode(true);
        shouldAllowTrackMoving = true;
      } else {
        // Y ???? ??? ??? ?? ????? ??
        setIsTrackMovingMode(false);
        shouldAllowTrackMoving = false;
      }
      
      // ?? ? ?? ??? ??? Y ???? 0?? ?? (??????? ???? ??)
      // shouldAllowTrackMoving? ???? ?? ???? ?? ?? ??
      const finalOffsetY = shouldAllowTrackMoving ? offsetY : 0;
      
      const newOffset = { x: offsetX, y: finalOffsetY };
      partDragOffsetRef.current = newOffset; // ref? ?? ??
      setPartDragOffset(newOffset);
    }
    
  };

  const handleMouseUp = useCallback(() => {
    if (isDragging && dragStart && dragCurrent) {
      if (dragStart.draw) {
        if (Math.abs(dragCurrent.x - dragStart.x) > UI_CONSTANTS.DRAG_MOVE_THRESHOLD) {
          createBarPart(dragStart.trackId, dragStart.x, dragCurrent.x);
        }
        setIsDragging(false);
        setDragStart(null);
        setDragCurrent(null);
        return;
      }
      // ?? ??
      const startTime = Math.min(dragStart.x, dragCurrent.x) / pixelsPerSecond;
      const endTime = Math.max(dragStart.x, dragCurrent.x) / pixelsPerSecond;
      const duration = endTime - startTime;
      
      if (duration > TIMELINE_CONSTANTS.MIN_CLIP_DURATION) {
        // Tick ?? ?? ?? (SMF ?? ??)
        // props? ?? timeSignature? ?? ???? ?? ???? ?? ? ?? ??
        const project = getProject();
        const finalStartTime = Math.max(0, startTime);
        const projectTimeSignature = timeSignature || getTimeSignature(project);
        const projectPpqn = ppqn || getPpqn(project);
        const tempoMap = project.timing?.tempoMap ?? [];
        const { startTick: partStartTick, durationTicks: partDurationTicks } = secondsToTicksPure(
          finalStartTime,
          duration,
          tempoMap,
          projectTimeSignature,
          projectPpqn
        );
        
        // Tick ?? ?? ?? (SMF ?? ??)
        const newPart: MidiPart = {
          id: `part-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          trackId: dragStart.trackId,
          startTick: partStartTick,
          durationTicks: partDurationTicks,
          notes: [],
        };
        
        addMidiPart(newPart);
        // pub-sub? ???? ??????? forceUpdate ???
      }
      
      setIsDragging(false);
      setDragStart(null);
      setDragCurrent(null);
    }
  }, [isDragging, dragStart, dragCurrent, pixelsPerSecond, timeSignature, ppqn, createBarPart]);

  // ?? ?? ?? ?? (????? ?? ?? ??? ?? ??)
  const calculateDropPosition = useCallback(() => {
    if (!isDraggingPart || !partDragStart || !draggedPartId || draggedPartsInfo.length === 0) {
      return null;
    }

    const basePart = findMidiPartById(draggedPartId);
    if (!basePart) {
      return null;
    }

    const project = getProject();
    const effectiveBpm = bpm ?? getBpm(project);
    const effectiveTimeSignature = timeSignature || getTimeSignature(project);
    const effectivePpqn = ppqn || getPpqn(project);

    const position = calculatePartDropPosition({
      partDragStart,
      partDragOffset: partDragOffsetRef.current,
      draggedPartsInfo,
      pixelsPerSecond,
      tracks,
      trackHeights,
      isTrackMovingMode: isTrackMovingMode && contentRef.current !== null,
      isQuantizeEnabled: ui.isQuantizeEnabled,
      bpm: effectiveBpm,
      tempoMap: project.timing?.tempoMap,
      timeSignature: effectiveTimeSignature,
      ppqn: effectivePpqn,
    });
    // 파트는 오디오 트랙에 놓을 수 없으므로 원래 트랙에 둡니다.
    return position && {
      ...position,
      partDropPositions: position.partDropPositions.map(drop => isAudioTrack(findTrackById(drop.newTrackId))
        ? { ...drop, newTrackId: draggedPartsInfo.find(info => info.partId === drop.partId)!.originalTrackId }
        : drop),
    };
  }, [isDraggingPart, partDragStart, draggedPartId, draggedPartsInfo, pixelsPerSecond, tracks, trackHeights, isTrackMovingMode, ui.isQuantizeEnabled, bpm, timeSignature, ppqn]);

  // ???? ??? ?? ???
  const handlePartMouseUp = useCallback(() => {
    if (!isDraggingPart || !partDragStart || !draggedPartId || draggedPartsInfo.length === 0) {
      return;
    }

    // MidiEditor? ????? ??? ????? ???? ?? ??? ??? (MidiEditor? ?? ? ???? ???? ??? ? ??)
    if (editingPartId) {
      resetPartDragState();
      return;
    }
    
    // ??? ???? ???? ???? ??? ????? ?????? ??
    if (!hasDraggedPart) {
      resetPartDragState();
      return;
    }
    
    // ?? ?? ?? (?? ?? ??)
    const dropPosition = calculateDropPosition();
    
    if (!dropPosition) {
      resetPartDragState();
      return;
    }

    const { partDropPositions } = dropPosition;
    
    // ????? ?? ?? ?? (tick ??)
    const partUpdates: Array<{ partId: string; updates: Partial<MidiPart> }> = [];
    
    partDropPositions.forEach(({ partId, newStartTick, newTrackId }) => {
      const originalPartInfo = draggedPartsInfo.find(info => info.partId === partId);
      const originalTrackId = originalPartInfo?.originalTrackId;
      
      // ?? ???? ?? ???? ???? ?? ???? ??? (??? ??)
      // ??? ??? ???? ??? ??? ???? ???? ???? ???
      if (!isCtrlPressedDuringDrag && newTrackId === originalTrackId) {
        // ?? ???? ??? ???? ??? ???? ??
        // ??? ??? ??? ??? ??
        const part = findMidiPartById(partId);
        if (part && part.startTick === newStartTick && part.trackId === newTrackId) {
          return; // ????? ??? ??
        }
      }
      
      partUpdates.push({
        partId,
        updates: {
          startTick: newStartTick,
          trackId: newTrackId,
        },
      });
    });
    
    // ???? ? ??? ???? ???? ??? ?? (???? ?? ???? ?)
    const historyEntries = preparePartLevelHistoryEntries(partUpdates);
    
    // ??? ??? ?? ?? (skipHistory=true? ????? ???? ??)
    if (isCtrlPressedDuringDrag) {
      // Ctrl ?? ?????? ?? (??? ?? ????? ???)
      // ?? ??? ??? ???? ???? ?? ?? cloneMultipleMidiParts ??
      // props? ?? timeSignature? ?? ???? ?? ???? ?? ? ?? ??
      const project = selectProject();
      const projectTimeSignature = timeSignature || getTimeSignature(project);
      const projectPpqn = ppqn || getPpqn(project);
      const clones = partDropPositions.map(({ partId, newStartTick, newTrackId }) => {
        // cloneMultipleMidiParts? measureStart? ???, ????? tick?? ???
        // tick? measure? ???? ?? (?? ???)
        const { measureStart } = ticksToMeasurePure(newStartTick, 0, projectTimeSignature, projectPpqn);
        return { partId, newMeasureStart: measureStart, newTrackId };
      });
      
      let newPartIds: string[] = [];
      groupPartHistory(() => {
        newPartIds = cloneMultipleMidiParts(clones);
        newPartIds = [...newPartIds, ...moveSelectedClips(ui.selectedClipIds, dropPosition.baseTickDelta, true)];
      });
      
      if (newPartIds.length > 0) {
        ui.setSelectedClipIds(new Set(newPartIds));
        // ??? flash ??
        ui.setDuplicateFlashActive(true);
        setTimeout(() => {
          ui.setDuplicateFlashActive(false);
        }, 200);
      }
      // ??? ????? ???? ????? ?? ?? ???
    } else {
      // ?? ??: ?? ???? (????? ??? ??)
      if (partUpdates.length > 0) {
        updateMultipleMidiParts(partUpdates, true); // skipHistory=true
      }
      
      // ??? ???? ?? (???? ???)
      // ?? ???? ??? ??
      if (pendingUpdateTimerRef.current !== null) {
        window.clearTimeout(pendingUpdateTimerRef.current);
        pendingUpdateTimerRef.current = null;
      }
      
      // ???? ???? ref? ??
      // 조각도 함께 옮기면 둘을 바로 한 단계로 기록합니다.
      if (getAudioClips().some(clip => ui.selectedClipIds.has(clip.id))) {
        groupPartHistory(() => {
          addPartLevelHistoryEntry({ type: 'updateMultipleParts', updates: historyEntries });
          moveSelectedClips(ui.selectedClipIds, dropPosition.baseTickDelta, false);
        });
        resetPartDragState();
        return;
      }
      pendingHistoryEntriesRef.current = { generation: getHistoryGeneration(), updates: historyEntries };
      isHistoryFlushedRef.current = false;
      
      // 300ms ?? ???? ?? (???? ?? ??)
      pendingUpdateTimerRef.current = window.setTimeout(() => {
        pendingUpdateTimerRef.current = null;
        
        // ????? ?? ?????? ?? ?? ??
        if (!isHistoryFlushedRef.current && pendingHistoryEntriesRef.current) {
          addPartLevelHistoryEntry({
            type: 'updateMultipleParts',
            updates: pendingHistoryEntriesRef.current.updates
          }, pendingHistoryEntriesRef.current.generation);
          pendingHistoryEntriesRef.current = null;
        }
      }, 300);
    }
    
    // ?? ?? ??? (UI ??? ??)
    resetPartDragState();
  }, [isDraggingPart, partDragStart, draggedPartId, draggedPartsInfo, hasDraggedPart, isCtrlPressedDuringDrag, ui, editingPartId, calculateDropPosition, ppqn, timeSignature, resetPartDragState]);

  useEffect(() => {
    const handleGlobalMouseMove = (e: MouseEvent) => {
      // ??? ?? ??? ?
      
      if (isDragging && dragStart && dragCurrent) {
        const rect = contentRef.current?.getBoundingClientRect();
        if (!rect) return;
        
        const x = e.clientX - rect.left;
        setDragCurrent({ x, y: dragCurrent.y });
      }
      
      // ???? ?
      if (isSelectingClips && selectionStart && contentRef.current) {
        const rect = contentRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        setSelectionEnd({ x, y });
        
        // ?? ?? ?? ?? ??
        const selectRect = calculateSelectionRectangle(selectionStart, { x, y });
        
        const currentProject = getProject();
        const projectTimeSignature = timeSignature || getTimeSignature(currentProject);
        const projectPpqn = ppqn || getPpqn(currentProject);
        const selectedIds = calculateMarqueeSelectedPartIds({
          selectionRectangle: selectRect,
          tracks: currentProject.tracks,
          midiParts: [
            ...currentProject.midiParts,
            ...(currentProject.audioClips ?? []).map(clip => ({
              id: clip.id, trackId: clip.trackId, ...clipSpan(currentProject, clip),
            })),
          ],
          trackHeights,
          tempoMap: currentProject.timing?.tempoMap ?? [],
          timeSignature: projectTimeSignature,
          ppqn: projectPpqn,
          pixelsPerSecond,
        });
        
        ui.setSelectedClipIds(selectedIds);
      }
      
      // ?? ???? ? (????)
      if (isResizingPart && resizePartId && resizeStart && resizeSide && contentRef.current) {
        const rect = contentRef.current.getBoundingClientRect();
        if (!rect) return;
        
        const x = e.clientX - rect.left;
        if (!resizePartId) return;
        const part = findMidiPartById(resizePartId);
        if (!part) return;
        
        const project = getProject();
        const preview = calculatePartResizePreview({
          resizeSide,
          resizeStart,
          mouseX: x,
          timelineStartTime: startTime,
          pixelsPerSecond,
          tempoMap: project.timing?.tempoMap ?? [],
          timeSignature: timeSignature || getTimeSignature(project),
          ppqn: ppqn || getPpqn(project),
          isQuantizeEnabled: ui.isQuantizeEnabled,
          minDurationTicks: MIDI_CONSTANTS.MIN_NOTE_DURATION_TICKS,
        });

        if (preview) {
          setResizePreview(preview);
        }
      }
      
      // ?? ??? ?
      if (isDraggingPart && partDragStart) {
        const rect = contentRef.current?.getBoundingClientRect();
        if (!rect) return;
        
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        
        let offsetX = x - partDragStart.x;
        const offsetY = y - partDragStart.y;
        
        // ????? ????? ??? ??? ??? ??
        if (ui.isQuantizeEnabled && draggedPartId) {
          const basePart = findMidiPartById(draggedPartId);
          if (basePart) {
            const project = getProject();
            // ?? startTime ?? (tick ??)
            // props? ?? timeSignature? ?? ???? ?? ???? ?? ? ?? ??
            const projectTimeSignature = timeSignature || getTimeSignature(project);
            const projectPpqn = ppqn || getPpqn(project);
            const tempoMap = project.timing?.tempoMap ?? [];
            const { startTime: currentStartTime } = ticksToSecondsPure(
              partDragStart.partStartTick,
              basePart.durationTicks,
              tempoMap,
              projectTimeSignature,
              projectPpqn
            );
            
            // ?? startTime + offset? ?? ??? ??
            const rawStartTime = currentStartTime + offsetX / pixelsPerSecond;
            const snappedStartTime = grid.snapTime(rawStartTime);
            
            // ??? ??? ?? ?? ????? ??
            offsetX = (snappedStartTime - currentStartTime) * pixelsPerSecond;
          }
        }
        
        // ?? ?? ?? ????? ???? ?? (5px ??)
        if (Math.abs(offsetX) > 5 || Math.abs(offsetY) > 5) {
          setHasDraggedPart(true);
        }
        
        // Y ?? ??? 30px ???? ?? ? ?? ?? ???
        const TRACK_MOVE_THRESHOLD = 30;
        if (Math.abs(offsetY) > TRACK_MOVE_THRESHOLD) {
          setIsTrackMovingMode(true);
        }
        
        // ?? ? ?? ??? ??? Y ???? 0?? ?? (??????? ???? ??)
        const finalOffsetY = isTrackMovingMode ? offsetY : 0;
        
        const newOffset = {
          x: offsetX,
          y: finalOffsetY,
        };
        
        // ref? ?? ?? (calculateDropPosition?? ?? ?? ???? ??)
        partDragOffsetRef.current = newOffset;
        setPartDragOffset(newOffset);
      }
    };

    const handleGlobalMouseUp = () => {
      if (isDragging) {
        handleMouseUp();
      }
      if (isDraggingPart) {
        handlePartMouseUp();
      }
      if (isSelectingClips) {
        // merge ??? ? ??? ???? merge
        if (ui.cursorMode === 'mergeByKey4' && selectionStart && selectionEnd) {
          const selectedIds = Array.from(ui.selectedClipIds);
          if (selectedIds.length >= 2) {
            // ?? ??? ?? ???? merge ??
            const parts = selectedIds.map(id => findMidiPartById(id)).filter((p): p is MidiPart => p !== undefined);
            if (parts.length >= 2) {
              // ?? ??? ?? ??? ??? ??
              const firstTrackId = parts[0].trackId;
              const allSameTrack = parts.every(p => p.trackId === firstTrackId);
              if (allSameTrack) {
                const result = mergeMidiParts(selectedIds);
                if (result) {
                  ui.setSelectedClipIds(new Set([result.mergedPartId]));
                }
              }
            }
          }
        }
        
        finishMarqueeSelection();
      }
      // ???? ?? - ????? ?? ??
      // MidiEditor? ????? ???? ??? ???? ?? (MidiEditor? ?? ? ???? ???? ??? ? ??)
      if (isResizingPart && resizePartId && resizePreview && resizeStart && resizeSide && !editingPartId) {
        const part = findMidiPartById(resizePartId);
        if (part) {
          if (resizeSide === 'right') {
            // ??? ? ????: ?? ??? ??
            updateMidiPart(resizePartId, {
              durationTicks: resizePreview.durationTicks
            });
          } else {
            trimMidiPartStart(resizePartId, resizePreview.startTick, resizePreview.durationTicks);
          }
        }
        
        resetPartResizeState();
      } else if (isResizingPart && editingPartId) {
        // MidiEditor? ???? ? ???? ??? ??? (????? ???? ??)
        resetPartResizeState();
      }
    };

    if (isDragging || isDraggingPart || isSelectingClips || isResizingPart) {
      document.addEventListener('mousemove', handleGlobalMouseMove);
      document.addEventListener('mouseup', handleGlobalMouseUp);
      // 창이 포커스를 잃으면 mouseup이 오지 않을 수 있으므로 놓은 것으로 처리한다.
      window.addEventListener('blur', handleGlobalMouseUp);
    }

    return () => {
      document.removeEventListener('mousemove', handleGlobalMouseMove);
      document.removeEventListener('mouseup', handleGlobalMouseUp);
      window.removeEventListener('blur', handleGlobalMouseUp);
    };
  }, [isDragging, dragStart, dragCurrent, pixelsPerSecond, isDraggingPart, partDragStart, draggedPartId, isTrackMovingMode, handleMouseUp, handlePartMouseUp, ui.isQuantizeEnabled, bpm, timeSignature, ppqn, isSelectingClips, selectionStart, selectionEnd, trackHeights, ui, startTime, isResizingPart, resizePartId, resizeStart, resizeSide, resizePreview, editingPartId, resetPartResizeState, finishMarqueeSelection, grid]);

  // ???? ??? ?? ???
  const handlePartMouseDown = useCallback((partId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    
    // ???? ??: ??? ?????? 500ms ??? ?????? ???? ??? ???? ??
    const now = Date.now();
    const timeSinceLastClick = now - lastClickTimeRef.current;
    if (timeSinceLastClick < 500) {
      // ??????? ??? ???? ??
      return;
    }
    lastClickTimeRef.current = now;

    // Ctrl ? ?? ??? (??? ?? ?)
    setIsCtrlPressedDuringDrag(false);

    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return;

    const part = findMidiPartById(partId);
    if (!part) return;

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    // Tick ?? ?? ?? ??? ?? ?? (SMF ?? ??)
    // props? ?? timeSignature? ?? ???? ?? ???? ?? ? ?? ??
    const project = getProject();
    const partStartTick = part.startTick;
    const partDurationTicks = part.durationTicks;
    const projectTimeSignature = timeSignature || getTimeSignature(project);
    const projectPpqn = ppqn || getPpqn(project);
    const tempoMap = project.timing?.tempoMap ?? [];
    const { startTime: partStartTime, duration: partDuration } = ticksToSecondsPure(
      partStartTick,
      partDurationTicks,
      tempoMap,
      projectTimeSignature,
      projectPpqn
    );
    const partX = partStartTime * pixelsPerSecond;
    const partWidth = partDuration * pixelsPerSecond;
    const partRight = partX + partWidth;
    
    // ???? ?? ?? ?? (?? ??? ??, ?? ??? ???? ?? ??, ?? ???)
    const isLeftResize = x >= partX - RESIZE_HANDLE_WIDTH_PX / 2 && x <= partX + RESIZE_HANDLE_WIDTH_PX / 2;
    const isRightResize = x >= partRight - RESIZE_HANDLE_WIDTH_PX / 2 && x <= partRight + RESIZE_HANDLE_WIDTH_PX / 2;
    
    // Split ?? + ?? = Split
    if (e.altKey || isSplitMode(ui.cursorMode)) {
      e.preventDefault();
      
      // ??? ??? ???? ??? measure ??
      const relativeSplitMeasure = calculateSplitMeasure(
        x,
        part,
        partX,
        partStartTime,
        partDuration,
        pixelsPerSecond,
        projectTimeSignature,
        projectPpqn,
        tempoMap,
        ui.isQuantizeEnabled,
        bpm ?? getBpm(project)
      );
      
      if (relativeSplitMeasure !== null) {
        splitMidiPart(partId, relativeSplitMeasure);
      }
      return;
    }
    
    // ???? ??
    if (isLeftResize || isRightResize) {
      e.preventDefault();
      setIsResizingPart(true);
      setResizePartId(partId);
      setResizeSide(isLeftResize ? 'left' : 'right');
      setResizeStart({
        x,
        originalDurationTicks: part.durationTicks,
        originalStartTick: part.startTick
      });
      return;
    }
    
    // Shift ?? Ctrl ?? ??? ?? ????? ??? ??
    // ??? ?? ?????? ?? ?? (tick ??)
    const selectedPartsInfo: Array<{ partId: string; originalStartTick: number; originalTrackId: string }> = [];
    
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      // ?? ?? ??: ?? ??? ??? ??
      Array.from(ui.selectedClipIds).forEach(selectedPartId => {
        const selectedPart = findMidiPartById(selectedPartId);
        if (selectedPart) {
          selectedPartsInfo.push({
            partId: selectedPartId,
            originalStartTick: selectedPart.startTick,
            originalTrackId: selectedPart.trackId,
          });
        }
      });
      
      // ?? ??? ?? ??? ??? ??
      if (!ui.selectedClipIds.has(partId)) {
        selectedPartsInfo.push({
          partId,
          originalStartTick: part.startTick,
          originalTrackId: part.trackId,
        });
      }
    } else {
      // Shift/Ctrl/Meta ?? ?? ?:
      // - ?? ??? ???? ??, ?? ??? ??? ??? ?? ? ???? ? ?? ??? ??? ???
      // - ?? ??? ??? ???? ?? ???? ? ? ??? ???? ???
      if (ui.selectedClipIds.size > 0 && ui.selectedClipIds.has(partId)) {
        // ?? ?? ??? ???? ??? ?? ? ??? ?? ? ?? ??? ??? ???
        Array.from(ui.selectedClipIds).forEach(selectedPartId => {
          const selectedPart = findMidiPartById(selectedPartId);
          if (selectedPart) {
            selectedPartsInfo.push({
              partId: selectedPartId,
              originalStartTick: selectedPart.startTick,
              originalTrackId: selectedPart.trackId,
            });
          }
        });
      } else {
        // ???? ?? ??? ?? ? ? ??? ???? ???
        selectedPartsInfo.push({
          partId,
          originalStartTick: part.startTick,
          originalTrackId: part.trackId,
        });
        ui.setSelectedClipIds(new Set([partId]));
      }
    }
    
    e.preventDefault();
    
    ui.setIsDraggingPart(true);
    
    // ??? ?? ?? X ?? ?? (startTick? ???? ?? ? ??? ??)
    // props? ?? timeSignature? ?? ???? ?? ???? ?? ? ?? ??
    const { startTime: dragPartStartTime } = ticksToSecondsPure(
      part.startTick,
      part.durationTicks,
      tempoMap,
      projectTimeSignature,
      projectPpqn
    );
    const dragPartStartX = (dragPartStartTime - (startTime || 0)) * pixelsPerSecond;
    
    // ??? ?? ??? ?? ?? ??? ??? ????? ??
    const clickOffsetX = x - dragPartStartX;
    
    setDraggedPartId(partId); // ?? ???? (??? ??? ??)
    setDraggedPartsInfo(selectedPartsInfo); // ?? ????? ?????
    setHasDraggedPart(false); // ??? ?? ? ???
    setIsTrackMovingMode(false); // ?? ? ?? ?? ???
    setPartDragStart({
      x, // ??? ?? ?? ?? (???? ??? ??)
      y,
      partStartTick: part.startTick,
      partTrackId: part.trackId,
      clickOffsetX, // ?? ??? ?? (?? ?? ?? ? ???)
    });
    setPartDragOffset({ x: 0, y: 0 }); // ?? ???? 0
  }, [ui, timeSignature, ppqn, pixelsPerSecond, bpm, startTime, contentRef]);

  // ?? ?? ??? (?? ?? - ???)
  const handlePartClick = useCallback((partId: string, e: React.MouseEvent) => {
    const selectionMode = getPartClickSelectionMode({
      hasDraggedPart,
      isDraggingPart,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
    });

    if (selectionMode === 'ignore') {
      return;
    }
    
    e.stopPropagation();
    
    if (selectionMode === 'toggle') {
      ui.toggleSelectedClipId(partId);
    } else {
      // ?? ??
      ui.setSelectedClipIds(new Set([partId]));
      
      // MIDI ?? ?? ? ?? ??? ??? ??? (???? ??? ??? ????)
      const part = findMidiPartById(partId);
      if (part && onTrackSelect && selectedTrackId !== part.trackId) {
        onTrackSelect(part.trackId);
      }
    }
  }, [ui, hasDraggedPart, isDraggingPart, onTrackSelect, selectedTrackId]);
  
  // ???? ???? ??? (??????? ?? ??)
  const handlePartDoubleClick = useCallback((partId: string, e: React.MouseEvent) => {
    if (!canOpenPartEditor({
      hasActiveCursorMode: ui.cursorMode !== null,
      hasDraggedPart,
      isDraggingPart,
    })) {
      return;
    }

    e.stopPropagation();
    e.preventDefault();
    
    discardPendingPartUpdate();

    // MidiEditor? ? ? ?? ??? ? ???? ?? ?? ??? (???? ?? ??)
    if (isResizingPart) {
      resetPartResizeState();
    }

    setEditingPartId(partId);
    ui.setEditingPartId(partId);
  }, [discardPendingPartUpdate, isDraggingPart, hasDraggedPart, isResizingPart, resetPartResizeState, ui]);

  // ??? ????? ?? ???? ?? ?? (undo ?? ? ??)
  useEffect(() => {
    const flushPendingHistory = () => {
      if (pendingUpdateTimerRef.current !== null && pendingHistoryEntriesRef.current && !isHistoryFlushedRef.current) {
        // ??? ??
        window.clearTimeout(pendingUpdateTimerRef.current);
        pendingUpdateTimerRef.current = null;
        
        // ???? ?? ??
        addPartLevelHistoryEntry({
          type: 'updateMultipleParts',
          updates: pendingHistoryEntriesRef.current.updates
        }, pendingHistoryEntriesRef.current.generation);
        
        pendingHistoryEntriesRef.current = null;
        isHistoryFlushedRef.current = true;
      }
    };
    
    // ?? ??
    setFlushPendingHistoryCallback(flushPendingHistory);
    
    // ???? ???? ? ?? ??
    return () => {
      setFlushPendingHistoryCallback(null);
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.shiftKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const bottomScrollbar = document.getElementById('timeline-scrollbar');
        if (bottomScrollbar) {
          const scrollDelta = e.deltaY > 0 ? 50 : -50;
          bottomScrollbar.scrollLeft += scrollDelta;
        }
        return;
      }

      if (e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const min = 10;
        const max = 200;
        const delta = e.deltaY > 0 ? -5 : 5;
        const newValue = Math.max(min, Math.min(max, pixelsPerSecond + delta));
        ui.setPixelsPerSecond(newValue);
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [pixelsPerSecond, ui]);

  const audioDrop = useAudioFileDrop({
    contentRef, pixelsPerSecond,
    snap: ui.isQuantizeEnabled ? grid.snapTime : undefined,
    onPlaced: clips => ui.setSelectedClipIds(new Set(clips.map(clip => clip.clipId))),
  });

  // 그리기 도구의 미리보기는 실제로 만들어질 마디 범위를 보여 준다.
  let previewStart: { x: number; y: number; trackId: string } | null = dragStart;
  let previewEnd = dragCurrent;
  if (isDragging && dragStart?.draw && dragCurrent) {
    const range = Math.abs(dragCurrent.x - dragStart.x) > UI_CONSTANTS.DRAG_MOVE_THRESHOLD
      ? barPartRange(dragStart.trackId, dragStart.x, dragCurrent.x) : null;
    if (range) {
      const { startTime: rangeStart, duration } = ticksToSecondsPure(range.startTick, range.durationTicks,
        getProject().timing?.tempoMap ?? [], timeSignature, ppqn);
      previewStart = { ...dragStart, x: rangeStart * pixelsPerSecond };
      previewEnd = { x: (rangeStart + duration) * pixelsPerSecond, y: dragStart.y };
    } else {
      previewStart = null;
    }
  }

  return (
    <>
      {editingPartId && (() => {
        if (typeof window !== 'undefined' && document.body) {
          return createPortal(
            <React.Suspense
              fallback={(
                <div className={styles.midiEditorLoadingOverlay} role="status">
                  <div className={styles.midiEditorLoadingSpinner} />
                  <span className={styles.midiEditorLoadingText}>Loading MIDI editor...</span>
                </div>
              )}
            >
              <MidiEditor
                partId={editingPartId}
                onClose={() => {
                  setEditingPartId(null);
                  ui.setEditingPartId(null);
                  // pub-sub? ???? ??????? forceUpdate ???
                }}
                bpm={bpm}
                timeSignature={timeSignature}
                pixelsPerSecond={pixelsPerSecond}
              />
            </React.Suspense>,
            document.body
          );
        }
        return null;
      })()}
    <div 
      className={styles.eventDisplay} 
      ref={containerRef}
      {...audioDrop}
    >
      <div 
        ref={contentRef} 
        className={`${styles.eventContent} ${drawTool ? styles.eventContentDrawing : ''}`}
        style={{ width: `${totalWidth}px`, minWidth: '100%' }}
        onMouseMove={handleMouseMove}
        onMouseDown={handleContentMouseDown}
        onClick={handleContentClick}
      >
        {/* Step 10: ? ??? - TimelineView ?????? ?? ??? ?? */}
        <TimelineView
          exportRangeStart={songRange?.start ?? null}
          exportRangeEnd={songRange?.end ?? null}
          startTime={startTime}
          visibleStartTime={visibleWindow.startTime}
          visibleEndTime={visibleWindow.endTime}
          pixelsPerSecond={pixelsPerSecond}
          totalWidth={totalWidth}
          tracks={tracks}
          trackHeights={trackHeights}
          selectedTrackId={selectedTrackId}
          measureMarkers={measureMarkers}
          onTrackMouseDown={handleMouseDown}
          onTrackClick={(e) => {
            e.stopPropagation();
          }}
          // ???? ??? ? ?? props
          bpm={bpm}
          timeSignature={timeSignature}
          ppqn={ppqn}
          isDraggingPart={isDraggingPart}
          draggedPartsInfo={draggedPartsInfo}
          partDragOffset={partDragOffset}
          isResizingPart={isResizingPart}
          resizePartId={resizePartId}
          resizePreview={resizePreview}
          resizeStart={resizeStart}
          resizeSide={resizeSide}
          isTrackMovingMode={isTrackMovingMode}
          partDragStart={partDragStart}
          isCtrlPressedDuringDrag={isCtrlPressedDuringDrag}
          selectedClipIds={ui.selectedClipIds}
          hoveredPartId={hoveredPartId}
          cursorMode={ui.cursorMode}
          isQuantizeEnabled={ui.isQuantizeEnabled}
          contentRef={contentRef}
          onPartClick={handlePartClick}
          onPartDoubleClick={handlePartDoubleClick}
          onPartMouseDown={handlePartMouseDown}
          onPartMouseEnter={(partId, e) => {
            setHoveredPartId(partId);
            // split ??? ? ?? ???? ? ??
            if (isSplitMode(ui.cursorMode)) {
              updateSplitPreview(partId, e.clientX);
            }
          }}
          onPartMouseLeave={() => {
            setHoveredPartId(null);
            resetSplitPreview();
          }}
          onPartMouseMove={(partId, e) => {
            if (isSplitMode(ui.cursorMode) && hoveredPartId === partId) {
              updateSplitPreview(partId, e.clientX);
            }
          }}
          onSetHoveredPartId={setHoveredPartId}
          onSetSplitPreviewX={setSplitPreviewX}
          onSetSplitPreviewPartId={setSplitPreviewPartId}
          splitPreviewX={splitPreviewX}
          splitPreviewPartId={splitPreviewPartId}
          calculateDropPosition={calculateDropPosition}
          isDragging={isDragging}
          dragStart={previewStart}
          dragCurrent={previewEnd}
          drawTool={drawTool}
          onTrackDoubleClick={handleLaneDoubleClick}
        />

        {/* Step 9.5: ???? ?? - eventContent ???? ????? ?? ??? ?? ??? ?? ?? */}
        {isSelectingClips && selectionStart && selectionEnd && (() => {
          const selectRect = calculateSelectionRectangle(selectionStart, selectionEnd);
          
          return (
            <div
              key="selection-rect"
              className={styles.selectionRect}
              style={{
                position: 'absolute',
                left: `${selectRect.left}px`,
                top: `${selectRect.top}px`,
                width: `${selectRect.right - selectRect.left}px`,
                height: `${selectRect.bottom - selectRect.top}px`,
              }}
            />
          );
        })()}

      </div>
    </div>
    </>
  );
};

export default EventDisplay;
