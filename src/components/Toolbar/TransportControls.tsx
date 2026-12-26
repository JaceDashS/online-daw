import React, { useState, useEffect, useRef, useCallback, useSyncExternalStore } from 'react';
import styles from './TransportControls.module.css';
import { handleTransportKey } from './transportKey';
import { useUIState } from '../../store/uiStore';
import { pausePlaybackClock, setPlaybackClockInterval, startPlaybackClock, stopPlaybackClock } from '../../utils/playbackClock';
import { PLAYBACK_CLOCK_INTERVAL_MS } from '../../constants/ui';
import { getLatencyHintSeconds } from '../../domain/projectSettings';
import { useAudioBufferSize } from '../../hooks/useAudioBufferSize';
import { getPlaybackRunning, getPlaybackTime, setPlaybackLoop, setPlaybackRunning, setPlaybackTime, subscribePlaybackTime } from '../../utils/playbackTimeStore';
import { getProject, subscribeToProjectChanges } from '../../store/projectStore';
import { readSongRange } from '../../domain/songRange';
import { toggleLoop } from '../../store/loopActions';
import { playbackController } from '../../core/audio/PlaybackController';
import { selectProject } from '../../store/selectors';
import type { CollaborationManager } from '../../core/sync/CollaborationManager';
import type { P2PMessage, TransportMessage } from '../../core/sync/types/p2p';
import { subscribeCollaborationManager } from '../../core/sync/collaborationSession';
import { isPartyTimeEnabled, subscribePartyTime } from '../../utils/partyTime';
import { generateUUID } from '../../core/sync/utils/uuid';
import { getAnchorHeardDelaySeconds, getAnchorStartDelaySeconds, type PlaybackAnchor } from '../../core/audio/playbackTimeline';
import MidiInputControl from './MidiInputControl';
import { getLiveTrack, prepareLiveTrack, recordingSession, releaseAllKeys, setRecordingQuantize } from '../../core/midi-input/midiSession';
import { getCompiledTempoMap } from '../../domain/timing/timingCache';
import { getPpqn, getTimeSignature } from '../../domain/timing/timingUtils';
import { getMeasureTicks } from '../../domain/songRange';
import { isModalOpen, ownsKeyboard } from '../../utils/keyboardScope';
import { showWarning } from '../../utils/toastStore';
import { showBufferSizeHintOnce } from '../../core/audio/bufferSizeHint';
import type { Project } from '../../types/project';

/** 출력 지연이 이보다 달라지면 화면 클럭을 다시 맞춘다 (ms) */
const CLOCK_RESYNC_MS = 50;
const CLOCK_RESYNC_CHECK_MS = 500;

function readHeardDelay(anchor: PlaybackAnchor): { seconds: number; measured: boolean } {
  const clock = playbackController.getEngine().getOutputClock();
  return clock ? getAnchorHeardDelaySeconds(anchor, clock, performance.now()) : { seconds: 0, measured: false };
}

/** 지금의 화면 클럭이 기준점이 들린다고 본 `performance.now()` 시각 */
let clockHeardAt = 0;

/**
 * 오디오 기준점에 맞춰 화면 클럭을 돌린다. 재생 헤드는 들리는 위치를 보여 주므로 출력 지연만큼 늦게 간다.
 * 재생 준비 중의 시킹은 처음의 시작 요청을 취소하므로, 시킹 뒤에도 클럭이 서 있으면 여기서 시작한다.
 */
function runClockFrom(time: number, anchor: PlaybackAnchor): void {
  let { seconds: delaySeconds } = readHeardDelay(anchor);
  clockHeardAt = performance.now() + delaySeconds * 1000;
  // 재생 중에 옮긴 기준점은 지금 들리는 위치가 출력 지연만큼 앞이다. 앞으로 튀었다가 기다리지 않게 한다.
  const scheduled = getAnchorStartDelaySeconds(anchor, playbackController.getEngine().getCurrentTime());
  if (scheduled <= 0 && delaySeconds > 0 && getPlaybackRunning()) {
    const heard = Math.max(0, time - delaySeconds);
    delaySeconds -= time - heard;
    time = heard;
    setPlaybackTime(time);
  }
  const loop = playbackController.getActiveLoop();
  setPlaybackLoop(loop);
  // 시작 명령이 알리는 기준점을 저장소가 받도록 먼저 재생 상태로 둔다.
  setPlaybackRunning(true);
  startPlaybackClock(time, delaySeconds, loop);
}

