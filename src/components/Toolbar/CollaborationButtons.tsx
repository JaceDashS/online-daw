import React, { useState, useRef, useEffect } from 'react';
import styles from './CollaborationButtons.module.css';
import { CollaborationManager } from '../../core/sync/CollaborationManager';
import type { ServerToClientMessage } from '../../core/sync/SignalingClient';
import { getCollaborationManager, setCollaborationManager } from '../../core/sync/collaborationSession';
import { getOrCreateClientId } from '../../core/sync/utils/uuid';
import type { ConnectionState } from '../../core/sync/types/p2p';
import { showError, showWarning } from '../../utils/toastStore';
import { useWindowWidth } from '../../hooks/useWindowWidth';
import { BREAKPOINTS } from '../../constants/ui';
import { formatRoomExpiry, roomExpiredMessage, roomExpiringMessage } from '../../core/sync/roomExpiry';
import { getJaceSession, openJaceLoginWindow, subscribeJaceSession, type JaceSessionState } from '../../core/auth/jaceSession';
import { setHostingPreview, updateHostingPreview, useUiPreview } from '../../utils/uiPreview';

interface Participant {
  id: string;
  name: string;
  connectionState?: ConnectionState;
}

type CollaborationMode = 'idle' | 'hosting' | 'joining' | 'loading';

