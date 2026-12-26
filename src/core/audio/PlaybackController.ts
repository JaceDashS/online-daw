import { subscribeToTrackChanges, getProject, subscribeToProjectChanges } from '../../store/projectStore';
import { subscribeToMidiPartChanges, subscribeToMidiNoteChanges } from '../../store/projectEvents';
import { getPlaybackTime } from '../../utils/playbackTimeStore';
import { getBpm, getTimeSignature } from '../../utils/midiTickUtils';
import type { MidiPart, Project } from '../../types/project';
import type { AudioEngine } from './AudioEngine';
import { playbackAudioEngine } from './playbackAudioEngine';
import { buildPlaybackEvents, isTrackAudible, type NoteEvent } from './buildPlaybackEvents';
import { getScheduleLogEnabled } from '../../utils/debugLogToggles';
import { enqueueDebugLog } from '../../utils/debugLogger';
import { Metronome } from './Metronome';
import { AudioClipPlayer } from './audioClipPlayer';
import { createSoundBlocks } from './soundBlocks';
import { getSound } from '../sounds/soundStore';
import { subscribeToAudioClipChanges } from '../../store/projectEvents';
import {
  createPlaybackAnchor,
  getAudioTimeForTimelineTime,
  getTimelineTimeAtAudioTime,
  type PlaybackAnchor,
  getEffectiveLookaheadSeconds,
  INITIAL_AUTO_LOOKAHEAD,
  nextAutoLookahead,
  type AutoLookaheadState,
  getUnrolledTime,
  locateInLoop,
  MIN_LOOP_SECONDS,
  type LoopPosition,
  type LoopSpan,
} from './playbackTimeline';
import { getMeasureTicks, readSongRange, songRangeSeconds } from '../../domain/songRange';
import { getCompiledTempoMap } from '../../domain/timing/timingCache';
import { getPpqn } from '../../domain/timing/timingUtils';

export interface ScheduleHealth {
  /** 수동 설정 lookahead (초) */
  baseLookaheadSeconds: number;
  /** 자동 보정이 더한 값 (초) */
  autoExtraSeconds: number;
  /** 실제 적용 중인 lookahead (초) */
  effectiveLookaheadSeconds: number;
  autoEnabled: boolean;
  autoIncreaseCount: number;
  /** 예약 잔량 부족(lookahead_low) 횟수 */
  lowCount: number;
  /** 예약 고갈(lookahead_depleted) 횟수 */
  depletedCount: number;
  /** 가장 작았던 예약 잔량 (초), 측정 전 null */
  minRemainingSeconds: number | null;
}

const DEFAULT_SCHEDULE_LOOKAHEAD_SECONDS = 0.75;
const SCHEDULE_INTERVAL_MS = 50;
const STARTUP_LEAD_SECONDS = 0.075;
const SCHEDULE_SPIKE_MS = 8;
const SCHEDULE_LAG_FACTOR = 2.2;
const LOOKAHEAD_DEPLETION_SECONDS = 0.05;
const LARGE_BATCH_COUNT = 1000;
const LOG_THROTTLE_MS = 1000;
const LATE_SCHEDULE_LOG_THRESHOLD_MS = 10;

function voiceKey(event: NoteEvent): string {
  return JSON.stringify([event.track.id, event.track.instrument, event.note.note,
    event.note.velocity ?? 100, event.startTime, event.duration, event.bend]);
}

/** 메트로놈 박 위치를 결정하는 값들. 달라지면 예약한 틱을 다시 만듭니다 */
function getClickTimingKey(project: Project): string {
  const tempo = project.timing?.tempoMap.map(event => `${event.tick}:${event.mpqn}`).join(',') ?? '';
  return `${getBpm(project)}:${getTimeSignature(project).join('/')}:${project.timing?.ppqn ?? ''}:${tempo}`;
}

type FutureVoice = { key: string; trackId: string; audioTime: number; resumedStart?: number; cancel?: () => void };

/** 반복이 켜진 동안의 구간과, 템포·박자가 바뀔 때 마디 위치를 유지하기 위한 당시의 타이밍 */
type LoopConfig = {
  span: LoopSpan | null;
  timingKey: string;
  tempo: ReturnType<typeof getCompiledTempoMap>;
  measureTicks: number;
};

type TransportListener = (time: number, anchor: PlaybackAnchor) => void;

/** 메트로놈이 켜진 녹음의 예비 박. 곡은 이 시간이 지난 뒤에 진행합니다. */
export type CountIn = { beats: number; beatSeconds: number };

export class PlaybackController {
  private engine = playbackAudioEngine;
  private metronome = new Metronome();
  private soundBlocks = createSoundBlocks(getSound);
  private clips = new AudioClipPlayer(() => this.engine.clipOutput(), this.soundBlocks);
  private isMetronomeEnabled = false;
  
  /**
   * AudioEngine 인스턴스 접근 (내부 설정용)
   */
  getEngine(): AudioEngine {
    return this.engine;
  }

  private getCurrentTimelineTime(): number {
    if (!this.playbackAnchor) {
      return getPlaybackTime();
    }
    return locateInLoop(this.loop, getTimelineTimeAtAudioTime(
      this.playbackAnchor,
      this.engine.getCurrentTime()
    )).time;
  }

  /** 반복 재생을 켜거나 끕니다. 재생 중이면 지금 위치에서 바로 반영합니다. */
  setLoopEnabled(enabled: boolean): void {
    if (this.loopEnabled === enabled) return;
    this.loopEnabled = enabled;
    this.queueEventRefresh();
  }

  /** 지금 재생이 되돌아가는 구간. 반복하지 않으면 null */
  getActiveLoop(): LoopSpan | null {
    return this.loop;
  }

  /** 재생 중에 오디오 기준점이나 반복 구간이 바뀌면 알립니다. 화면 클럭을 다시 맞추는 데 씁니다. */
  subscribeTransport(listener: TransportListener): () => void {
    this.transportListeners.add(listener);
    return () => this.transportListeners.delete(listener);
  }

