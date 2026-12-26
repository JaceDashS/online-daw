/**
 * 누르고 있는 건반을 소리로 바꿉니다. MIDI 메시지를 받은 자리에서 바로 음을 시작하며,
 * React 렌더링이나 스케줄러를 거치지 않습니다.
 */
import type { MidiInputMessage } from './midiMessages';
import type { Project, Track } from '../../types/project';
import { isTrackAudible } from '../audio/buildPlaybackEvents';
import { isAudioTrack } from '../../domain/audio/audioClips';

export interface LiveVoice { release(): void }

export interface LiveNoteRequest {
  midi: number;
  velocity: number;
  trackId: string;
  trackVolume: number;
  trackPan: number;
  instrument: string;
}

export interface LiveEngine {
  playLiveNote(request: LiveNoteRequest): LiveVoice | null;
}

/**
 * 선택한 트랙이 없으면(마스터 선택 포함) 첫 악기 트랙입니다.
 * 선택한 오디오 트랙은 그대로 돌려주어 연주와 녹음이 거절하게 합니다.
 */
export function resolveLiveTrack(project: Project, selectedTrackId: string | null): Track | null {
  return project.tracks.find(track => track.id === selectedTrackId)
    ?? project.tracks.find(track => !isAudioTrack(track)) ?? null;
}

export class LivePlayer {
  private engine: LiveEngine;
  private held = new Map<string, { voice: LiveVoice; channel: string }>();
  /** 건반은 뗐지만 페달이 붙잡고 있는 음 */
  private sustained = new Map<string, LiveVoice[]>();
  private pedals = new Map<string, number>();

  constructor(engine: LiveEngine) {
    this.engine = engine;
  }

  handle(message: MidiInputMessage, inputId: string, track: Track | null, hasSolo: boolean): void {
    const channel = `${inputId}:${message.channel}`;
    if (message.type === 'sustain') {
      this.pedals.set(channel, message.value);
      if (message.value < 64) {
        for (const voice of this.sustained.get(channel) ?? []) voice.release();
        this.sustained.delete(channel);
      }
      return;
    }
    const key = `${channel}:${message.note}`;
    if (message.type === 'noteOff') {
      const note = this.held.get(key);
      if (!note) return;
      this.held.delete(key);
      if ((this.pedals.get(channel) ?? 0) >= 64) {
        const voices = this.sustained.get(channel) ?? [];
        voices.push(note.voice);
        this.sustained.set(channel, voices);
      } else note.voice.release();
      return;
    }
    this.held.get(key)?.voice.release();
    this.held.delete(key);
    if (!track || isAudioTrack(track) || !isTrackAudible(track, hasSolo)) return;
    const voice = this.engine.playLiveNote({
      midi: message.note, velocity: message.velocity, trackId: track.id,
      trackVolume: track.volume ?? 1, trackPan: track.pan ?? 0, instrument: track.instrument,
    });
    if (voice) this.held.set(key, { voice, channel });
  }

  /** 지금 밟고 있는 페달. MIDI 채널별 값입니다. */
  pedalsDown(): Array<{ channel: number; value: number }> {
    const down = new Map<number, number>();
    for (const [key, value] of this.pedals) {
      if (value >= 64) down.set(Number(key.slice(key.lastIndexOf(':') + 1)), value);
    }
    return [...down].map(([channel, value]) => ({ channel, value }));
  }

  /**
   * 누르거나 페달이 붙잡은 음을 모두 뗍니다. 페달 상태는 장치가 사라졌을 때만 잊습니다.
   */
  releaseAll(forgetPedals = false): void {
    for (const { voice } of this.held.values()) voice.release();
    for (const voices of this.sustained.values()) for (const voice of voices) voice.release();
    this.held.clear();
    this.sustained.clear();
    if (forgetPedals) this.pedals.clear();
  }
}