const CollaborationButtons: React.FC = () => {
  const [mode, setMode] = useState<CollaborationMode>('idle');
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [showParticipantsDropdown, setShowParticipantsDropdown] = useState(false);
  const [joinRoomCode, setJoinRoomCode] = useState('');
  const [isHost, setIsHost] = useState(false);
  const [roomUnavailable, setRoomUnavailable] = useState(false);
  const [allowCountdown, setAllowCountdown] = useState<number | null>(null);
  const [hostCooldown, setHostCooldown] = useState<number | null>(null);
  const [roomExpiresAt, setRoomExpiresAt] = useState<number | null>(null);
  const [expiryNow, setExpiryNow] = useState(() => Date.now());
  const [session, setSession] = useState<JaceSessionState>(() => getJaceSession());
  const uiPreview = useUiPreview();
  const windowWidth = useWindowWidth();
  const dropdownRef = useRef<HTMLDivElement>(null);
  const joinInputRef = useRef<HTMLInputElement>(null);
  const collaborationManagerRef = useRef<CollaborationManager | null>(null);
  const clientId = getOrCreateClientId();
  
  const isNarrowScreen = windowWidth <= BREAKPOINTS.ICON_ONLY;

  // 로그인 상태 구독 (비로그인 호스트에게 6시간 안내 표시용)
  useEffect(() => subscribeJaceSession(setSession), []);

  // 호스팅 중 만료까지 남은 시간 갱신 (30초 간격, 서버 요청 없음)
  useEffect(() => {
    if (mode !== 'hosting' || roomExpiresAt === null) return;
    const timer = window.setInterval(() => setExpiryNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [mode, roomExpiresAt]);

  // CollaborationManager 초기화
  useEffect(() => {
    if (!collaborationManagerRef.current) {
      const existingManager = getCollaborationManager();
      collaborationManagerRef.current = existingManager || new CollaborationManager();
      if (!existingManager) {
        setCollaborationManager(collaborationManagerRef.current);
      }
    }

    // room-closed 메시지 핸들러 등록
    const handleRoomClosed = () => {
      // 동기화와 피어 연결까지 정리해야 파일 열기와 다시 참가하기가 가능합니다.
      collaborationManagerRef.current?.disconnect();
      setMode('idle');
      setRoomCode(null);
      setParticipants([]);
      setShowParticipantsDropdown(false);
      setIsHost(false);
      setAllowCountdown(null);
      showError('The host has ended the session');
    };

    // participant-joined 메시지 핸들러 등록
    const handleParticipantJoined = (message: ServerToClientMessage) => {
      if (message.data?.participantId) {
        const participantId = message.data.participantId;
        setParticipants(prev => {
          const exists = prev.some(p => p.id === participantId);
          if (exists) {
            return prev.map(p => {
              if (p.id !== participantId || p.connectionState) {
                return p;
              }
              return { ...p, connectionState: 'connected' };
            });
          }
          return [
            ...prev,
            {
              id: participantId,
              name: `Participant ${participantId.slice(0, 8)}`,
              connectionState: 'connected'
            }
          ];
        });
      }
    };

    // participant-left 메시지 핸들러 등록
    const handleParticipantLeft = (message: ServerToClientMessage) => {
      if (message.data?.participantId) {
        const participantId = message.data.participantId;
        setParticipants(prev => prev.filter(p => p.id !== participantId));
      }
    };

    // kicked 메시지 핸들러 등록 (게스트가 강퇴당했을 때)
    const handleKicked = () => {
      
      // WebRTC 연결 종료
      if (collaborationManagerRef.current) {
        collaborationManagerRef.current.disconnect();
      }
      
      setMode('idle');
      setRoomCode(null);
      setParticipants([]);
      setShowParticipantsDropdown(false);
      setIsHost(false);
      showError('You have been kicked from the session');
    };

    // 방 만료 경고 (서버가 만료 30·5·1분 전에 보냄)
    const handleRoomExpiring = (message: ServerToClientMessage) => {
      const minutesLeft = Number(message.data?.minutesLeft);
      if (!Number.isFinite(minutesLeft) || minutesLeft <= 0) return;
      setExpiryNow(Date.now());
      showWarning(roomExpiringMessage(minutesLeft, isHost), 10000);
    };

    // 방 만료 (서버가 방을 닫음)
    const handleRoomSessionExpired = () => {
      if (collaborationManagerRef.current) {
        collaborationManagerRef.current.disconnect();
      }
      setMode('idle');
      setRoomCode(null);
      setRoomExpiresAt(null);
      setParticipants([]);
      setShowParticipantsDropdown(false);
      setIsHost(false);
      setAllowCountdown(null);
      showError(roomExpiredMessage(isHost));
    };

    // 연결 상태 변화 핸들러 등록
    const handleConnectionStateChange = (peerId: string, state: ConnectionState) => {
      
      // 연결 끊김 상태인 경우 참가자 목록에서 제거 (자신이 아닌 경우)
      if ((state === 'disconnected' || state === 'failed' || state === 'closed') && peerId !== clientId) {
        setParticipants(prev => prev.filter(p => p.id !== peerId));
        
        // 호스트 연결 끊김 시 게스트는 세션 종료
        if (!isHost && peerId === collaborationManagerRef.current?.getHostId()) {
          setMode('idle');
          setRoomCode(null);
          setParticipants([]);
          setShowParticipantsDropdown(false);
          setIsHost(false);
          showError('Host disconnected');
        }
      } else {
        // 연결 상태 업데이트
        setParticipants(prev => {
          // 一時切断で外したゲストは、接続が戻れば一覧に復帰させます。
          if (isHost && state === 'connected' && !prev.some(p => p.id === peerId)) {
            return [...prev, { id: peerId, name: `Participant ${peerId.slice(0, 8)}`, connectionState: state }];
          }
          return prev.map(p => (p.id === peerId ? { ...p, connectionState: state } : p));
        });
      }
    };

    // 재연결 때 방이 사라졌거나 룸 코드가 바뀐 경우
    const unsubscribeAvailability = collaborationManagerRef.current?.onRoomAvailabilityChange((available) => {
      setRoomUnavailable(!available);
      if (available) return;
      setAllowCountdown(null);
      showWarning('The room code no longer works, so new participants cannot join. Connected participants can continue.', 10000);
    });

    const unsubscribeSession = collaborationManagerRef.current?.onSessionChange((nextRoomCode, endMessage) => {
      if (nextRoomCode) {
        setRoomCode(nextRoomCode);
        setRoomExpiresAt(collaborationManagerRef.current?.getRoomExpiresAt() ?? null);
        setExpiryNow(Date.now());
        showWarning(`The room code changed to ${nextRoomCode}. New participants need the new code.`);
        return;
      }
      setMode('idle');
      setRoomCode(null);
      setRoomExpiresAt(null);
      setParticipants([]);
      setShowParticipantsDropdown(false);
      setIsHost(false);
      setAllowCountdown(null);
      showError(endMessage ?? 'The room no longer exists. Start hosting again to continue.');
    });

    if (collaborationManagerRef.current) {
      collaborationManagerRef.current.onServerMessage('room-closed', handleRoomClosed);
      collaborationManagerRef.current.onServerMessage('participant-joined', handleParticipantJoined);
      collaborationManagerRef.current.onServerMessage('participant-left', handleParticipantLeft);
      collaborationManagerRef.current.onServerMessage('kicked', handleKicked);
      collaborationManagerRef.current.onServerMessage('room-expiring', handleRoomExpiring);
      collaborationManagerRef.current.onServerMessage('room-session-expired', handleRoomSessionExpired);
      collaborationManagerRef.current.onConnectionStateChange(handleConnectionStateChange);
    }

    return () => {
      unsubscribeSession?.();
      unsubscribeAvailability?.();
      // 메시지 핸들러 제거
      if (collaborationManagerRef.current) {
        collaborationManagerRef.current.offServerMessage('room-closed', handleRoomClosed);
        collaborationManagerRef.current.offServerMessage('participant-joined', handleParticipantJoined);
        collaborationManagerRef.current.offServerMessage('participant-left', handleParticipantLeft);
        collaborationManagerRef.current.offServerMessage('kicked', handleKicked);
        collaborationManagerRef.current.offServerMessage('room-expiring', handleRoomExpiring);
        collaborationManagerRef.current.offServerMessage('room-session-expired', handleRoomSessionExpired);
        collaborationManagerRef.current.offConnectionStateChange(handleConnectionStateChange);
      }
      // 컴포넌트 언마운트 시에는 연결을 유지하고 리스너만 해제 (중복 언마운트/마운트 보호)
    };
  }, [clientId, isHost]);


  const handleStartHost = async () => {
    if (!collaborationManagerRef.current) {
      showError('Collaboration manager not initialized');
      return;
    }

    try {
      setMode('loading');

      // WebSocket 연결
      if (!collaborationManagerRef.current.connected) {
        await collaborationManagerRef.current.connect();
      }

      // 룸 생성 및 호스팅 시작
      const newRoomCode = await collaborationManagerRef.current.startHosting();
      
      setRoomUnavailable(false);
      setRoomCode(newRoomCode);
      setRoomExpiresAt(collaborationManagerRef.current.getRoomExpiresAt());
      setExpiryNow(Date.now());
      setMode('hosting');
      setIsHost(true);
      
      setParticipants([{
        id: clientId,
        name: 'You',
        connectionState: 'connected'
      }]);

    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to start hosting';
      showError(errorMessage);
      setMode('idle');
    }
  };

  const handleJoin = () => {
    setMode('joining');
    // 입력 필드 포커스
    setTimeout(() => {
      joinInputRef.current?.focus();
    }, 0);
  };

  const handleJoinConfirm = async () => {
    if (joinRoomCode.trim().length !== 4) {
      return;
    }

    if (!collaborationManagerRef.current) {
      showError('Collaboration manager not initialized');
      return;
    }

    const roomCodeToJoin = joinRoomCode.trim();

    try {
      setMode('loading');

      // WebSocket 연결
      if (!collaborationManagerRef.current.connected) {
        await collaborationManagerRef.current.connect();
      }

      // 룸 조인
      await collaborationManagerRef.current.joinRoom(roomCodeToJoin);
      
      // 호스트 ID 가져오기
      const hostId = collaborationManagerRef.current.getHostId();
      
      setRoomCode(roomCodeToJoin);
      setMode('hosting');
      setIsHost(false);
      
      // 호스트 연결 상태 조회
      const hostConnectionState = collaborationManagerRef.current.getHostConnectionState();
      
      // 참가자 목록 (호스트 포함)
      setParticipants([
        {
          id: hostId || 'unknown',
          name: hostId === clientId ? 'You' : 'Host',
          connectionState: hostConnectionState || 'connecting'
        },
        {
          id: clientId,
          name: 'You',
          connectionState: 'connected' // 자신은 항상 연결됨
        }
      ]);
      setJoinRoomCode('');

    } catch (err) {
      console.error('Failed to join room:', err);
      showError(err instanceof Error ? err.message : 'Failed to join room');
      setMode('joining');
    }
  };

  const handleCancel = () => {
    setMode('idle');
    setRoomCode(null);
    setParticipants([]);
    setJoinRoomCode('');
    setShowParticipantsDropdown(false);
    setIsHost(false);
  };

  const handleStopHost = async () => {
    if (collaborationManagerRef.current) {
      try {
        // CollaborationManager가 호스트/게스트 구분하여 처리
        collaborationManagerRef.current.disconnect();
      } catch (err) {
        console.error('Error stopping host:', err);
        showError(err instanceof Error ? err.message : 'Failed to stop hosting');
      }
    }

    setMode('idle');
    setRoomCode(null);
    setParticipants([]);
    setShowParticipantsDropdown(false);
    setIsHost(false);
    setAllowCountdown(null);
    setHostCooldown(5);
  };

  const handleLeave = async () => {
    if (collaborationManagerRef.current) {
      try {
        collaborationManagerRef.current.disconnect();
      } catch (err) {
        console.error('Error leaving room:', err);
      }
    }

    setMode('idle');
    setRoomCode(null);
    setParticipants([]);
    setShowParticipantsDropdown(false);
    setIsHost(false);
  };

  const handleAllowParticipant = async () => {
    if (!collaborationManagerRef.current || !roomCode) {
      showError('Not connected to a room');
      return;
    }

    if (!collaborationManagerRef.current.connected) {
      showError('Unknown error occurred. Please try again later.');
      return;
    }

    try {
      await collaborationManagerRef.current.allowJoin(60);
      
      // Allow join for 60 seconds
      setAllowCountdown(60);
    } catch (err) {
      console.error('Failed to allow join:', err);
      setAllowCountdown(null);
      showError(collaborationManagerRef.current?.connected ? (err instanceof Error ? err.message : 'Failed to allow join') : 'Unknown error occurred. Please try again later.');
    }
  };

  const handleKickParticipant = async (participantId: string) => {
    if (!collaborationManagerRef.current || !isHost) {
      showError('Only host can kick participants');
      return;
    }

    try {
      await collaborationManagerRef.current.kickParticipant(participantId);
      
      // 참가자 목록에서 제거 (서버에서 participant-left 메시지가 올 때까지 기다리지 않고 즉시 제거)
      setParticipants(prev => prev.filter(p => p.id !== participantId));
      
    } catch (err) {
      console.error('Failed to kick participant:', err);
      showError(err instanceof Error ? err.message : 'Failed to kick participant');
    }
  };

  // 카운트다운 타이머
  useEffect(() => {
    if (allowCountdown === null || allowCountdown <= 0) {
      return;
    }

    const timer = setInterval(() => {
      setAllowCountdown((prev) => {
        if (prev === null || prev <= 1) {
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [allowCountdown]);

  useEffect(() => {
    if (allowCountdown === null || allowCountdown <= 0) {
      return;
    }

    const timer = setInterval(() => {
      const manager = collaborationManagerRef.current;
      if (manager && !manager.connected) {
        setAllowCountdown(null);
        showError('Unknown error occurred. Please try again later.');
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [allowCountdown]);

  // 호스트 쿨다운 타이머
  useEffect(() => {
    if (hostCooldown === null || hostCooldown <= 0) {
      return;
    }

    const timer = setInterval(() => {
      setHostCooldown((prev) => {
        if (prev === null || prev <= 1) {
          return null;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [hostCooldown]);

  // 외부 클릭 감지
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && event.target instanceof Node && !dropdownRef.current.contains(event.target)) {
        setShowParticipantsDropdown(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const [showCollaborationDropdown, setShowCollaborationDropdown] = useState(false);
  const collaborationButtonRef = useRef<HTMLDivElement>(null);

  // 드롭다운 외부 클릭 시 닫기
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (collaborationButtonRef.current && event.target instanceof Node && !collaborationButtonRef.current.contains(event.target)) {
        setShowCollaborationDropdown(false);
      }
    };

    if (showCollaborationDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showCollaborationDropdown]);

  // 어드민 미리보기: 실제로 호스팅하지 않을 때만 가상 방을 보여준다 (서버 요청 없음)
  const previewHosting = mode === 'idle' ? uiPreview.hosting : null;
  const viewMode: CollaborationMode = previewHosting ? 'hosting' : mode;
  const viewRoomUnavailable = !previewHosting && isHost && roomUnavailable;
  const viewRoomCode = previewHosting ? '0000' : roomCode;
  const viewIsHost = previewHosting ? true : isHost;
  const viewParticipants: Participant[] = previewHosting
    ? [
        { id: clientId, name: 'You', connectionState: 'connected' },
        ...previewHosting.guests.map((name, index) => ({
          id: `preview-guest-${index}`,
          name,
          connectionState: (['connected', 'connecting', 'failed'] as ConnectionState[])[index % 3],
        })),
      ]
    : participants;
  const viewExpiresAt = previewHosting ? previewHosting.expiresAt : roomExpiresAt;
  const viewSessionStatus = previewHosting ? previewHosting.sessionStatus : session.status;
  const viewAllowCountdown = previewHosting ? (previewHosting.allowing ? 60 : null) : allowCountdown;
  const viewHandleStop = previewHosting ? () => setHostingPreview(null) : handleStopHost;
  const viewHandleAllow = previewHosting ? () => updateHostingPreview({ allowing: true }) : handleAllowParticipant;
  const viewHandleKick = previewHosting
    ? (participantId: string) => {
        const index = Number(participantId.replace('preview-guest-', ''));
        updateHostingPreview({ guests: previewHosting.guests.filter((_, i) => i !== index) });
      }
    : handleKickParticipant;

  return (
    <div className={styles.collaborationButtons}>
      {/* Loading 상태 */}
      {mode === 'loading' && (
        <div className={styles.loadingIndicator}>
          <span>Loading...</span>
        </div>
      )}

      {/* Idle 상태: Collaboration 드롭다운 버튼 */}
      {viewMode === 'idle' && (
        <div 
          ref={collaborationButtonRef}
          className={styles.collaborationButtonContainer}
          onMouseEnter={() => setShowCollaborationDropdown(true)}
          onMouseLeave={() => setShowCollaborationDropdown(false)}
        >
          <button
            className={styles.collaborationButton}
            title="Collaboration"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M12 2L2 7L12 12L22 7L12 2Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
              <path d="M2 17L12 22L22 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
              <path d="M2 12L12 17L22 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
            </svg>
            {!isNarrowScreen && <span>{windowWidth <= BREAKPOINTS.TEXT_SHORT ? 'Collab' : 'Collaboration'}</span>}
            {!isNarrowScreen && (
              <svg 
                width="12" 
                height="12" 
                viewBox="0 0 24 24" 
                fill="none" 
                xmlns="http://www.w3.org/2000/svg"
                className={styles.dropdownArrow}
              >
                <path d="M6 9L12 15L18 9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
              </svg>
            )}
          </button>
          {showCollaborationDropdown && (
            <div 
              className={styles.collaborationDropdown}
              onMouseEnter={() => setShowCollaborationDropdown(true)}
              onMouseLeave={() => setShowCollaborationDropdown(false)}
            >
              <button
                className={styles.dropdownItem}
                onClick={handleStartHost}
                disabled={hostCooldown !== null && hostCooldown > 0}
                title={hostCooldown !== null && hostCooldown > 0 ? `Please wait ${hostCooldown}s` : "Start hosting a new session"}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M12 2L2 7L12 12L22 7L12 2Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M2 17L12 22L22 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <path d="M2 12L12 17L22 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                </svg>
                <span>Host</span>
              </button>
              <button
                className={styles.dropdownItem}
                onClick={handleJoin}
                title="Join an existing session"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M16 21V19C16 17.9391 15.5786 16.9217 14.8284 16.1716C14.0783 15.4214 13.0609 15 12 15H5C3.93913 15 2.92172 15.4214 2.17157 16.1716C1.42143 16.9217 1 17.9391 1 19V21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <circle cx="8.5" cy="7" r="4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                  <line x1="17" y1="11" x2="23" y2="11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                  <line x1="20" y1="8" x2="20" y2="14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
                <span>Join</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Joining 상태: 방번호 입력 필드와 버튼들 */}
      {mode === 'joining' && (
        <div className={styles.joinInputContainer}>
          {isNarrowScreen && (
            <button
              className={styles.collaborationButton}
              title="Collaboration"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 2L2 7L12 12L22 7L12 2Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                <path d="M2 17L12 22L22 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
                <path d="M2 12L12 17L22 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
              </svg>
            </button>
          )}
          <input
            ref={joinInputRef}
            type="text"
            className={styles.joinInput}
            value={joinRoomCode}
            onChange={(e) => {
              const value = e.target.value.replace(/\D/g, '').slice(0, 4);
              setJoinRoomCode(value);
            }}
            placeholder="0000"
            maxLength={4}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleJoinConfirm();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                handleCancel();
              }
            }}
          />
          {!isNarrowScreen && (
            <>
              <button
                className={styles.joinConfirmButton}
                onClick={handleJoinConfirm}
                disabled={joinRoomCode.trim().length !== 4}
                title="Join"
              >
                Join
              </button>
              <button
                className={styles.cancelButton}
                onClick={handleCancel}
                title="Cancel"
              >
                Cancel
              </button>
            </>
          )}
        </div>
      )}

      {/* Hosting 상태: 드롭다운 */}
      {viewMode === 'hosting' && viewRoomCode && (
        <div ref={dropdownRef} className={styles.hostDropdownContainer}>
          <button
            className={styles.dropdownTrigger}
            onClick={() => {
              setExpiryNow(Date.now());
              setShowParticipantsDropdown(!showParticipantsDropdown);
            }}
            title="Room participants"
          >
            <span className={styles.roomCodeDisplay}>{viewRoomUnavailable ? 'No code' : viewRoomCode}</span>
            <svg 
              width="12" 
              height="12" 
              viewBox="0 0 24 24" 
              fill="none" 
              xmlns="http://www.w3.org/2000/svg"
              className={styles.dropdownArrow}
              style={{ transform: showParticipantsDropdown ? 'rotate(180deg)' : 'rotate(0deg)' }}
            >
              <path d="M6 9L12 15L18 9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
            </svg>
          </button>
          
          {showParticipantsDropdown && (
            <div className={styles.participantsDropdown}>
              <div className={styles.participantsList}>
                <div className={styles.participantsTitle}>
                  Participants ({viewParticipants.length}/4)
                </div>
                {viewRoomUnavailable && (
                  <div className={styles.roomExpiryHint}>
                    The room code no longer works. New participants cannot join.
                  </div>
                )}
                {viewIsHost && !viewRoomUnavailable && (() => {
                  const expiry = formatRoomExpiry(viewExpiresAt, expiryNow);
                  if (!expiry) return null;
                  return (
                    <div className={styles.roomExpiry} title="Room lifetime is set by the server when the room is created">
                      <span>{expiry.label}</span>
                      <span className={expiry.expired ? styles.roomExpiryExpired : styles.roomExpiryRemaining}>
                        {expiry.remaining}
                      </span>
                    </div>
                  );
                })()}
                {viewIsHost && !viewRoomUnavailable && viewSessionStatus === 'signed-out' && (
                  <div className={styles.roomExpiryHint}>
                    Rooms created while signed in last 6 hours (1 hour otherwise).{' '}
                    <button type="button" className={styles.roomExpiryLogin} onClick={openJaceLoginWindow}>
                      Log in
                    </button>
                  </div>
                )}
                {viewParticipants.map((participant) => {
                  const getConnectionStateIcon = (state?: ConnectionState) => {
                    switch (state) {
                      case 'connected':
                        return (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={styles.connectionIcon} style={{ color: 'var(--connection-good)' }}>
                            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" fill="currentColor" />
                          </svg>
                        );
                      case 'connecting':
                        return (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={styles.connectionIcon} style={{ color: 'var(--connection-fair)' }}>
                            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" fill="none" strokeDasharray="4 4" />
                          </svg>
                        );
                      case 'disconnected':
                      case 'failed':
                      case 'closed':
                        return (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={styles.connectionIcon} style={{ color: 'var(--connection-poor)' }}>
                            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" fill="none" />
                            <line x1="8" y1="8" x2="16" y2="16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                            <line x1="16" y1="8" x2="8" y2="16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                          </svg>
                        );
                      default:
                        return (
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={styles.connectionIcon} style={{ color: 'var(--connection-unknown)' }}>
                            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" fill="none" />
                          </svg>
                        );
                    }
                  };

                  const getConnectionStateText = (state?: ConnectionState) => {
                    switch (state) {
                      case 'connected':
                        return 'Connected';
                      case 'connecting':
                        return 'Connecting...';
                      case 'disconnected':
                        return 'Disconnected';
                      case 'failed':
                        return 'Failed';
                      case 'closed':
                        return 'Closed';
                      default:
                        return 'Unknown';
                    }
                  };

                  const isSelf = participant.id === clientId;
                  const canKick = viewIsHost && !isSelf;

                  return (
                    <div key={participant.id} className={styles.participantItem} title={getConnectionStateText(participant.connectionState)}>
                      {getConnectionStateIcon(participant.connectionState)}
                      <span className={styles.participantName}>{participant.name}</span>
                      {canKick && (
                        <button
                          className={styles.kickButton}
                          onClick={(e) => {
                            e.stopPropagation();
                            viewHandleKick(participant.id);
                          }}
                          title={`Kick ${participant.name}`}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <path d="M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                            <path d="M6 6L18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                          </svg>
                        </button>
                      )}
                    </div>
                  );
                })}
                {viewIsHost && (
                  <div className={styles.dropdownFooter}>
                    <div className={styles.footerButtons}>
                      {viewAllowCountdown !== null && viewAllowCountdown > 0 ? (
                        <div className={styles.countdownDisplay}>
                          Allow: {viewAllowCountdown}s
                        </div>
                      ) : (
                        <button
                          className={styles.allowButton}
                          onClick={viewHandleAllow}
                          disabled={viewRoomUnavailable}
                          title="Allow participants to join for 1 minute"
                        >
                          Allow 1min
                        </button>
                      )}
                      <button
                        className={styles.stopHostButton}
                        onClick={viewHandleStop}
                        title="Stop hosting"
                      >
                        Stop Hosting
                      </button>
                    </div>
                  </div>
                )}
                {!viewIsHost && (
                  <div className={styles.dropdownFooter}>
                    <button
                      className={styles.stopHostButton}
                      onClick={handleLeave}
                      title="Leave session"
                    >
                      Leave
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default CollaborationButtons;