  /** 재생 중에 `audioTime`에 들리는 곡 위치. 시작 전(예비 박)이면 시작 위치보다 앞의 값입니다. */
  locateAudioTime(audioTime: number): LoopPosition | null {
    if (!this.playbackAnchor) return null;
    return locateInLoop(this.loop, this.playbackAnchor.timelineTime + (audioTime - this.playbackAnchor.audioTime));
  }

  /** 기준점이 사라지기 직전(일시정지·정지·시킹)에 알립니다. 녹음이 여기서 위치를 마지막으로 읽습니다. */
  subscribeHalt(listener: () => void): () => void {
    this.haltListeners.add(listener);
    return () => this.haltListeners.delete(listener);
  }

  private notifyHalt(): void {
    if (!this.playbackAnchor) return;
    for (const listener of this.haltListeners) listener();
  }

  /** 아직 프로젝트에 넣지 않은 녹음을 재생에 함께 들려줍니다(반복 녹음의 앞 회차). */
  setRecordingOverlay(part: MidiPart | null): void {
    if (this.recordingOverlay === part) return;
    this.recordingOverlay = part;
    this.projectRevision += 1;
    this.queueEventRefresh();
  }

  private buildEvents(project: Project): NoteEvent[] {
    const overlay = this.recordingOverlay;
    return buildPlaybackEvents(overlay ? { ...project, midiParts: [...project.midiParts, overlay] } : project);
  }

  /** 건반 연주 전에 믹서·이펙터 상태를 엔진에 맞춥니다. 재생 중이면 이미 맞춰져 있습니다. */
  async prepareLive(): Promise<void> {
    await this.engine.ensureReady();
    if (this.isPlaying) return;
    const project = getProject();
    this.syncProjectTracks(project);
    this.applyProjectSettings(project);
  }

  private createAnchor(playbackTime: number, leadSeconds = STARTUP_LEAD_SECONDS): PlaybackAnchor {
    const anchor = createPlaybackAnchor(
      playbackTime,
      this.engine.getCurrentTime(),
      leadSeconds
    );
    this.playbackAnchor = anchor;
    this.loop = null;
    return anchor;
  }
  
  /** 재생 중인 오디오 기준점. 멈춰 있으면 null */
  getPlaybackAnchor(): PlaybackAnchor | null {
    return this.playbackAnchor;
  }

  /**
   * 메트로놈 활성화 여부를 설정합니다
   */
  setMetronomeEnabled(enabled: boolean): void {
    this.isMetronomeEnabled = enabled;
    if (!enabled) {
      this.metronome.clearScheduledTicks();
    }
  }
  
  setScheduleLookaheadSeconds(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    this.scheduleLookaheadSeconds = Math.max(0, Math.min(5, seconds));
  }

  /** 예약 고갈 시 lookahead 자동 보정 사용 여부 (기본 사용) */
  setAutoLookaheadEnabled(enabled: boolean): void {
    this.autoLookaheadEnabled = enabled;
    if (!enabled) {
      this.autoLookahead = INITIAL_AUTO_LOOKAHEAD;
    }
  }

  /** 자동 보정값과 측정 통계를 초기화합니다 */
  resetScheduleHealth(): void {
    this.autoLookahead = INITIAL_AUTO_LOOKAHEAD;
    this.lowCount = 0;
    this.depletedCount = 0;
    this.minRemainingSeconds = null;
  }

  /** 예약 상태 측정값 (개발자 패널 표시용) */
  getScheduleHealth(): ScheduleHealth {
    return {
      baseLookaheadSeconds: this.scheduleLookaheadSeconds,
      autoExtraSeconds: this.autoLookahead.extraSeconds,
      effectiveLookaheadSeconds: getEffectiveLookaheadSeconds(this.scheduleLookaheadSeconds, this.autoLookahead),
      autoEnabled: this.autoLookaheadEnabled,
      autoIncreaseCount: this.autoLookahead.increaseCount,
      lowCount: this.lowCount,
      depletedCount: this.depletedCount,
      minRemainingSeconds: this.minRemainingSeconds,
    };
  }
  private isPlaying = false;
  private startToken = 0;
  private scheduleTimer: number | null = null;
  /** 다음에 예약할 위치 (포함). 반복하지 않으면 회차는 항상 0 */
  private cursor: LoopPosition = { pass: 0, time: 0 };
  private loopEnabled = false;
  private loop: LoopSpan | null = null;
  private loopConfig: LoopConfig | null = null;
  private transportListeners = new Set<TransportListener>();
  private haltListeners = new Set<() => void>();
  private recordingOverlay: MidiPart | null = null;
  private scheduleLookaheadSeconds = DEFAULT_SCHEDULE_LOOKAHEAD_SECONDS;
  private autoLookaheadEnabled = true;
  private autoLookahead: AutoLookaheadState = INITIAL_AUTO_LOOKAHEAD;
  private lowCount = 0;
  private depletedCount = 0;
  private minRemainingSeconds: number | null = null;
  /** 리셋 직후 첫 예약은 잔량 0이 정상이므로 고갈로 세지 않는다 */
  private skipNextDepletionCheck = false;
  private events: NoteEvent[] = [];
  private futureVoices: FutureVoice[] = [];
  /**
   * 프로젝트 변경 이벤트(프로젝트·트랙·파트·노트)마다 증가하는 리비전.
   * 프로젝트 객체는 제자리에서 수정되므로, 미리 만든 재생 이벤트를 재사용해도 되는지 이 값으로 판단한다.
   */
  private projectRevision = 0;
  private projectSnapshot: Project | null = null;
  private resourceProject: Project | null = null;
  private eventsDirty = false;
  private projectReplaced = false;
  private clickTimingDirty = false;
  private clickTimingKey = '';
  private playbackAnchor: PlaybackAnchor | null = null;
  private lastScheduleTickPerf = 0;
  private lastSpikeLogAt = 0;
  private lastLagLogAt = 0;
  private lastUnderrunLogAt = 0;
  private lastLargeBatchLogAt = 0;
  private lastWindowLogAt = 0;
  private lastLateScheduleLogAt = 0;