/** 컨텍스트를 새로 만들면 울리던 건반과 읽어 둔 샘플이 사라지므로, 건반을 놓고 다시 준비한다. */
function recreateAudioContext(): void {
  releaseAllKeys();
  void playbackController.getEngine().recreateContextForLatencyHint().then(() => prepareLiveTrack());
}

/** 시작 위치의 템포로 센 한 마디의 예비 박 */
function getCountIn(project: Project, startTime: number) {
  const tempo = getCompiledTempoMap(project.timing?.tempoMap ?? [], getPpqn(project));
  const startTick = tempo.secondsToTick(startTime);
  const [beats] = getTimeSignature(project);
  const seconds = tempo.tickToSeconds(startTick + getMeasureTicks(project)) - tempo.tickToSeconds(startTick);
  return { beats, beatSeconds: seconds / beats };
}

/** 지금 들리는 위치에서 녹음을 시작한다. 재생이 아직 준비 중이면 시작할 때 이어진다. */
function beginRecordingNow(): void {
  const engine = playbackController.getEngine();
  const { outputLatency, baseLatency } = engine.getLatencyInfo();
  const position = playbackController.locateAudioTime(engine.getCurrentTime() - (outputLatency || baseLatency || 0));
  if (position) recordingSession.begin(position.time);
}

/** 출력 장치가 바뀌거나 끊김이 생기면 출력 지연이 달라진다. 측정한 값이 크게 어긋날 때만 다시 맞춘다. */
function resyncClock(): void {
  const anchor = playbackController.getPlaybackAnchor();
  if (!anchor || !getPlaybackRunning()) return;
  const { seconds, measured } = readHeardDelay(anchor);
  if (measured && Math.abs(performance.now() + seconds * 1000 - clockHeardAt) > CLOCK_RESYNC_MS) {
    runClockFrom(anchor.timelineTime, anchor);
  }
}

