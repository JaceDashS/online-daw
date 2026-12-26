/**
 * MIDI 입력, 연주, 녹음을 앱의 엔진과 트랜스포트에 잇습니다.
 * 메시지를 받으면 먼저 소리를 내고 그다음에 녹음에 담습니다.
 */
import { MidiInput, browserMidiEnvironment } from './midiInput';
import { LivePlayer, resolveLiveTrack } from './livePlayer';
import { MidiRecorder } from '../recording/midiRecorder';
import { RecordingSession } from '../recording/recordingSession';
import { playbackController } from '../audio/PlaybackController';
import { showBufferSizeHintOnce } from '../audio/bufferSizeHint';
import { getProject } from '../../store/projectState';
import { subscribeToProjectChanges, subscribeToTrackChanges } from '../../store/projectEvents';
import { isCollaborationSessionActive } from '../sync/collaborationSession';
import type { Track } from '../../types/project';
import { isAudioTrack } from '../../domain/audio/audioClips';

let selectedTrackId: string | null = null;
let quantize = false;

export const midiInput = new MidiInput(browserMidiEnvironment());
export const livePlayer = new LivePlayer(playbackController.getEngine());

export const midiRecorder = new MidiRecorder({
  clock: {
    now: () => performance.now(),
    audioNow: () => playbackController.getEngine().getCurrentTime(),
    outputLatency: () => {
      const { outputLatency, baseLatency } = playbackController.getEngine().getLatencyInfo();
      // outputLatency를 알려 주지 않는 브라우저는 baseLatency까지만 뺀다.
      return outputLatency || baseLatency || 0;
    },
  },
  transport: playbackController,
  isQuantizeEnabled: () => quantize,
  pedalsDown: () => livePlayer.pedalsDown(),
  unavailableReason: () => {
    if (midiInput.getState().status !== 'connected') {
      return 'Connect a MIDI keyboard to record. Use the MIDI button next to Record.';
    }
    const track = getLiveTrack();
    if (!track) return 'Add an instrument track to record.';
    return isAudioTrack(track) ? 'MIDI cannot be recorded on an audio track. Select an instrument track to record.' : null;
  },
});

export const recordingSession = new RecordingSession(midiRecorder);

/** 녹음 중에는 녹음하는 트랙을, 아니면 선택한 트랙(없으면 첫 트랙)을 연주합니다. */
export function getLiveTrack(): Track | null {
  return resolveLiveTrack(getProject(), recordingSession.getTrackId() ?? selectedTrackId);
}

export function releaseAllKeys(): void {
  livePlayer.releaseAll();
  midiRecorder.releaseKeys();
}

/** 첫 음이 늦거나 빠지지 않도록 믹서 상태와 선택한 트랙의 샘플을 준비합니다. */
export async function prepareLiveTrack(): Promise<void> {
  if (midiInput.getState().status !== 'connected') return;
  const track = getLiveTrack();
  try {
    await playbackController.prepareLive();
    if (track) await playbackController.getEngine().prepareInstrument(track.instrument);
  } catch (error) {
    console.warn('[midiSession] Failed to prepare live playing', error);
  }
}

export function setLiveSelection(trackId: string | null): void {
  if (selectedTrackId === trackId) return;
  selectedTrackId = trackId;
  livePlayer.releaseAll();
  void prepareLiveTrack();
}

export function setRecordingQuantize(enabled: boolean): void {
  quantize = enabled;
}

midiInput.onMessage((message, timeStamp, inputId) => {
  const project = getProject();
  livePlayer.handle(message, inputId, getLiveTrack(), project.tracks.some(track => track.solo));
  midiRecorder.handle(message, timeStamp, inputId);
  if (message.type === 'noteOn') showBufferSizeHintOnce();
});
midiInput.onDeviceLost(() => {
  livePlayer.releaseAll(true);
  midiRecorder.releaseKeys(true);
});

let connected = false;
midiInput.subscribe(() => {
  const next = midiInput.getState().status === 'connected';
  if (next && !connected) void prepareLiveTrack();
  connected = next;
});

playbackController.subscribeHalt(() => {
  recordingSession.stop();
  livePlayer.releaseAll();
});

subscribeToTrackChanges(event => {
  if (event.type === 'remove') {
    if (event.trackId === recordingSession.getTrackId()) recordingSession.discard();
    livePlayer.releaseAll();
    void prepareLiveTrack();
  } else if (event.changes.instrument !== undefined) {
    livePlayer.releaseAll();
    void prepareLiveTrack();
  }
});

subscribeToProjectChanges(event => {
  if (event.type !== 'replace') return;
  const trackId = recordingSession.getTrackId();
  // 방에서 같은 곡을 다시 받은 것은 이어서 녹음하고, 다른 곡을 열었으면 버린다.
  if (trackId !== null && !(isCollaborationSessionActive() && getProject().tracks.some(track => track.id === trackId))) {
    recordingSession.discard();
  }
  livePlayer.releaseAll();
  void prepareLiveTrack();
});

if (typeof window !== 'undefined' && typeof document !== 'undefined' && window.addEventListener) {
  window.addEventListener('blur', releaseAllKeys);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') releaseAllKeys();
  });
  // MIDI 메시지는 사용자 제스처가 아니라서, 자동 연결한 뒤에는 첫 클릭이나 키에서 오디오를 깨운다.
  const resume = () => {
    const context = playbackController.getEngine().getContext();
    if (context?.state === 'suspended') void context.resume().catch(() => {});
  };
  window.addEventListener('pointerdown', resume, true);
  window.addEventListener('keydown', resume, true);
}