  constructor() {
    const bumpProjectRevision = () => {
      this.projectRevision += 1;
    };
    const markEdited = () => {
      bumpProjectRevision();
      this.queueEventRefresh();
    };
    subscribeToMidiPartChanges(markEdited);
    subscribeToMidiNoteChanges(markEdited);
    subscribeToAudioClipChanges(markEdited);

    // 프로젝트 변경을 구독하여 BPM/time signature 변경 시 타이밍 업데이트
    subscribeToProjectChanges((event) => {
      // Todo와 곡 설정은 예약한 소리에 영향이 없다.
      if (event.type === 'todos' || event.type === 'settings') return;
      bumpProjectRevision();
      const project = getProject();
      this.syncProjectTracks(project);
      if (this.isPlaying && this.projectSnapshot !== project) {
        this.projectSnapshot = project;
        this.projectReplaced = true;
        this.engine.stopAll();
        this.clips.reset();
        this.soundBlocks.clear();
        this.metronome.clearScheduledTicks();
        this.queueEventRefresh();
      }
      if (event.type === 'midiPart' || event.type === 'track' || event.type === 'replace') this.queueEventRefresh();
      if (event.type === 'locator' && this.loopEnabled) this.queueEventRefresh();
      if (event.type === 'bpm' || event.type === 'timeSignature') {
        const key = getClickTimingKey(project);
        if (key !== this.clickTimingKey) this.clickTimingDirty = true;
        this.clickTimingKey = key;
        this.applyTiming(project);
        this.queueEventRefresh();
      }
      
      // 마스터 볼륨/패닝/이펙트 변경 시 즉시 업데이트
      if (event.type === 'master') {
        if (event.changes.volume !== undefined) {
          this.engine.updateMasterVolume(event.changes.volume);
        }
        if (event.changes.pan !== undefined) {
          this.engine.updateMasterPan(event.changes.pan);
        }
        if (event.changes.effects !== undefined) {
          this.engine.updateMasterEffects(event.changes.effects);
        }
      }
    });

    // 트랙 변경을 구독하여 mute/solo 변경 시 즉시 재스케줄링
    subscribeToTrackChanges((event) => {
      bumpProjectRevision();
      if (event.type === 'remove') {
        this.engine.disposeTrack(event.trackId);
        this.futureVoices = this.futureVoices.filter(voice => voice.trackId !== event.trackId);
        this.queueEventRefresh();
      }
      if (event.changes.instrument !== undefined) this.queueEventRefresh();
      // mute, solo, mutedBySolo 변경 시에만 재스케줄링
      if (event.changes.mute !== undefined || 
          event.changes.solo !== undefined || 
          event.changes.mutedBySolo !== undefined) {
        if (this.isPlaying) this.queueEventRefresh();
        else this.updateTrackGates(getProject());
      }
      
      // 볼륨/패닝 변경 시 즉시 업데이트
      if (event.trackId) {
        const project = getProject();
        const track = project.tracks.find(t => t.id === event.trackId);
        if (track) {
          if (event.changes.volume !== undefined) {
            this.engine.updateTrackVolume(event.trackId, track.volume ?? 1);
          }
          if (event.changes.pan !== undefined) {
            this.engine.updateTrackPan(event.trackId, track.pan ?? 0);
          }
        }
      }
      
      // 이펙터 변경 시 AudioEngine에 즉시 반영
      if (event.changes.effects !== undefined && event.trackId) {
        // 최신 프로젝트 상태 가져오기
        const project = getProject();
        const track = project.tracks.find(t => t.id === event.trackId);
        if (track) {
          this.engine.updateTrackEffects(event.trackId, track.effects || []);
        }
      }
    });

    // 초기 타이밍 설정
    const project = getProject();
    this.clickTimingKey = getClickTimingKey(project);
    this.applyTiming(project);
  }

  /** 딜레이(첫 템포 기준)와 메트로놈(템포맵 전체)에 타이밍을 적용합니다 */
  private applyTiming(project: Project): void {
    const bpm = getBpm(project);
    const timeSignature = getTimeSignature(project);
    this.engine.setTiming(bpm, timeSignature);
    this.metronome.setTiming(bpm, timeSignature, project.timing);
  }

  /**
   * 프로젝트 스냅샷을 업데이트합니다.
   * 
   * @param project - 프로젝트 스냅샷
   */
  updateProjectSnapshot(project: Project): void {
    this.syncProjectTracks(project);
    if (this.isPlaying) {
      this.engine.stopAll();
      this.clips.reset();
      this.metronome.clearScheduledTicks();
    }
    this.projectSnapshot = project;
    this.applyProjectSettings(project);
    if (this.isPlaying && this.playbackAnchor) {
      this.projectReplaced = true;
      this.eventsDirty = true;
      const playbackTime = this.getCurrentTimelineTime();
      if (Number.isFinite(playbackTime)) this.replaceSchedule(playbackTime);
    }
  }

  /** 곡이 통째로 바뀐 뒤 지금 위치에서 다시 예약합니다. 반복 중이었다면 기준점을 곡 위치로 되돌립니다. */
  private replaceSchedule(playbackTime: number): void {
    const wasLooping = this.loop !== null;
    if (wasLooping) this.moveAnchor(playbackTime);
    this.loop = null;
    this.resetSchedule(playbackTime);
    if (wasLooping || this.loop) this.notifyTransport(playbackTime);
  }

  /** 시작 전 여유 시간이 남아 있으면 그 시작 시각을 유지합니다. */
  private moveAnchor(timelineTime: number): void {
    if (!this.playbackAnchor) return;
    this.playbackAnchor = {
      timelineTime,
      audioTime: Math.max(this.playbackAnchor.audioTime, this.engine.getCurrentTime()),
    };
  }

