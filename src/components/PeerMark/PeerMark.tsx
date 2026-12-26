import React from 'react';
import styles from './PeerMark.module.css';
import { peerColor, peerLabel, peerShortLabel, type PresencePeer } from '../../core/sync/presence';

interface PeerMarksProps {
  peers: PresencePeer[];
  /** 트랙 헤더와 파트 중 어디에 붙는지 */
  place: 'track' | 'part';
}

/** 다른 사람이 작업하는 곳의 표시. 색에만 의존하지 않도록 이름을 함께 씁니다. */
const PeerMarks: React.FC<PeerMarksProps> = ({ peers, place }) => {
  if (!peers.length) return null;
  return (
    <span className={`${styles.marks} ${place === 'part' ? styles.onPart : styles.onTrack}`}>
      {peers.map(peer => {
        const description = `${peerLabel(peer)} is ${place === 'part' ? 'editing this part' : 'on this track'}`;
        return (
          <span
            key={peer.id}
            className={styles.mark}
            style={{ borderColor: peerColor(peer.number) }}
            title={description}
            aria-label={description}
            data-peer-mark={place}
            data-peer-number={peer.number}
          >
            {peers.length > 1 ? peerShortLabel(peer) : peerLabel(peer)}
          </span>
        );
      })}
    </span>
  );
};

export default PeerMarks;