/** Playback transport. Space toggles playback except in text-entry controls. */
const TransportControls: React.FC = () => {
  const ui = useUIState();
  const setCurrentPlaybackTime = ui.setCurrentPlaybackTime;
  const [isPlaying, setIsPlaying] = useState(false);
  const currentTimeRef = useRef<number>(ui.currentPlaybackTime);
  const lastWorkerTimeRef = useRef<number>(ui.currentPlaybackTime);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const suppressTransportRef = useRef<boolean>(false);
  const lastSeekSyncRef = useRef<number | null>(null);
  const lastRemoteSeekRef = useRef<number | null>(null);
  const lastSentRef = useRef<{ action: TransportMessage['data']['action']; time: number; at: number } | null>(null);
  const lastLocalActionRef = useRef<{ action: TransportMessage['data']['action']; at: number } | null>(null);
  const skipLocalPauseRef = useRef<boolean>(false);
  const scheduledPauseTimeRef = useRef<number | null>(null);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const collaborationManagerRef = useRef<CollaborationManager | null>(null);
  const pendingLatencyHintRef = useRef<number | null>(null);
  const countInRef = useRef(false);
  const countInTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingState = useSyncExternalStore(recordingSession.subscribe, recordingSession.getState, recordingSession.getState);
  const isRecordActive = recordingState !== 'idle';
  const { setIsRecording } = ui;

  useEffect(() => setIsRecording(isRecordActive), [isRecordActive, setIsRecording]);
  useEffect(() => setRecordingQuantize(ui.isQuantizeEnabled), [ui.isQuantizeEnabled]);
  
  // 현재 재생 시간을 ref에 보관해 불필요한 effect 재실행을 피합니다.
  useEffect(() => {
    currentTimeRef.current = getPlaybackTime();
    lastWorkerTimeRef.current = currentTimeRef.current;
    return subscribePlaybackTime((time) => {
      currentTimeRef.current = time;
      lastWorkerTimeRef.current = time;
    });
  }, []);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // 파티타임 모드 구독
  useEffect(() => {
    const unsubscribe = subscribePartyTime((isActive) => {
      // 파티타임 모드가 활성화되면 재생 중지
      if (isActive && isPlaying) {
        setIsPlaying(false);
        setPlaybackRunning(false);
        setPlaybackTime(0);
        stopPlaybackClock(0);
        playbackController.stop();
        ui.setCurrentPlaybackTime(0);
        currentTimeRef.current = 0;
        lastWorkerTimeRef.current = 0;
      }
    });
    
    return unsubscribe;
  }, [isPlaying, ui]);

  useEffect(() => {
    setPlaybackClockInterval(PLAYBACK_CLOCK_INTERVAL_MS);
  }, []);

  const audioBufferSize = useAudioBufferSize();
  useEffect(() => {
    const latencySeconds = getLatencyHintSeconds(audioBufferSize);
    const needsRecreate = playbackController.getEngine().setOutputLatencyHintSeconds(latencySeconds);
    if (isPlayingRef.current) {
      pendingLatencyHintRef.current = latencySeconds;
      return;
    }
    if (needsRecreate) {
      recreateAudioContext();
    }
  }, [audioBufferSize]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(resyncClock, CLOCK_RESYNC_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  useEffect(() => {
    if (isPlaying) {
      return;
    }
    if (pendingLatencyHintRef.current === null) {
      return;
    }
    const latencySeconds = pendingLatencyHintRef.current;
    pendingLatencyHintRef.current = null;
    const needsRecreate = playbackController.getEngine().setOutputLatencyHintSeconds(latencySeconds);
    if (needsRecreate) {
      recreateAudioContext();
    }
  }, [isPlaying]);

  // 메트로놈 상태 변경 시 PlaybackController에 전달
  useEffect(() => {
    playbackController.setMetronomeEnabled(ui.isMetronomeOn);
  }, [ui.isMetronomeOn]);

  // 반복 켜짐을 PlaybackController에 전달
  useEffect(() => {
    playbackController.setLoopEnabled(ui.isLoopOn);
  }, [ui.isLoopOn]);

  // 범위가 없는 곡을 열면 반복을 끈다.
  const { isLoopOn, setLoopOn } = ui;
  useEffect(() => {
    if (!isLoopOn) return;
    return subscribeToProjectChanges((event) => {
      if ((event.type === 'replace' || event.type === 'locator') && !readSongRange(getProject())) setLoopOn(false);
    });
  }, [isLoopOn, setLoopOn]);

  // 반복 구간이나 템포가 재생 중에 바뀌면 화면 클럭을 새 기준점에 맞춘다.
  useEffect(() => playbackController.subscribeTransport((time, anchor) => {
    if (!isPlayingRef.current) return;
    setPlaybackLoop(playbackController.getActiveLoop());
    setPlaybackTime(time);
    runClockFrom(time, anchor);
  }), []);

  // 뒤로/앞으로 캐시에 들어가면 오디오 자원은 남고 화면이 그대로 복원되므로, pagehide에서 일시정지해
  // Play로 다시 시작할 수 있게 한다. beforeunload는 취소될 수 있어 재생을 멈추지 않는다.
  useEffect(() => {
    const stopForUnload = () => {
      if (!isPlayingRef.current) return;
      lastLocalActionRef.current = { action: 'pause', at: Date.now() };
      setIsPlaying(false);
    };
    window.addEventListener('pagehide', stopForUnload);
    return () => window.removeEventListener('pagehide', stopForUnload);
  }, []);

  const clearScheduledPause = useCallback(() => {
    if (pauseTimerRef.current !== null) {
      clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    scheduledPauseTimeRef.current = null;
  }, []);

  const schedulePauseAt = useCallback((targetTime: number) => {
    scheduledPauseTimeRef.current = targetTime;
    if (pauseTimerRef.current !== null) {
      clearTimeout(pauseTimerRef.current);
    }
    let previousTime = getPlaybackTime();
    const tick = () => {
      if (!isPlayingRef.current) {
        pauseTimerRef.current = null;
        return;
      }
      const currentTime = getPlaybackTime();
      // 반복 중에는 목표가 구간 뒤에 있으면 닿지 않으므로, 되돌아간 순간에도 멈춘다.
      const wrapped = playbackController.getActiveLoop() !== null && currentTime < previousTime;
      previousTime = currentTime;
      if (wrapped || currentTime + 0.002 >= targetTime) {
        skipLocalPauseRef.current = true;
        setIsPlaying(false);
        pauseTimerRef.current = null;
        return;
      }
      pauseTimerRef.current = setTimeout(tick, 30);
    };
    tick();
  }, []);

  const sendTransport = useCallback((action: TransportMessage['data']['action'], time: number) => {
    if (suppressTransportRef.current) {
      return;
    }
    const manager = collaborationManagerRef.current;
    if (!manager || !manager.connected) {
      return;
    }
    const now = Date.now();
    const lastSent = lastSentRef.current;
    if (lastSent && lastSent.action === action && Math.abs(lastSent.time - time) < 0.001 && now - lastSent.at < 150) {
      return;
    }
    lastSentRef.current = { action, time, at: now };
    const message: TransportMessage = {
      id: generateUUID(),
      type: 'transport',
      from: manager.getClientId(),
      timestamp: Date.now(),
      data: {
        action,
        time
      }
    };
    if (manager.getIsHost()) {
      manager.broadcastToAll(message);
    } else {
      manager.sendToHost(message);
    }
  }, []);

  const applyTransport = useCallback((message: TransportMessage) => {
    const manager = collaborationManagerRef.current;
    const { action, time } = message.data;
    const normalizedTime = Number.isFinite(time) ? time : 0;
    const latencySec = Math.max(0, (Date.now() - message.timestamp) / 1000);
    const applyLatency = action === 'seek' && isPlayingRef.current;
    const effectiveTime = applyLatency ? normalizedTime + latencySec : normalizedTime;
    suppressTransportRef.current = true;

    switch (action) {
      case 'play':
        clearScheduledPause();
        if (!isPlayingRef.current) {
          ui.setCurrentPlaybackTime(effectiveTime);
          currentTimeRef.current = effectiveTime;
          lastWorkerTimeRef.current = effectiveTime;
          setIsPlaying(true);
        }
        break;
      case 'pause': {
        lastRemoteSeekRef.current = effectiveTime;
        if (!isPlayingRef.current) {
          ui.setCurrentPlaybackTime(effectiveTime);
          currentTimeRef.current = effectiveTime;
          lastWorkerTimeRef.current = effectiveTime;
          skipLocalPauseRef.current = true;
          setIsPlaying(false);
          break;
        }
        const currentPlaybackTime = getPlaybackTime();
        if (currentPlaybackTime >= effectiveTime) {
          skipLocalPauseRef.current = true;
          ui.setCurrentPlaybackTime(currentPlaybackTime);
          currentTimeRef.current = currentPlaybackTime;
          lastWorkerTimeRef.current = currentPlaybackTime;
          setIsPlaying(false);
          break;
        }
        schedulePauseAt(effectiveTime);
        break;
      }
      case 'stop':
        setIsPlaying(false);
        setPlaybackRunning(false);
        setPlaybackTime(0);
        stopPlaybackClock(0);
        playbackController.stop();
        ui.setCurrentPlaybackTime(0);
        currentTimeRef.current = 0;
        lastWorkerTimeRef.current = 0;
        skipLocalPauseRef.current = true;
        break;
      case 'seek':
        ui.setCurrentPlaybackTime(effectiveTime);
        currentTimeRef.current = effectiveTime;
        lastWorkerTimeRef.current = effectiveTime;
        lastRemoteSeekRef.current = effectiveTime;
        if (isPlayingRef.current) {
          const project = selectProject();
          void playbackController.seek(effectiveTime, project).then((anchor) => {
            if (!anchor || !isPlayingRef.current) return;
            runClockFrom(effectiveTime, anchor);
            recordingSession.begin(effectiveTime);
          }).catch((error) => {
            console.error('[TransportControls] Failed to apply remote seek', error);
          });
        }
        break;
    }

    if (manager && manager.getIsHost() && message.from !== manager.getClientId()) {
      manager.broadcastToOthers(message.from, message);
    }

    setTimeout(() => {
      suppressTransportRef.current = false;
    }, 0);
  }, [clearScheduledPause, schedulePauseAt, ui]);

  const handleTransportMessage = useCallback((message: P2PMessage) => {
    if (message.type !== 'transport') {
      return;
    }
    applyTransport(message as TransportMessage);
  }, [applyTransport]);

  useEffect(() => {
    const unsubscribe = subscribeCollaborationManager((manager) => {
      if (collaborationManagerRef.current) {
        collaborationManagerRef.current.offP2PMessage(handleTransportMessage);
      }
      collaborationManagerRef.current = manager;
      if (manager) {
        manager.onP2PMessage(handleTransportMessage);
      }
    });

    return () => {
      unsubscribe();
      if (collaborationManagerRef.current) {
        collaborationManagerRef.current.offP2PMessage(handleTransportMessage);
      }
    };
  }, [handleTransportMessage]);

  useEffect(() => {
    let cancelled = false;

    if (isPlaying) {
      clearScheduledPause();
      setPlaybackRunning(false);
      const playbackStartTime = currentTimeRef.current;
      const project = selectProject();
      const countIn = countInRef.current ? getCountIn(project, playbackStartTime) : null;
      countInRef.current = false;

      void playbackController.start(playbackStartTime, project, countIn).then((anchor) => {
        if (cancelled || !anchor || !isPlayingRef.current) {
          return;
        }

        runClockFrom(playbackStartTime, anchor);
        const countInSeconds = countIn ? countIn.beats * countIn.beatSeconds : 0;
        recordingSession.begin(playbackStartTime, countInSeconds);
        // 상대의 곡은 예비 박이 끝난 뒤에 함께 시작한다.
        if (countIn) countInTimerRef.current = setTimeout(() => sendTransport('play', playbackStartTime), countInSeconds * 1000);
      }).catch((error) => {
        console.error('[TransportControls] Failed to start playback', error);
        if (!cancelled && isPlayingRef.current) {
          setIsPlaying(false);
        }
      });
    } else {
      clearScheduledPause();
      countInRef.current = false;
      if (countInTimerRef.current !== null) clearTimeout(countInTimerRef.current);
      // 시작을 기다리던 녹음은 여기서 끝낸다. 진행 중이던 녹음은 일시정지·정지가 끝낸다.
      recordingSession.stop();
      // 일시정지 직전에 최신 재생 시간을 가져옵니다.
      const useRemoteTime = skipLocalPauseRef.current;
      const currentPlaybackTime = useRemoteTime ? currentTimeRef.current : getPlaybackTime();
      setPlaybackRunning(false);
      // 저장소, Worker, 화면 상태가 같은 위치에 멈추게 한다.
      setPlaybackTime(currentPlaybackTime);
      pausePlaybackClock(currentPlaybackTime);
      playbackController.pause();
      // 최신 재생 시간을 UI 상태에 반영합니다.
      setCurrentPlaybackTime(currentPlaybackTime);
      currentTimeRef.current = currentPlaybackTime;
      lastWorkerTimeRef.current = currentPlaybackTime;
      if (useRemoteTime) {
        skipLocalPauseRef.current = false;
      }
    }
    
    return () => {
      cancelled = true;
    };
  }, [isPlaying, clearScheduledPause, setCurrentPlaybackTime, sendTransport]);

  const togglePlayPause = useCallback(() => {
    // 파티타임 모드일 때는 재생 불가
    if (isPartyTimeEnabled()) {
      return;
    }
    
    setIsPlaying((prev) => {
      const next = !prev;
      lastLocalActionRef.current = { action: next ? 'play' : 'pause', at: Date.now() };
      sendTransport(next ? 'play' : 'pause', currentTimeRef.current);
      return next;
    });
  }, [sendTransport]);

  const toggleRecord = useCallback(() => {
    if (recordingSession.getState() !== 'idle') {
      // 예비 박 중에 끄면 곡을 시작하지 않는다.
      const countingIn = recordingSession.getState() === 'countIn';
      recordingSession.stop();
      if (countingIn) setIsPlaying(false);
      return;
    }
    if (isPartyTimeEnabled()) return;
    const problem = recordingSession.unavailableReason();
    const track = getLiveTrack();
    if (problem || !track) {
      showWarning(problem ?? 'Add a track to record.');
      return;
    }
    recordingSession.arm(track.id);
    showBufferSizeHintOnce();
    if (isPlayingRef.current) {
      beginRecordingNow();
      return;
    }
    countInRef.current = ui.isMetronomeOn;
    lastLocalActionRef.current = { action: 'play', at: Date.now() };
    if (!ui.isMetronomeOn) sendTransport('play', currentTimeRef.current);
    setIsPlaying(true);
  }, [sendTransport, ui.isMetronomeOn]);

  useEffect(() => {
    const handleRecordKey = (event: KeyboardEvent) => {
      if ((event.key !== 'r' && event.key !== 'R') || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || ownsKeyboard(target) || isModalOpen()) return;
      const typing = (target instanceof HTMLInputElement && target.type !== 'range')
        || target.tagName === 'TEXTAREA' || target.isContentEditable;
      if (typing) return;
      event.preventDefault();
      if (!event.repeat) toggleRecord();
    };
    window.addEventListener('keydown', handleRecordKey);
    return () => window.removeEventListener('keydown', handleRecordKey);
  }, [toggleRecord]);

  const handleStop = () => {
    lastLocalActionRef.current = { action: 'stop', at: Date.now() };
    sendTransport('stop', 0);
    setIsPlaying(false);
    setPlaybackRunning(false);
    // Worker의 0 보고는 비동기라, 곧 실행되는 일시정지 effect가 이전 위치를 읽지 않도록 먼저 반영한다.
    setPlaybackTime(0);
    currentTimeRef.current = 0;
    lastWorkerTimeRef.current = 0;

    stopPlaybackClock(0);
    playbackController.stop();
    ui.setCurrentPlaybackTime(0);
  };

  useEffect(() => {
    if (!isPlaying) {
      currentTimeRef.current = ui.currentPlaybackTime;
      lastWorkerTimeRef.current = ui.currentPlaybackTime;
      return;
    }

    const diff = Math.abs(ui.currentPlaybackTime - lastWorkerTimeRef.current);
    if (diff > 0.02) {
      const project = selectProject();
      const seekTime = ui.currentPlaybackTime;
      void playbackController.seek(seekTime, project).then((anchor) => {
        if (!anchor || !isPlayingRef.current) return;
        runClockFrom(seekTime, anchor);
        recordingSession.begin(seekTime);
      }).catch((error) => {
        console.error('[TransportControls] Failed to seek playback', error);
      });
      lastWorkerTimeRef.current = ui.currentPlaybackTime;
      sendTransport('seek', ui.currentPlaybackTime);
    }
  }, [ui.currentPlaybackTime, isPlaying, sendTransport]);

  useEffect(() => {
    if (isPlaying) {
      return;
    }
    if (suppressTransportRef.current) {
      return;
    }
    const time = ui.currentPlaybackTime;
    const lastLocal = lastLocalActionRef.current;
    if (lastLocal && (lastLocal.action === 'pause' || lastLocal.action === 'stop') && Date.now() - lastLocal.at < 250) {
      return;
    }
    if (lastRemoteSeekRef.current !== null && Math.abs(time - lastRemoteSeekRef.current) < 0.02) {
      lastRemoteSeekRef.current = null;
      return;
    }
    if (lastSeekSyncRef.current !== null && Math.abs(time - lastSeekSyncRef.current) < 0.02) {
      return;
    }
    lastSeekSyncRef.current = time;
    sendTransport('seek', time);
  }, [ui.currentPlaybackTime, isPlaying, sendTransport]);

  useEffect(() => {
    const handleKeyPress = (event: KeyboardEvent) => handleTransportKey(event, togglePlayPause);

    // 슬라이더 핸들러보다 먼저 실행되도록 capture phase에 등록합니다.
    window.addEventListener('keydown', handleKeyPress, true);
    return () => {
      window.removeEventListener('keydown', handleKeyPress, true);
    };
  }, [togglePlayPause]);

  return (
    <div className={styles.transportControls}>
      <div className={styles.transportDisplay}>
        <div className={styles.controlsWrapper}>
          {isPlaying ? (
            <button className={styles.pauseButton} aria-label="Pause" onClick={togglePlayPause}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <rect x="6" y="4" width="4" height="16" fill="currentColor"/>
                <rect x="14" y="4" width="4" height="16" fill="currentColor"/>
              </svg>
            </button>
          ) : (
            <button className={styles.playButton} aria-label="Play" onClick={togglePlayPause}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M8 5V19L19 12L8 5Z" fill="currentColor"/>
              </svg>
            </button>
          )}
          <button className={styles.stopButton} aria-label="Stop" onClick={handleStop}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <rect x="6" y="6" width="12" height="12" fill="currentColor"/>
            </svg>
          </button>
          <button
            className={`${styles.loopButton} ${ui.isLoopOn ? styles.loopActive : ''}`}
            aria-label="Loop"
            aria-pressed={ui.isLoopOn}
            title="Loop (L)"
            onClick={() => toggleLoop(ui)}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 2l4 4-4 4M3 11V10a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3"/>
            </svg>
          </button>
          <button
            className={`${styles.recordButton} ${isRecordActive ? styles.recordActive : ''} ${recordingState === 'countIn' ? styles.recordCountIn : ''}`}
            aria-label={isRecordActive ? 'Stop recording' : 'Record'}
            aria-pressed={isRecordActive}
            title={recordingState === 'countIn' ? 'Counting in (R)' : isRecordActive ? 'Stop recording (R)' : 'Record (R)'}
            data-recording-state={recordingState}
            onClick={toggleRecord}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="12" cy="12" r="6" fill="currentColor"/>
            </svg>
          </button>
          <MidiInputControl />
        </div>
      </div>
    </div>
  );
};

export default TransportControls;