  private notifyTransport(time: number): void {
    if (!this.playbackAnchor) return;
    for (const listener of this.transportListeners) listener(time, this.playbackAnchor);
  }

  private applyProjectSettings(project: Project): void {
    this.updateTrackGates(project);
    this.applyTiming(project);

    // 마스터 볼륨/패닝/이펙트 업데이트
    this.engine.updateMasterVolume(project.masterVolume ?? 1);
    this.engine.updateMasterPan(project.masterPan ?? 0);
    this.engine.updateMasterEffects(project.masterEffects || []);
    
    // 트랙의 볼륨/패닝/이펙터 업데이트 (트랙 노드를 미리 생성하여 볼륨 미터가 작동하도록)
    for (const track of project.tracks) {
      const trackVolume = track.volume ?? 1;
      const trackPan = track.pan ?? 0;
      // 트랙 노드 생성 (없으면 생성, 있으면 업데이트)
      this.engine.updateTrackVolume(track.id, trackVolume);
      this.engine.updateTrackPan(track.id, trackPan);
      this.engine.updateTrackEffects(track.id, track.effects || []);
    }
    
  }

  private syncProjectTracks(project: Project): void {
    if (this.resourceProject === project) return;
    this.resourceProject = project;
    this.engine.retainTracks(project.tracks.map(track => track.id));
  }

  /**
   * mute/solo 변경 시 즉시 재스케줄링
   */
  private updateTrackGates(project: Project): void {
    const hasSolo = project.tracks.some(track => track.solo);
    for (const track of project.tracks) this.engine.setTrackGate(track.id, isTrackAudible(track, hasSolo));
  }

  /** 재생 중이거나 아직 울리는(예약된) 음이 있으면 true. */
  hasAudibleSource(): boolean {
    return this.isPlaying || this.engine.hasActiveVoices();
  }

  /**
   * 트랙의 오디오 레벨을 가져옵니다
   * 
   * @param trackId - 트랙 ID
   * @returns 오디오 레벨 { left: dB, right: dB } 또는 null
   */
  getTrackLevel(trackId: string): { left: number; right: number } | null {
    return this.engine.getTrackLevel(trackId);
  }

  /**
   * 마스터 오디오 레벨을 가져옵니다
   * 
   * @returns 오디오 레벨 { left: dB, right: dB } 또는 null
   */
  getMasterLevel(): { left: number; right: number } | null {
    return this.engine.getMasterLevel();
  }

  /**
   * 재생을 시작합니다
   * 
   * @param playbackTime - 시작할 재생 시간 (초)
   * @param project - 프로젝트 스냅샷
   */
  async start(playbackTime: number, project: Project, countIn?: CountIn | null): Promise<PlaybackAnchor | null> {
    this.syncProjectTracks(project);
    this.projectSnapshot = project;
    this.playbackAnchor = null;
    this.eventsDirty = false;
    this.isPlaying = true;
    const token = ++this.startToken;

    await this.engine.ensureRunning();
    if (!this.isPlaying || token !== this.startToken) {
      return null;
    }

    // 재생 이벤트를 한 번만 만들어 프리페치와 스케줄링에 함께 쓴다.
    // 프리페치를 기다리는 동안 프로젝트가 바뀌면(리비전 변경) 스케줄링 직전에 다시 만든다.
    const prefetchProject = this.projectSnapshot ?? project;
    const prebuiltEvents = this.buildEvents(prefetchProject);
    const prebuiltRevision = this.projectRevision;
    await Promise.all([
      this.engine.prefetchSamplesForEvents(prebuiltEvents),
      this.clips.prime(prefetchProject, playbackTime),
    ]);
    if (!this.isPlaying || token !== this.startToken) {
      return null;
    }
    // 화면 클럭이 들리는 위치를 따르려면 출력 시각을 읽을 수 있어야 한다. 컨텍스트를 방금 만든 때만 기다린다.
    await this.engine.waitForOutputClock();
    if (!this.isPlaying || token !== this.startToken) {
      return null;
    }
    // A project replacement during decoding also changes tempo and mixer settings.
    const currentProject = this.projectSnapshot ?? project;
    this.updateTrackGates(currentProject);

    // 메트로놈 초기화
    const context = this.engine.getContext();
    const masterGain = this.engine.getMasterGain();
    if (context && masterGain) {
      this.metronome.setContext(context, masterGain);
    }
    this.applyTiming(currentProject);

    // 마스터 볼륨/패닝/이펙트 초기화
    this.engine.updateMasterVolume(currentProject.masterVolume ?? 1);
    this.engine.updateMasterPan(currentProject.masterPan ?? 0);
    this.engine.updateMasterEffects(currentProject.masterEffects || []);
    
    // 트랙의 볼륨/패닝/이펙터 초기화 (트랙 노드를 미리 생성하여 볼륨 미터가 작동하도록)
    for (const track of currentProject.tracks) {
      const trackVolume = track.volume ?? 1;
      const trackPan = track.pan ?? 0;
      // 트랙 노드 생성 (없으면 생성, 있으면 업데이트)
      this.engine.updateTrackVolume(track.id, trackVolume);
      this.engine.updateTrackPan(track.id, trackPan);
      this.engine.updateTrackEffects(track.id, track.effects || []);
    }

    const currentPlaybackTime = Number.isFinite(playbackTime) ? playbackTime : getPlaybackTime();
    const countInSeconds = countIn ? countIn.beats * countIn.beatSeconds : 0;
    const anchor = this.createAnchor(currentPlaybackTime, STARTUP_LEAD_SECONDS + countInSeconds);
    if (countIn) {
      for (let beat = 0; beat < countIn.beats; beat++) {
        this.metronome.playTick(anchor.audioTime - (countIn.beats - beat) * countIn.beatSeconds, 0, beat === 0);
      }
    }
    const canReuseEvents = currentProject === prefetchProject && this.projectRevision === prebuiltRevision;
    this.resetSchedule(currentPlaybackTime, canReuseEvents ? prebuiltEvents : undefined);
    return anchor;
  }

