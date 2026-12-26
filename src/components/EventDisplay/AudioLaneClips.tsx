import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { isCollaborationSessionActive } from '../../core/sync/collaborationSession';
import { getSoundWave, subscribeWaves, type SoundWave } from '../../core/sounds/peakCache';
import { hasSound } from '../../core/sounds/soundStore';
import { clipStartSeconds, secondsToClipTick, splitClip } from '../../domain/audio/audioClips';
import { peakRange } from '../../domain/audio/peaks';
import { useArrangementTiming } from '../../hooks/useArrangementTiming';
import { getAudioClips, newClipId } from '../../store/actions/audioClipActions';
import { editAudioClips } from '../../store/actions/userEdits';
import { getProject, subscribeToProjectChanges } from '../../store/projectStore';
import { useUIState, isSplitMode } from '../../store/uiStore';
import type { AudioClip } from '../../types/project';
import { getClipPreview, startClipDrag, subscribeClipPreview } from './audioClipDrag';
import { gainToDb, GAIN_MAX_DB, GAIN_MIN_DB, type ClipDragMode } from './audioClipEdit';
import styles from './AudioClips.module.css';
import laneStyles from './EventDisplay.module.css';

/** 한 조각의 파형을 그리는 최대 열 수 */
const MAX_COLUMNS = 4096;
const HEADER_PX = 14;

interface AudioLaneClipsProps {
  trackId: string;
  height: number;
  pixelsPerSecond: number;
  visibleStartTime: number;
  visibleEndTime: number;
  selectedClipIds: ReadonlySet<string>;
}

/** 파형의 위아래 선. `from`과 `to`는 조각 안의 초입니다. */
function wavePath(wave: SoundWave, clip: AudioClip, from: number, to: number, columns: number, height: number): string {
  const rate = wave.format.sampleRate;
  const scale = Math.min(MAX_COLUMNS, clip.gain * height / 2);
  const middle = height / 2;
  const top: string[] = [];
  const bottom: string[] = [];
  for (let column = 0; column < columns; column++) {
    const at = clip.offsetSeconds + from + (to - from) * column / columns;
    const [min, max] = peakRange(wave.peaks, at * rate, (at + (to - from) / columns) * rate);
    const high = Math.max(0, middle - Math.max(max * scale, 0.5));
    const low = Math.min(height, middle - Math.min(min * scale, -0.5));
    top.push(`${column},${high.toFixed(1)}`);
    bottom.push(`${column},${low.toFixed(1)}`);
  }
  return `M${top.join('L')}L${bottom.reverse().join('L')}Z`;
}

const Waveform = React.memo(function Waveform({ clip, from, to, width, height }: {
  clip: AudioClip; from: number; to: number; width: number; height: number;
}) {
  const wave = useSyncExternalStore(subscribeWaves, () => getSoundWave(clip.soundId));
  const columns = Math.max(1, Math.min(MAX_COLUMNS, Math.ceil(width)));
  const path = useMemo(
    () => wave ? wavePath(wave, clip, from, to, columns, height) : null,
    [wave, clip, from, to, columns, height],
  );
  if (!path) return null;
  return (
    <svg className={styles.wave} data-waveform width="100%" height={height} viewBox={`0 0 ${columns} ${height}`}
      preserveAspectRatio="none" aria-hidden="true">
      <path d={path} />
    </svg>
  );
});

const seconds = (value: number) => `${value.toFixed(2)} s`;
const decibels = (gain: number) => gain <= 0 ? '-inf dB' : `${gainToDb(gain) >= 0 ? '+' : ''}${gainToDb(gain).toFixed(1)} dB`;

