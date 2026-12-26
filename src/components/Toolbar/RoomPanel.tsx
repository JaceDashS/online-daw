import React, { useState } from 'react';
import styles from './CollaborationButtons.module.css';
import type { ConnectionState } from '../../core/sync/types/p2p';
import { openJaceLoginWindow } from '../../core/auth/jaceSession';
import { formatRoomExpiry } from '../../core/sync/roomExpiry';
import { buildInviteLink } from '../../core/sync/inviteLink';
import { peerColor } from '../../core/sync/presence';
import CopyButton from './CopyButton';
import NameField from './NameField';

export interface RoomParticipant {
  id: string;
  name: string;
  /** 색 번호. 아직 모르면 null */
  number: number | null;
  isSelf: boolean;
  isHost: boolean;
  connectionState?: ConnectionState;
}

interface RoomPanelProps {
  participants: RoomParticipant[];
  roomCode: string;
  isHost: boolean;
  roomUnavailable: boolean;
  expiresAt: number | null;
  now: number;
  signedOut: boolean;
  allowCountdown: number | null;
  nameFallback: string;
  onAllow: () => void;
  onStop: () => void;
  onKick: (participantId: string) => void;
  onLeave: () => void;
}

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

const RoomPanel: React.FC<RoomPanelProps> = ({
  participants, roomCode, isHost, roomUnavailable, expiresAt, now, signedOut, allowCountdown, nameFallback,
  onAllow, onStop, onKick, onLeave,
}) => {
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  const expiry = isHost && !roomUnavailable ? formatRoomExpiry(expiresAt, now) : null;
  const inviteLink = buildInviteLink(roomCode);
  const allowing = allowCountdown !== null && allowCountdown > 0;
  // 호스트에게 지금 할 일. 누군가 들어온 뒤에는 입장을 허용한 동안에만 보입니다.
  const help = !isHost || roomUnavailable ? null
    : allowing ? `People with the code can join for another ${allowCountdown}s.`
      : participants.length <= 1 ? 'Send the code to a friend, then press Allow. That lets people join for 1 minute.'
        : null;

  return (
    <div className={styles.participantsDropdown}>
      <div className={styles.participantsList}>
        {!roomUnavailable && (
          <div className={styles.codeRow}>
            <span className={styles.codeValue} title="Room code">{roomCode}</span>
            <CopyButton label="Copy code" title="Copy room code" value={roomCode} onRefused={setManualCopy} />
            {inviteLink && (
              <CopyButton label="Copy link" title="Copy invitation link" value={inviteLink} onRefused={setManualCopy} />
            )}
          </div>
        )}
        {manualCopy !== null && (
          <input
            className={styles.copyFallback}
            aria-label="Text to copy"
            readOnly
            value={manualCopy}
            autoFocus
            onFocus={(event) => event.target.select()}
          />
        )}
        {help && <p className={styles.roomHelp}>{help}</p>}
        <div className={styles.participantsTitle}>
          Participants ({participants.length}/4)
        </div>
        {roomUnavailable && (
          <div className={styles.roomExpiryHint}>
            The room code no longer works. New participants cannot join.
          </div>
        )}
        {expiry && (
          <div className={styles.roomExpiry} title="Room lifetime is set by the server when the room is created">
            <span>{expiry.label}</span>
            <span className={expiry.expired ? styles.roomExpiryExpired : styles.roomExpiryRemaining}>
              {expiry.remaining}
            </span>
          </div>
        )}
        {isHost && !roomUnavailable && signedOut && (
          <div className={styles.roomExpiryHint}>
            Rooms created while signed in last 6 hours (1 hour otherwise).{' '}
            <button type="button" className={styles.roomExpiryLogin} onClick={openJaceLoginWindow}>
              Log in
            </button>
          </div>
        )}
        {participants.map((participant) => (
          <div key={participant.id} className={styles.participantItem} title={getConnectionStateText(participant.connectionState)}>
            {getConnectionStateIcon(participant.connectionState)}
            {participant.number !== null && (
              <span className={styles.peerDot} style={{ backgroundColor: peerColor(participant.number) }} aria-hidden="true" />
            )}
            <span className={styles.participantName} data-participant-name>{participant.name}</span>
            <span className={styles.participantTag}>
              {[participant.isHost && participant.name !== 'Host' && 'Host', participant.isSelf && 'You'].filter(Boolean).join(' · ')}
            </span>
            {isHost && !participant.isSelf && (
              <button
                className={styles.kickButton}
                onClick={(e) => {
                  e.stopPropagation();
                  onKick(participant.id);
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
        ))}
        <NameField className={styles.panelName} fallback={nameFallback} />
        <div className={styles.dropdownFooter}>
          {isHost ? (
            <div className={styles.footerButtons}>
              {allowing ? (
                <div className={styles.countdownDisplay}>
                  Allow: {allowCountdown}s
                </div>
              ) : (
                <button
                  className={styles.allowButton}
                  onClick={onAllow}
                  disabled={roomUnavailable}
                  title="Allow participants to join for 1 minute"
                >
                  Allow 1min
                </button>
              )}
              <button className={styles.stopHostButton} onClick={onStop} title="Stop hosting">
                Stop Hosting
              </button>
            </div>
          ) : (
            <button className={styles.stopHostButton} onClick={onLeave} title="Leave session">
              Leave
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default RoomPanel;