  /**
   * 재생을 일시 정지합니다
   */
  pause(): void {
    this.notifyHalt();
    this.futureVoices = [];
    this.isPlaying = false;
    this.startToken += 1;
    this.clearScheduleTimer();
    this.engine.stopAll();
    this.clips.reset();
    this.metronome.clearScheduledTicks();
    this.playbackAnchor = null;
    this.loop = null;
  }

  /**
   * 재생을 중지합니다
   */
  stop(): void {
    this.notifyHalt();
    this.futureVoices = [];
    this.isPlaying = false;
    this.startToken += 1;
    this.clearScheduleTimer();
    this.engine.stopAll();
    this.clips.reset();
    this.metronome.clearScheduledTicks();
    this.playbackAnchor = null;
    this.loop = null;
  }

  /**
   * 재생 위치를 이동합니다 (시킹)
   * 
   * @param playbackTime - 이동할 재생 시간 (초)
   * @param project - 프로젝트 스냅샷
   */
  async seek(playbackTime: number, project: Project): Promise<PlaybackAnchor | null> {
    if (!this.isPlaying) {
      return null;
    }

    this.notifyHalt();
    this.projectSnapshot = project;
    const token = ++this.startToken;
    this.playbackAnchor = null;
    this.eventsDirty = false;
    // Invalidate the old schedule synchronously, before the first await: stop old voices and
    // discard pending sample-load retries so nothing from the old position can start during the wait.
    this.engine.stopAll();
    this.clips.reset();
    this.metronome.clearScheduledTicks();
    await this.engine.ensureRunning();
    if (project.audioClips?.length) await this.clips.prime(project, playbackTime);
    if (!this.isPlaying || token !== this.startToken) {
      return null;
    }

    const anchor = this.createAnchor(playbackTime);
    this.resetSchedule(playbackTime);
    return anchor;
  }

  /**
   * 재생 스케줄을 리셋합니다
   * 
   * @param playbackTime - 현재 재생 시간 (초)
   * @param prebuiltEvents - 같은 프로젝트 리비전에서 이미 만든 재생 이벤트 (없으면 새로 만든다)
   */
  private resetSchedule(playbackTime: number, prebuiltEvents?: NoteEvent[]): void {
    if (!this.projectSnapshot || !this.playbackAnchor) {
      return;
    }
    // Full schedule replacement: retries pending from the previous schedule must not fire.
    // Voices that already play are left alone (stopAll is the caller's choice).
    this.engine.invalidatePendingSampleRetries();
    this.updateTrackGates(this.projectSnapshot);
    this.futureVoices = [];
    this.eventsDirty = false;
    this.projectReplaced = false;
    this.clickTimingDirty = false;
    // prebuiltEvents는 start()에서 리비전이 바뀌지 않았음을 확인한 경우에만 전달된다.
    this.events = prebuiltEvents ?? this.buildEvents(this.projectSnapshot);
    this.loopConfig = this.readLoopConfig(this.projectSnapshot);
    // 구간 끝이나 그 뒤에서 시작하면 반복하지 않고 그대로 재생한다.
    const span = this.loopConfig?.span;
    this.loop = span && playbackTime < span.end ? span : null;
    this.cursor = { pass: 0, time: playbackTime };
    this.skipNextDepletionCheck = true;

    // Only full transport resets recover notes whose onset precedes the cursor.
    // Keep the sorted onset cursor intact for subsequent lookahead windows.
    const startIndex = this.findStartIndex(this.events, playbackTime);
    for (let i = 0; i < startIndex; i++) {
      const event = this.clipToLoop(this.events[i]);
      if (event.startTime + event.duration > playbackTime) {
        this.dispatchNote(event, playbackTime, this.playbackAnchor);
      }
    }
    this.scheduleLookahead();
    this.startScheduleTimer();
  }

  /**
   * 스케줄 타이머를 시작합니다
   * 주기적으로 앞으로의 이벤트를 스케줄링합니다
   */
  private startScheduleTimer(): void {
    this.clearScheduleTimer();
    const token = this.startToken;
    this.scheduleTimer = window.setInterval(() => {
      if (!this.isPlaying || token !== this.startToken) {
        return;
      }
      this.scheduleLookahead();
    }, SCHEDULE_INTERVAL_MS);
  }

  /**
   * 스케줄 타이머를 중지합니다
   */
  private clearScheduleTimer(): void {
    if (this.scheduleTimer !== null) {
      window.clearInterval(this.scheduleTimer);
      this.scheduleTimer = null;
    }
  }

  private queueEventRefresh(): void {
    if (!this.isPlaying || !this.playbackAnchor || this.eventsDirty) return;
    this.eventsDirty = true;
    const token = this.startToken;
    queueMicrotask(() => {
      if (this.isPlaying && token === this.startToken) this.refreshEditedEvents();
    });
  }

  private refreshEditedEvents(): void {
    if (!this.eventsDirty || !this.projectSnapshot || !this.playbackAnchor) return;
    if (this.projectReplaced) {
      // The old voices were invalidated synchronously on replacement.
      const playbackTime = this.getCurrentTimelineTime();
      if (!Number.isFinite(playbackTime)) return; // Retry on the next scheduler tick.
      this.applyProjectSettings(this.projectSnapshot);
      this.replaceSchedule(playbackTime);
      return;
    }
    this.eventsDirty = false;
    this.updateTrackGates(this.projectSnapshot);
    this.events = this.buildEvents(this.projectSnapshot);
    const moved = this.applyLoopChange(this.projectSnapshot);
    this.reconcileFutureVoices();
    this.updateClips();
    if ((this.clickTimingDirty || moved) && this.isMetronomeEnabled) {
      this.metronome.clearScheduledTicks();
      for (const segment of this.segments(this.currentPosition(), this.cursor)) {
        this.scheduleClicks(segment.from, segment.to, segment.anchor);
      }
    }
    this.clickTimingDirty = false;
  }

