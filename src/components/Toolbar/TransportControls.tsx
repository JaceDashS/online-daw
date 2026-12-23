import React, { useState, useEffect, useRef, useCallback } from 'react';
import styles from './TransportControls.module.css';
import { handleTransportKey } from './transportKey';
import { useUIState } from '../../store/uiStore';
import { pausePlaybackClock, seekPlaybackClock, setPlaybackClockInterval, startPlaybackClock, stopPlaybackClock } from '../../utils/playbackClock';
import { AUDIO_BUFFER_CONSTANTS } from '../../constants/ui';
import { getPlaybackTime, setPlaybackRunning, subscribePlaybackTime } from '../../utils/playbackTimeStore';
import { playbackController } from '../../core/audio/PlaybackController';
import { selectProject } from '../../store/selectors';
import type { CollaborationManager } from '../../core/sync/CollaborationManager';
import type { P2PMessage, TransportMessage } from '../../core/sync/types/p2p';
import { subscribeCollaborationManager } from '../../core/sync/collaborationSession';
import { isPartyTimeEnabled, subscribePartyTime } from '../../utils/partyTime';
import { generateUUID } from '../../core/sync/utils/uuid';
import { getAnchorStartDelaySeconds } from '../../core/audio/playbackTimeline';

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
    const bufferSize = Number.isFinite(ui.audioBufferSize)
      ? ui.audioBufferSize
      : AUDIO_BUFFER_CONSTANTS.DEFAULT_BUFFER_SIZE;
    const intervalMs = Math.max(
      1,
      Math.round((bufferSize / AUDIO_BUFFER_CONSTANTS.SAMPLE_RATE) * AUDIO_BUFFER_CONSTANTS.PERIODS * 1000)
    );
    setPlaybackClockInterval(intervalMs);
    const latencySeconds = Math.max(
      0.001,
      (bufferSize / AUDIO_BUFFER_CONSTANTS.SAMPLE_RATE) * AUDIO_BUFFER_CONSTANTS.PERIODS
    );
    const needsRecreate = playbackController.getEngine().setOutputLatencyHintSeconds(latencySeconds);
    if (isPlayingRef.current) {
      pendingLatencyHintRef.current = latencySeconds;
      return;
    }
    if (needsRecreate) {
      void playbackController.getEngine().recreateContextForLatencyHint();
    }
  }, [ui.audioBufferSize]);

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
      void playbackController.getEngine().recreateContextForLatencyHint();
    }
  }, [isPlaying]);

  // 메트로놈 상태 변경 시 PlaybackController에 전달
  useEffect(() => {
    playbackController.setMetronomeEnabled(ui.isMetronomeOn);
  }, [ui.isMetronomeOn]);

  // DawPage는 pagehide/beforeunload에서 오디오를 해제한다. 뒤로 가기 캐시에서 복원되면 페이지가 그대로
  // 이어지므로, 재생 상태도 함께 일시정지해 Play로 다시 시작할 수 있게 한다.
  useEffect(() => {
    const stopForUnload = () => {
      if (!isPlayingRef.current) return;
      lastLocalActionRef.current = { action: 'pause', at: Date.now() };
      setIsPlaying(false);
    };
    window.addEventListener('pagehide', stopForUnload);
    window.addEventListener('beforeunload', stopForUnload);
    return () => {
      window.removeEventListener('pagehide', stopForUnload);
      window.removeEventListener('beforeunload', stopForUnload);
    };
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
    const tick = () => {
      if (!isPlayingRef.current) {
        pauseTimerRef.current = null;
        return;
      }
      const currentTime = getPlaybackTime();
      if (currentTime + 0.002 >= targetTime) {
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
            const delaySeconds = getAnchorStartDelaySeconds(
              anchor,
              playbackController.getEngine().getCurrentTime()
            );
            seekPlaybackClock(effectiveTime, delaySeconds);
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

      void playbackController.start(playbackStartTime, project).then((anchor) => {
        if (cancelled || !anchor || !isPlayingRef.current) {
          return;
        }

        const delaySeconds = getAnchorStartDelaySeconds(
          anchor,
          playbackController.getEngine().getCurrentTime()
        );
        startPlaybackClock(playbackStartTime, delaySeconds);
        setPlaybackRunning(true);
      }).catch((error) => {
        console.error('[TransportControls] Failed to start playback', error);
        if (!cancelled && isPlayingRef.current) {
          setIsPlaying(false);
        }
      });
    } else {
      clearScheduledPause();
      // 일시정지 직전에 최신 재생 시간을 가져옵니다.
      const useRemoteTime = skipLocalPauseRef.current;
      const currentPlaybackTime = useRemoteTime ? currentTimeRef.current : getPlaybackTime();
      setPlaybackRunning(false);
      pausePlaybackClock();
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
  }, [isPlaying, clearScheduledPause, setCurrentPlaybackTime]);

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

  const handleStop = () => {
    lastLocalActionRef.current = { action: 'stop', at: Date.now() };
    sendTransport('stop', 0);
    setIsPlaying(false);
    setPlaybackRunning(false);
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
        const delaySeconds = getAnchorStartDelaySeconds(
          anchor,
          playbackController.getEngine().getCurrentTime()
        );
        seekPlaybackClock(seekTime, delaySeconds);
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
            className={styles.recordButton}
            disabled
            aria-label="Recording unavailable"
            title="Recording unavailable"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="12" cy="12" r="6" fill="currentColor"/>
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
};

export default TransportControls;