export const AudioLaneClips: React.FC<AudioLaneClipsProps> = ({
  trackId, height, pixelsPerSecond, visibleStartTime, visibleEndTime, selectedClipIds,
}) => {
  const ui = useUIState();
  const { grid } = useArrangementTiming();
  const preview = useSyncExternalStore(subscribeClipPreview, getClipPreview);
  const [, setRevision] = useState(0);
  // 조각과 소리 목록, 도착한 소리를 다시 읽습니다.
  useEffect(() => subscribeToProjectChanges(event => {
    if (event.type === 'audioClip' || event.type === 'sounds' || event.type === 'replace') {
      setRevision(value => value + 1);
    }
  }), []);

  const project = getProject();
  const all = getAudioClips();
  const previews = new Map(preview && !preview.copy ? preview.clips.map(clip => [clip.id, clip]) : []);
  const shown = [
    ...all.map(clip => previews.get(clip.id) ?? clip),
    ...(preview?.copy ? preview.clips.map(clip => ({ ...clip, id: `${clip.id}-copy` })) : []),
  ].filter(clip => clip.trackId === trackId);
  const split = isSplitMode(ui.cursorMode);
  const clipHeight = height - 2;
  const bodyHeight = Math.max(8, clipHeight - HEADER_PX - 2);

  const begin = (event: React.MouseEvent<HTMLElement>, clip: AudioClip, mode: ClipDragMode) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const stored = all.find(item => item.id === clip.id);
    if (!stored) return;
    if (event.altKey || split) {
      const rect = event.currentTarget.closest('[data-audio-clip]')!.getBoundingClientRect();
      let at = clipStartSeconds(project, stored) + (event.clientX - rect.left) / pixelsPerSecond;
      if (ui.isQuantizeEnabled) at = grid.snapTime(at);
      const halves = splitClip(project, stored, secondsToClipTick(project, at), newClipId());
      if (halves) editAudioClips([{ before: stored, after: halves[0] }, { before: null, after: halves[1] }]);
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      // 누른 채 끌면 복사이므로 선택에서 빼는 것은 클릭에서 합니다.
      if (!selectedClipIds.has(clip.id)) ui.addSelectedClipId(clip.id);
    } else if (!selectedClipIds.has(clip.id)) {
      ui.setSelectedClipIds(new Set([clip.id]));
    }
    ui.setSelectedTrackId(stored.trackId);
    const selectedIds = selectedClipIds.has(clip.id) ? selectedClipIds
      : event.shiftKey || event.ctrlKey || event.metaKey ? new Set([...selectedClipIds, clip.id]) : new Set([clip.id]);
    startClipDrag({
      mode, clip: stored, clientX: event.clientX, clientY: event.clientY, pixelsPerSecond, selectedIds,
      snap: ui.isQuantizeEnabled ? grid.snapTime : value => value,
      select: ids => ui.setSelectedClipIds(new Set(ids)),
    });
  };

  return (
    <>
      {shown.length === 0 && (
        <span className={laneStyles.emptyTrackHint} data-empty-track-hint>Drop an audio file here</span>
      )}
      {shown.map(clip => {
        const start = clipStartSeconds(project, clip);
        const end = start + clip.durationSeconds;
        if (end < visibleStartTime || start > visibleEndTime) return null;
        const width = clip.durationSeconds * pixelsPerSecond;
        const from = Math.max(0, visibleStartTime - start);
        const to = Math.min(clip.durationSeconds, visibleEndTime - start);
        const sound = project.audioFiles?.find(entry => entry.id === clip.soundId);
        const name = sound?.originalName ?? 'Audio';
        const missing = hasSound(clip.soundId) ? null
          : isCollaborationSessionActive() ? 'Sound not received' : 'Missing sound';
        const selected = selectedClipIds.has(clip.id);
        const fadeIn = clip.fadeInSeconds * pixelsPerSecond;
        const fadeOut = clip.fadeOutSeconds * pixelsPerSecond;
        const gainTop = HEADER_PX + bodyHeight * (GAIN_MAX_DB - gainToDb(clip.gain)) / (GAIN_MAX_DB - GAIN_MIN_DB);
        return (
          <div
            key={clip.id}
            className={`${laneStyles.clip} ${styles.audioClip} ${selected ? styles.selected : ''} ${missing ? styles.missing : ''}`}
            data-clip-id={clip.id}
            data-audio-clip
            data-selected={selected || undefined}
            style={{ left: `${start * pixelsPerSecond}px`, width: `${width}px`, height: `${clipHeight}px`, top: '1px' }}
            title={`${name}\n${seconds(clip.durationSeconds)}, ${decibels(clip.gain)}\nDrag to move, drag an edge to trim, Alt+Click to split`}
            onMouseDown={event => begin(event, clip, 'move')}
            onClick={event => {
              event.stopPropagation();
              if (event.ctrlKey || event.metaKey || event.shiftKey) return;
              if (!event.altKey && !split) ui.setSelectedClipIds(new Set([clip.id]));
            }}
            onDoubleClick={event => event.stopPropagation()}
          >
            <div className={styles.name}>{missing ? `${missing}: ${name}` : name}</div>
            <div className={styles.body} style={{ top: `${HEADER_PX}px`, height: `${bodyHeight}px` }}>
              {!missing && to > from && (
                <div style={{ position: 'absolute', left: `${from * pixelsPerSecond}px`, width: `${(to - from) * pixelsPerSecond}px` }}>
                  <Waveform clip={clip} from={from} to={to} width={(to - from) * pixelsPerSecond} height={bodyHeight} />
                </div>
              )}
              <svg className={styles.fades} width="100%" height="100%" aria-hidden="true">
                {fadeIn > 0 && <line x1={0} y1={bodyHeight} x2={fadeIn} y2={0} />}
                {fadeOut > 0 && <line x1={width - fadeOut} y1={0} x2={width} y2={bodyHeight} />}
              </svg>
            </div>
            <div className={styles.gainLine} data-clip-handle="gain" style={{ top: `${gainTop}px` }}
              title={`Gain ${decibels(clip.gain)}. Drag up or down, double-click to reset`}
              onMouseDown={event => begin(event, clip, 'gain')}
              onDoubleClick={event => {
                event.stopPropagation();
                const stored = all.find(item => item.id === clip.id);
                if (stored) editAudioClips([{ before: stored, after: { ...stored, gain: 1 } }]);
              }} />
            <div className={`${styles.trim} ${styles.trimLeft}`} data-clip-handle="left"
              onMouseDown={event => begin(event, clip, 'left')} />
            <div className={`${styles.trim} ${styles.trimRight}`} data-clip-handle="right"
              onMouseDown={event => begin(event, clip, 'right')} />
            <div className={styles.fadeHandle} data-clip-handle="fadeIn" style={{ left: `${fadeIn}px` }}
              title={`Fade in ${seconds(clip.fadeInSeconds)}`} onMouseDown={event => begin(event, clip, 'fadeIn')} />
            <div className={styles.fadeHandle} data-clip-handle="fadeOut" style={{ left: `${width - fadeOut}px` }}
              title={`Fade out ${seconds(clip.fadeOutSeconds)}`} onMouseDown={event => begin(event, clip, 'fadeOut')} />
          </div>
        );
      })}
    </>
  );
};