  private readLoopConfig(project: Project): LoopConfig | null {
    if (!this.loopEnabled) return null;
    const range = readSongRange(project);
    const seconds = range && songRangeSeconds(project, range);
    const tempoMap = project.timing?.tempoMap ?? [];
    const measureTicks = getMeasureTicks(project);
    return {
      span: seconds && seconds.end - seconds.start >= MIN_LOOP_SECONDS ? seconds : null,
      timingKey: `${getClickTimingKey(project)}:${measureTicks}`,
      tempo: getCompiledTempoMap(tempoMap, getPpqn(project)),
      measureTicks,
    };
  }

  /**
   * 반복을 켜고 끄거나 구간·템포·박자를 바꾼 것을 재생 중인 기준점에 반영합니다.
   * 들리는 위치와 예약해 둔 길이는 유지하고, 반복 중 템포나 박자가 바뀌면 같은 마디 위치로 옮깁니다.
   *
   * @returns 기준점이나 구간이 바뀌었으면 true
   */
  private applyLoopChange(project: Project): boolean {
    const previous = this.loopConfig;
    const next = this.readLoopConfig(project);
    this.loopConfig = next;
    const unchanged = previous === next || (!!previous && !!next && previous.timingKey === next.timingKey
      && previous.span?.start === next.span?.start && previous.span?.end === next.span?.end);
    if (unchanged || !this.playbackAnchor) return false;

    const unrolledNow = getTimelineTimeAtAudioTime(this.playbackAnchor, this.engine.getCurrentTime());
    const now = locateInLoop(this.loop, unrolledNow).time;
    const ahead = Math.max(0, getUnrolledTime(this.loop, this.cursor) - unrolledNow);
    let time = now;
    if (previous && next && previous.timingKey !== next.timingKey) {
      const measure = previous.tempo.secondsToTick(now) / previous.measureTicks;
      time = next.tempo.tickToSeconds(measure * next.measureTicks);
    }
    this.moveAnchor(time);
    const span = next?.span;
    this.loop = span && time < span.end ? span : null;
    this.cursor = locateInLoop(this.loop, time + ahead);
    // 이미 울리는 음도 새 구간 끝에서 멈춘다. 아직 시작하지 않은 음은 아래의 대조에서 다시 예약한다.
    if (this.loop) this.engine.releaseAt(getAudioTimeForTimelineTime(this.playbackAnchor, this.loop.end));
    this.notifyTransport(time);
    return true;
  }

  /** 지금 들리는 (회차, 곡 위치) */
  private currentPosition(): LoopPosition {
    return locateInLoop(this.loop, getTimelineTimeAtAudioTime(this.playbackAnchor!, this.engine.getCurrentTime()));
  }

  /** 두 위치 사이를 회차별 구간으로 나눕니다. 각 구간의 `anchor`는 그 회차의 곡 시간을 오디오 시간으로 바꿉니다. */
  private segments(from: LoopPosition, to: LoopPosition) {
    const anchor = this.playbackAnchor!;
    const loop = this.loop;
    const result: Array<{ pass: number; from: number; to: number; anchor: PlaybackAnchor }> = [];
    for (let pass = from.pass; pass <= to.pass; pass++) {
      const start = pass === from.pass ? from.time : loop!.start;
      const end = pass === to.pass ? to.time : loop!.end;
      if (end <= start) continue;
      result.push({ pass, from: start, to: end, anchor: pass === 0 ? anchor : {
        timelineTime: anchor.timelineTime,
        audioTime: anchor.audioTime + pass * (loop!.end - loop!.start),
      } });
    }
    return result;
  }

  /** 반복 끝을 넘는 음은 끝에서 멈춥니다. */
  private clipToLoop(event: NoteEvent): NoteEvent {
    const end = this.loop?.end;
    if (end === undefined || event.startTime + event.duration <= end) return event;
    return { ...event, duration: end - event.startTime };
  }

  private scheduleClicks(from: number, to: number, anchor: PlaybackAnchor): void {
    this.metronome.scheduleTicks(from, to, anchor.audioTime - anchor.timelineTime);
  }

  private reconcileFutureVoices(): void {
    const audioNow = this.engine.getCurrentTime();
    const current = this.currentPosition();
    const remaining = new Map<string, FutureVoice[]>();
    for (const voice of this.futureVoices) {
      if (voice.audioTime <= audioNow) continue;
      const matches = remaining.get(voice.key);
      if (matches) matches.push(voice);
      else remaining.set(voice.key, [voice]);
    }
    this.futureVoices = [];
    // Resumed notes are future voices during startup lead, despite their old
    // timeline onset. Check only those onset groups, never the entire prefix.
    const resumedStarts = new Set<number>();
    for (const voices of remaining.values()) {
      const start = voices[0].resumedStart;
      if (start !== undefined) resumedStarts.add(start);
    }
    for (const start of resumedStarts) {
      for (let i = this.findStartIndex(this.events, start);
        i < this.events.length && this.events[i].startTime === start; i++) {
        const match = remaining.get(voiceKey(this.clipToLoop(this.events[i])))?.pop();
        if (match) this.futureVoices.push(match);
      }
    }
    const additions: Array<{ event: NoteEvent; playbackTime: number; anchor: PlaybackAnchor }> = [];
    for (const { pass, from, to, anchor } of this.segments(current, this.cursor)) {
      for (let i = this.findStartIndex(this.events, from);
        i < this.events.length && this.events[i].startTime < to; i++) {
        const event = this.clipToLoop(this.events[i]);
        const audioTime = getAudioTimeForTimelineTime(anchor, event.startTime);
        if (audioTime <= audioNow) continue;
        const matches = remaining.get(voiceKey(event));
        const index = matches?.findIndex(voice => Math.abs(voice.audioTime - audioTime) < 1e-6) ?? -1;
        if (index >= 0) this.futureVoices.push(...matches!.splice(index, 1));
        else {
          const playbackTime = current.time - (pass - current.pass) * (this.loop ? this.loop.end - this.loop.start : 0);
          additions.push({ event, playbackTime, anchor });
        }
      }
    }
    for (const voices of remaining.values()) {
      for (const voice of voices) voice.cancel?.();
    }
    for (const { event, playbackTime, anchor } of additions) this.dispatchNote(event, playbackTime, anchor);
  }

  /**
   * 앞으로의 이벤트를 미리 스케줄링합니다 (Lookahead)
   * SCHEDULE_LOOKAHEAD_SECONDS만큼 앞서서 스케줄링하여 지연을 방지합니다
   */
  private scheduleLookahead(): void {
    this.refreshEditedEvents();
    const audioNow = this.engine.getCurrentTime();
    this.futureVoices = this.futureVoices.filter(voice => voice.audioTime > audioNow);
    const nowPerf = getPerfNow();
    if (this.lastScheduleTickPerf > 0) {
      const tickDelta = nowPerf - this.lastScheduleTickPerf;
      if (tickDelta > SCHEDULE_INTERVAL_MS * SCHEDULE_LAG_FACTOR && nowPerf - this.lastLagLogAt > LOG_THROTTLE_MS) {
        this.lastLagLogAt = nowPerf;
        logScheduleDebug('schedule_tick_lag', {
          tickDeltaMs: Math.round(tickDelta),
          expectedIntervalMs: SCHEDULE_INTERVAL_MS,
        });
      }
    }
    this.lastScheduleTickPerf = nowPerf;
    if (!this.playbackAnchor) return;
    // 반복 회차를 넘어 이어 센 시간으로 예약 잔량과 윈도우를 계산한다.
    const playbackTime = getTimelineTimeAtAudioTime(this.playbackAnchor, this.engine.getCurrentTime());
    if (!Number.isFinite(playbackTime)) return;
    const scheduledUntil = getUnrolledTime(this.loop, this.cursor);
    const remaining = scheduledUntil - playbackTime;
    const checkDepletion = !this.skipNextDepletionCheck;
    this.skipNextDepletionCheck = false;
    if (checkDepletion) {
      this.recordRemaining(remaining, nowPerf);
    }
    if (checkDepletion && remaining <= 0 && nowPerf - this.lastUnderrunLogAt > LOG_THROTTLE_MS) {
      this.lastUnderrunLogAt = nowPerf;
      logScheduleDebug('lookahead_depleted', {
        remainingSeconds: Number(remaining.toFixed(3)),
        playbackTime: Number(playbackTime.toFixed(3)),
        scheduledUntil: Number(scheduledUntil.toFixed(3)),
        lookaheadSeconds: this.scheduleLookaheadSeconds,
      });
    } else if (checkDepletion && remaining > 0 && remaining < LOOKAHEAD_DEPLETION_SECONDS && nowPerf - this.lastUnderrunLogAt > LOG_THROTTLE_MS) {
      this.lastUnderrunLogAt = nowPerf;
      logScheduleDebug('lookahead_low', {
        remainingSeconds: Number(remaining.toFixed(3)),
        lookaheadSeconds: this.scheduleLookaheadSeconds,
      });
    }
    this.updateClips();
    const effectiveLookahead = getEffectiveLookaheadSeconds(this.scheduleLookaheadSeconds, this.autoLookahead);
    const windowEnd = playbackTime + effectiveLookahead;
    if (windowEnd <= scheduledUntil) {
      return;
    }
    const current = locateInLoop(this.loop, playbackTime);
    // 멈춰 있던 동안 지나가 버린 회차는 건너뛴다.
    if (this.loop && this.cursor.pass < current.pass) this.cursor = { pass: current.pass, time: this.loop.start };
    const target = locateInLoop(this.loop, windowEnd);
    const scheduleStartPerf = getPerfNow();
    const scheduledCount = this.scheduleWindow(playbackTime, this.cursor, target);
    const scheduleElapsed = getPerfNow() - scheduleStartPerf;
    if (scheduleElapsed > SCHEDULE_SPIKE_MS && nowPerf - this.lastSpikeLogAt > LOG_THROTTLE_MS) {
      this.lastSpikeLogAt = nowPerf;
      logScheduleDebug('schedule_spike', {
        elapsedMs: Math.round(scheduleElapsed),
        scheduledCount,
        windowStart: Number(scheduledUntil.toFixed(3)),
        windowEnd: Number(windowEnd.toFixed(3)),
      });
    }
    if (scheduledCount >= LARGE_BATCH_COUNT && nowPerf - this.lastLargeBatchLogAt > LOG_THROTTLE_MS) {
      this.lastLargeBatchLogAt = nowPerf;
      logScheduleDebug('schedule_large_batch', {
        scheduledCount,
        lookaheadSeconds: this.scheduleLookaheadSeconds,
      });
    }
    this.cursor = target;
  }

  private updateClips(): void {
    if (!this.projectSnapshot || !this.playbackAnchor) return;
    this.clips.update({
      project: this.projectSnapshot, anchor: this.playbackAnchor, loop: this.loop,
      lookaheadSeconds: getEffectiveLookaheadSeconds(this.scheduleLookaheadSeconds, this.autoLookahead),
    });
  }

  /**
   * 예약 잔량을 기록하고, 고갈 위험이면 lookahead 자동 보정을 적용합니다
   */
  private recordRemaining(remaining: number, nowPerf: number): void {
    if (!Number.isFinite(remaining)) return;
    if (this.minRemainingSeconds === null || remaining < this.minRemainingSeconds) {
      this.minRemainingSeconds = remaining;
    }
    if (remaining <= 0) {
      this.depletedCount += 1;
    } else if (remaining < LOOKAHEAD_DEPLETION_SECONDS) {
      this.lowCount += 1;
    }
    const next = nextAutoLookahead(this.autoLookahead, this.scheduleLookaheadSeconds, remaining, nowPerf, this.autoLookaheadEnabled);
    if (next !== this.autoLookahead) {
      this.autoLookahead = next;
      logScheduleDebug('lookahead_auto_increase', {
        remainingSeconds: Number(remaining.toFixed(3)),
        baseLookaheadSeconds: this.scheduleLookaheadSeconds,
        effectiveLookaheadSeconds: getEffectiveLookaheadSeconds(this.scheduleLookaheadSeconds, next),
        increaseCount: next.increaseCount,
      });
    }
  }

  /**
   * 지정된 구간의 이벤트를 스케줄링합니다
   *
   * @param playbackTime - 현재 시간 (회차를 넘어 이어 센 초)
   * @param from - 예약할 첫 위치 (포함)
   * @param to - 예약을 멈출 위치 (미포함)
   * @returns 예약한 노트 수
   */
  private scheduleWindow(playbackTime: number, from: LoopPosition, to: LoopPosition): number {
    if (!this.projectSnapshot || !this.playbackAnchor) return 0;

    const windowStartPerf = getPerfNow();
    let scheduledCount = 0;
    for (const segment of this.segments(from, to)) {
      // 메트로놈 틱 스케줄링
      if (this.isMetronomeEnabled) this.scheduleClicks(segment.from, segment.to, segment.anchor);
      const passTime = playbackTime - (this.loop ? segment.pass * (this.loop.end - this.loop.start) : 0);
      for (let i = this.findStartIndex(this.events, segment.from);
        i < this.events.length && this.events[i].startTime < segment.to; i++) {
        this.dispatchNote(this.clipToLoop(this.events[i]), passTime, segment.anchor);
        scheduledCount += 1;
      }
    }

    const nowPerf = getPerfNow();
    const elapsedMs = nowPerf - windowStartPerf;
    if ((elapsedMs > 6 || scheduledCount > 2000) && nowPerf - this.lastWindowLogAt > 1000) {
      this.lastWindowLogAt = nowPerf;
      console.log('[perf] scheduleWindow', {
        elapsedMs: Math.round(elapsedMs),
        scheduledCount,
        windowStart: Number(from.time.toFixed(3)),
        windowEnd: Number(to.time.toFixed(3)),
      });
    }
    return scheduledCount;
  }


  private dispatchNote(event: NoteEvent, playbackTime: number, anchor: PlaybackAnchor): void {
    const { id: trackId, volume: trackVolume = 1, pan: trackPan = 0, instrument } = event.track;
    const audioStartTime = getAudioTimeForTimelineTime(anchor, event.startTime);
    const effectiveAudioStartTime = audioStartTime + Math.max(0, playbackTime - event.startTime);
    const latenessMs = (this.engine.getCurrentTime() - effectiveAudioStartTime) * 1000;
    if (latenessMs >= LATE_SCHEDULE_LOG_THRESHOLD_MS && getPerfNow() - this.lastLateScheduleLogAt > LOG_THROTTLE_MS) {
      this.lastLateScheduleLogAt = getPerfNow();
      logScheduleDebug('schedule_note_late', { latenessMs, eventStartTime: event.startTime, playbackTime });
    }
    const cancel = this.engine.scheduleNote({
      midi: event.note.note, velocity: event.note.velocity ?? 100,
      startTime: event.startTime, duration: event.duration, playbackTime, audioStartTime,
      trackId, trackVolume, trackPan, instrument, ...(event.bend && { bend: event.bend }),
    });
    if (latenessMs < 0) this.futureVoices.push({
      key: voiceKey(event), trackId, audioTime: effectiveAudioStartTime, cancel,
      resumedStart: event.startTime < playbackTime ? event.startTime : undefined,
    });
  }

  /**
   * 재생 시간에 해당하는 이벤트 인덱스를 찾습니다 (이진 탐색)
   *
   * @param events - 정렬된 이벤트 배열
   * @param playbackTime - 찾을 재생 시간 (초)
   * @returns 해당 시간 이후의 첫 번째 이벤트 인덱스
   */
  private findStartIndex(events: NoteEvent[], playbackTime: number): number {
    let low = 0;
    let high = events.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (events[mid].startTime < playbackTime) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return low;
  }

  /**
   * PlaybackController의 모든 리소스를 정리하고 해제합니다.
   * 
   * @returns Promise<void> - 비동기 리소스 해제 완료
   * 
   * @remarks
   * - 재생 중지
   * - 스케줄 타이머 정리
   * - AudioEngine dispose
   * - 페이지 전환 시 호출해야 합니다
   */
  async dispose(): Promise<void> {
    this.futureVoices = [];
    // 재생 중지
    this.isPlaying = false;
    this.startToken += 1;
    
    // 스케줄 타이머 정리
    this.clearScheduleTimer();
    
    // 모든 오디오 소스 중지
    this.engine.stopAll();
    this.clips.reset();
    this.soundBlocks.clear();
    
    // AudioEngine 리소스 해제
    this.metronome.clearScheduledTicks();
    await this.engine.dispose();
    
    // 상태 초기화
    this.cursor = { pass: 0, time: 0 };
    this.loop = null;
    this.loopConfig = null;
    this.events = [];
    this.projectSnapshot = null;
    this.resourceProject = null;
    this.playbackAnchor = null;
  }
}

export const playbackController = new PlaybackController();

function getPerfNow(): number {
  if (typeof performance !== 'undefined' && performance.now) {
    return performance.now();
  }
  return Date.now();
}
function logScheduleDebug(message: string, data: Record<string, unknown>): void {
  if (!getScheduleLogEnabled()) {
    return;
  }
  console.log('[schedule]', message, data);
  enqueueDebugLog({
    location: 'PlaybackController.scheduleLookahead',
    message,
    timestamp: Date.now(),
    data,
  });
}
