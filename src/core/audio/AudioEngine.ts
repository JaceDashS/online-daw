type PianoKeySample = {
  sampleUrl: string;
  root: number;
  type: 'piano';
};

type DrumSample = {
  sampleUrl: string;
  midiNote: number;
  type: 'drum';
};

function getSamplePlaybackRate(sample: PianoKeySample | DrumSample, midi: number): number {
  if (sample.type === 'piano') return 2 ** ((midi - sample.root) / 12);
  // These three GM toms use the next tom's recording two semitones below its root.
  return [41, 45, 48].includes(sample.midiNote) ? 2 ** (-2 / 12) : 1;
}

type SfzRegion = {
  lokey?: number;
  hikey?: number;
  pitchKeycenter?: number;
  sample?: string;
};

type ScheduledNote = {
  midi: number;
  velocity: number;
  startTime: number;
  duration: number;
  playbackTime: number;
  audioStartTime: number;
  trackId: string;
  trackVolume: number;
  trackPan: number;
  instrument: string;
  /** `audioStartTime` 기준 시각(초)의 피치 벤드 */
  bend?: ReadonlyArray<{ offset: number; cents: number }>;
};

/** 예약 시점에 벤드 전체를 소스의 detune에 올립니다. 음색의 detune은 유지합니다. */
function scheduleBend(sources: AudioScheduledSourceNode[], note: ScheduledNote): void {
  if (!note.bend) return;
  for (const source of sources) {
    const detune = (source as Partial<OscillatorNode>).detune;
    if (!detune) continue;
    const base = detune.value;
    for (const { offset, cents } of note.bend) {
      detune.setValueAtTime(base + cents, Math.max(0, note.audioStartTime + offset));
    }
  }
}

const PIANO_SFZ_PATH = 'samples/pianos/UprightPianoKW-small-bright-SFZ+FLAC-20190703/UprightPianoKW-small-bright-20190703.sfz';
const PIANO_KEY_MIN = 21;
const PIANO_KEY_MAX = 108;

// GM 드럼 샘플 매핑 (MIDI 노트 번호 -> 파일명)
export const DRUM_SAMPLE_MAP: Readonly<Record<number, string>> = {
  35: 'AcousticBassDrum.ogg',
  36: 'AcousticBassDrum.ogg', // Bass Drum 1
  37: 'SideStick.ogg',
  38: 'AcousticSnare.ogg',
  39: 'HandClap.ogg',
  40: 'ElectricSnare.ogg',
  41: 'LowTom.ogg', // Low Floor Tom
  42: 'ClosedHiHat.ogg',
  43: 'LowTom.ogg', // High Floor Tom
  44: 'PedalHiHat.ogg',
  45: 'MidTom.ogg', // Low Tom
  46: 'OpenHi-Hat.ogg',
  47: 'MidTom.ogg', // Low Mid Tom
  48: 'HighTom.ogg', // Hi Mid Tom
  49: 'CrashCymbal1.ogg',
  50: 'HighTom.ogg',
  51: 'RideCymbal1.ogg',
  52: 'ChinaCymbal.ogg',
  53: 'RideBell.ogg',
  54: 'Tambourine.ogg',
  55: 'SplashCymbal.ogg',
  56: 'Cowbell.ogg',
  57: 'CrashCymbal2.ogg',
  58: 'Vibraslap.ogg',
  59: 'RideCymbal2.ogg',
  60: 'HighBongo.ogg',
  61: 'LowBongo.ogg',
  62: 'MutedConga.ogg',
  63: 'HighConga.ogg',
  64: 'LowConga.ogg',
  65: 'HighTom.ogg', // High Timbale (대체)
  66: 'LowTom.ogg', // Low Timbale (대체)
  67: 'HighAgogo.ogg',
  68: 'LowAgogo.ogg',
  69: 'Cabasa.ogg',
  70: 'Maracas.ogg',
  71: 'ShortWhistle.ogg',
  72: 'LongWhistle.ogg',
  73: 'ShortGuiro.ogg',
  74: 'LongGuiro.ogg',
  75: 'Claves.ogg',
  76: 'WoodBlock.ogg', // Hi Wood Block
  77: 'WoodBlock.ogg', // Low Wood Block
  78: 'MutedConga.ogg', // Mute Cuica (대체)
  79: 'HighConga.ogg', // Open Cuica (대체)
  80: 'MutedTriangle.ogg',
  81: 'OpenTriangle.ogg',
};

const DRUM_SAMPLES_BASE_PATH = 'samples/drums/FreePatsGM-SFZ+FLAC-20221026/samples/Percussion/';
const DRUM_KEY_MIN = 35;
const DRUM_KEY_MAX = 81;

// 샘플 로드가 끝난 뒤 노트를 예약하려면 시작 시각까지 이 정도 여유가 있어야 한다 (초)
const LATE_SAMPLE_MARGIN_SECONDS = 0.005;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const MIXER_TIME_CONSTANT = 0.01;
const OUTPUT_CLOCK_SETTLE_SECONDS = 0.1;

import type { Effect, Project } from '../../types/project';
import { EffectChain } from '../effects/EffectChain';
import { beginAudioLoading, endAudioLoading } from '../../utils/audioLoadingStore';
import { showWarning } from '../../utils/toastStore';
import { buildPlaybackEvents, type NoteEvent } from './buildPlaybackEvents';
import { resolveInstrument } from './instruments';
import { startSynthVoice } from './synthVoice';
import type { LiveNoteRequest, LiveVoice } from '../midi-input/livePlayer';
import type { ClipOutput } from './audioClipPlayer';
import { interruptVoice, releaseVoiceAt, trackVoice, type AudioVoice } from './voiceInterruption';
import {
  getBoundedPitchOffsetSeconds,
  resolveScheduledPlaybackWindow,
  type OutputClock,
} from './playbackTimeline';
import { attachOutputDevice, detachOutputDevice } from './outputDevice';

// Playback and editor previews use separate engines on the same page.
let sampleDecodeWarningShown = false;

type TrackAudioNodes = {
  gate: GainNode;
  gain: GainNode;
  panner: StereoPannerNode;
  volumeTarget: number;
  panTarget: number;
  leftAnalyser: AnalyserNode;
  rightAnalyser: AnalyserNode;
  leftMeterData: Float32Array<ArrayBuffer>;
  rightMeterData: Float32Array<ArrayBuffer>;
  splitter: ChannelSplitterNode;
  effectChain: EffectChain | null;
};

function readPeakDb(analyser: AnalyserNode, data: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(data);
  let peak = 0;
  for (let index = 0; index < data.length; index += 1) {
    peak = Math.max(peak, Math.abs(data[index]));
  }
  const clampedPeak = Math.min(peak, 1);
  return clampedPeak > 0.0001 ? 20 * Math.log10(clampedPeak) : -Infinity;
}

type PreviewVoice = AudioVoice & {
  gain: GainNode;
  /** 값이 정해진 릴리스 게인이면 그 값부터 램프합니다. */
  hold?: number;
  releaseSeconds: number;
};

export class AudioEngine {
  private context: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterEffectChain: EffectChain | null = null;
  private pendingMasterEffects: Effect[] | null = null;
  private masterLeftAnalyser: AnalyserNode | null = null;
  private masterRightAnalyser: AnalyserNode | null = null;
  private masterSplitter: ChannelSplitterNode | null = null;
  private masterLeftMeterData: Float32Array<ArrayBuffer> | null = null;
  private masterRightMeterData: Float32Array<ArrayBuffer> | null = null;
  private trackNodes = new Map<string, TrackAudioNodes>();
  private gatedTracks = new Set<string>();
  private trackSampleRetries = new Map<string, Set<() => void>>();
  private sampleBuffers = new Map<string, AudioBuffer>();
  private pendingSampleBuffers = new Map<string, Promise<AudioBuffer | null>>();
  private pianoKeyMap: Map<number, PianoKeySample> | null = null;
  private drumSampleMap: Map<number, DrumSample> | null = null;
  private readyPromise: Promise<void> | null = null;
  private disposePromise: Promise<void> | null = null;
  private activeVoices = new Set<AudioVoice>();
  private stopGeneration = 0; // stopAll() 호출마다 증가 (샘플 로드 후 지연 예약 무효화)
  private previewVoices = new Map<number, PreviewVoice>();
  private previewRequestTokens = new Map<number, number>(); // MIDI note -> 최신 미리듣기 요청 토큰
  private previewRequestCounter = 0;
  private bpm: number = 120;
  private timeSignature: [number, number] = [4, 4];
  private masterVolume: number = 1;
  private masterPan = 0;
  private masterPanner: StereoPannerNode | null = null;
  private pitchOffsetMaxMs: number = 0; // 같은 음계 간섭 방지를 위한 최대 시간 오프셋 (밀리초)
  private desiredLatencyHintSeconds: number | null = null;
  private appliedLatencyHintSeconds: number | null = null;
  
  // 같은 음계 감지를 위한 활성 노트 추적 (pitch class -> 활성 노트 정보 배열)
  // pitch class: MIDI note % 12 (0-11, C=0, C#=1, ..., B=11)
  private activeNotesByPitchClass = new Map<number, Array<{
    startTime: number;
    endTime: number;
    source: AudioBufferSourceNode;
  }>>();

  getCurrentTime(): number {
    return this.context?.currentTime ?? 0;
  }

  /**
   * 출력 지연 정보 (개발자 패널 표시용)
   * - hintSeconds: AudioContext 생성 때 전달한 latencyHint 선호값 (브라우저가 무시할 수 있음)
   * - baseLatency / outputLatency: 브라우저가 실제로 보고한 값. 지원하지 않거나 컨텍스트가 없으면 null
   */
  getLatencyInfo(): { hintSeconds: number | null; baseLatency: number | null; outputLatency: number | null } {
    const context = this.context as (AudioContext & { outputLatency?: number }) | null;
    const finite = (value: number | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
    return {
      hintSeconds: this.appliedLatencyHintSeconds,
      baseLatency: finite(context?.baseLatency),
      outputLatency: finite(context?.outputLatency),
    };
  }

  /** 고른 `latencyHint`가 아직 컨텍스트에 적용되지 않았으면 true */
  isLatencyHintPending(): boolean {
    const desired = this.desiredLatencyHintSeconds;
    if (!this.context || desired === null) return false;
    return this.appliedLatencyHintSeconds === null || Math.abs(this.appliedLatencyHintSeconds - desired) > 0.0001;
  }

  /** 출력 시각을 읽는 데 필요한 값들. 컨텍스트가 없으면 null */
  getOutputClock(): OutputClock | null {
    const context = this.context;
    if (!context) return null;
    const timestamp = context.getOutputTimestamp?.();
    return {
      currentTime: context.currentTime,
      contextTime: timestamp?.contextTime,
      performanceTime: timestamp?.performanceTime,
      outputLatency: context.outputLatency,
    };
  }

  /** 새 컨텍스트의 출력 시각은 잠시 0이거나 흔들립니다. 안정될 때까지 정해진 시간만 기다립니다. */
  async waitForOutputClock(timeoutMs: number = 500): Promise<void> {
    const context = this.context;
    if (!context?.getOutputTimestamp) return;
    const deadline = performance.now() + timeoutMs;
    while (context.state === 'running' && (context.getOutputTimestamp().contextTime ?? 0) < OUTPUT_CLOCK_SETTLE_SECONDS
      && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /**
   * AudioContext 인스턴스를 가져옵니다 (메트로놈 등에서 사용)
   */
  getContext(): AudioContext | null {
    return this.context;
  }

  /**
   * 마스터 GainNode 인스턴스를 가져옵니다 (메트로놈 등에서 사용)
   */
  getMasterGain(): GainNode | null {
    return this.masterGain;
  }

  /**
   * Output latency hint (seconds) for AudioContext creation.
   * Returns true if a context recreation is needed to apply the change.
   */
  setOutputLatencyHintSeconds(seconds: number): boolean {
    if (!Number.isFinite(seconds)) return false;
    const next = Math.max(0.001, seconds);
    this.desiredLatencyHintSeconds = next;
    return this.isLatencyHintPending();
  }

  async recreateContextForLatencyHint(): Promise<void> {
    if (!this.context && !this.readyPromise) {
      return;
    }
    await this.dispose();
    await this.ensureReady();
  }

  isReady(): boolean {
    return Boolean(this.context && this.masterGain && this.pianoKeyMap && this.drumSampleMap);
  }

  stopAll(): void {
    // Invalidate notes that are waiting for a sample to finish loading.
    this.invalidatePendingSampleRetries();
    const now = this.getCurrentTime();
    for (const voice of this.activeVoices) {
      interruptVoice(voice, now);
    }
    
    this.previewVoices.clear();
    // Cancel preview requests still waiting for readiness or decode.
    this.previewRequestTokens.clear();
    
    // Clear active notes tracking
    this.activeNotesByPitchClass.clear();
  }
  
  /**
   * 같은 음계 간섭 방지를 위한 최대 시간 오프셋 설정
   * @param maxMs - 최대 시간 오프셋 (밀리초, 0-20 범위)
   */
  setPitchOffsetMaxMs(maxMs: number): void {
    this.pitchOffsetMaxMs = Math.max(0, Math.min(20, Math.floor(maxMs)));
  }

  /**
   * 이미 울리는 트랙 음 가운데 `audioTime` 뒤까지 누르고 있는 것을 그 시각에 끊습니다 (반복 구간 끝).
   * 신디사이저의 릴리스와 이펙트 꼬리는 남깁니다.
   */
  releaseAt(audioTime: number): void {
    const now = this.getCurrentTime();
    for (const voice of this.activeVoices) {
      const release = (voice as AudioVoice & { releaseSeconds?: number }).releaseSeconds ?? 0;
      if (!voice.live && voice.trackId !== undefined && voice.start <= now && voice.end - release > audioTime) {
        releaseVoiceAt(voice, audioTime);
      }
    }
  }

  hasActiveVoices(): boolean {
    return this.activeVoices.size > 0;
  }

  /**
   * Get audio level for a track (returns left and right channel levels in dB)
   */
  getTrackLevel(trackId: string): { left: number; right: number } | null {
    const trackNodes = this.trackNodes.get(trackId);
    if (!trackNodes || !this.context) {
      return null;
    }

    return {
      left: readPeakDb(trackNodes.leftAnalyser, trackNodes.leftMeterData),
      right: readPeakDb(trackNodes.rightAnalyser, trackNodes.rightMeterData),
    };
  }

  /**
   * Get master audio level (returns left and right channel levels in dB)
   */
  getMasterLevel(): { left: number; right: number } | null {
    if (!this.masterLeftAnalyser || !this.masterRightAnalyser || !this.context) {
      return null;
    }

    if (!this.masterLeftMeterData || !this.masterRightMeterData) {
      return null;
    }

    return {
      left: readPeakDb(this.masterLeftAnalyser, this.masterLeftMeterData),
      right: readPeakDb(this.masterRightAnalyser, this.masterRightMeterData),
    };
  }

  async ensureReady(): Promise<void> {
    // 닫히는 중인 컨텍스트의 readyPromise를 돌려주지 않도록 dispose가 끝난 뒤 다시 준비한다.
    if (this.disposePromise) {
      return this.disposePromise.then(() => this.ensureReady());
    }
    if (this.readyPromise) {
      return this.readyPromise;
    }

    // The inner task resolves to false when the engine could not be prepared.
    const initTask = (async (): Promise<boolean> => {
      beginAudioLoading();
      if (typeof window === 'undefined') {
        endAudioLoading();
        return true;
      }

      try {
        if (!this.context) {
          const AudioContextClass =
            window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!AudioContextClass) {
            console.error('[AudioEngine] AudioContext not available');
            return false;
          }
          const latencyHint = this.desiredLatencyHintSeconds ?? undefined;
          this.context = new AudioContextClass(
            latencyHint ? { latencyHint } : undefined
          );
          this.appliedLatencyHintSeconds = latencyHint ?? null;
          attachOutputDevice(this.context);
          this.masterGain = this.context.createGain();
          this.masterGain.gain.value = this.masterVolume;
          
          // Create master effect chain (마스터 이펙트 체인)
          this.masterEffectChain = new EffectChain(this.context);
          this.masterEffectChain.setTiming(this.bpm, this.timeSignature);
          
          if (this.pendingMasterEffects) {
            this.masterEffectChain.updateEffects(this.pendingMasterEffects);
            this.pendingMasterEffects = null;
          } else {
            this.masterEffectChain.updateEffects([]); // 초기에는 빈 배열
          }
          
          // Create master analysers for left and right channels
          this.masterLeftAnalyser = this.context.createAnalyser();
          this.masterLeftAnalyser.fftSize = 2048;
          this.masterLeftAnalyser.smoothingTimeConstant = 0.8;
          this.masterLeftMeterData = new Float32Array(this.masterLeftAnalyser.fftSize);
          
          this.masterRightAnalyser = this.context.createAnalyser();
          this.masterRightAnalyser.fftSize = 2048;
          this.masterRightAnalyser.smoothingTimeConstant = 0.8;
          this.masterRightMeterData = new Float32Array(this.masterRightAnalyser.fftSize);
          
          // Create splitter to separate left/right channels for metering
          // masterGain은 여러 트랙의 effectChain 출력을 합산하므로 스테레오 출력입니다
          this.masterSplitter = this.context.createChannelSplitter(2);
          
          // Meter and speakers share the same post-fader stereo signal.
          this.masterPanner = this.context.createStereoPanner();
          this.masterPanner.pan.value = this.masterPan;
          this.masterEffectChain.getOutput().connect(this.masterGain);
          this.masterGain.connect(this.masterPanner);
          this.masterPanner.connect(this.masterSplitter);
          // Left channel (splitter output 0) -> left analyser (input 0)
          this.masterSplitter.connect(this.masterLeftAnalyser, 0, 0);
          // Right channel (splitter output 1) -> right analyser (input 0)
          this.masterSplitter.connect(this.masterRightAnalyser, 1, 0);
          
          this.masterPanner.connect(this.context.destination);
        }

        if (this.context.state === 'suspended') {
          // Resume can be blocked until a user gesture; don't block loading on it.
          void this.context.resume().catch(() => {
            // Ignore resume failures; playback will retry on demand.
          });
        }

        if (!this.pianoKeyMap) {
          this.pianoKeyMap = await this.loadPianoKeyMap();
        }

        if (!this.drumSampleMap) {
          this.drumSampleMap = await this.loadDrumSampleMap();
        }

        // Samples are loaded lazily per pitch.
        return true;
      } finally {
        endAudioLoading();
      }
    })();

    // A failed or incomplete start (e.g. the SFZ fetch failed) must not stay cached forever,
    // otherwise every later play/preview awaits the same failed promise until reload.
    // These callbacks run asynchronously, after readyPromise is assigned.
    const readyPromise: Promise<void> = initTask.then(
      (ready) => {
        if (!ready) {
          this.resetReadyPromise(readyPromise);
        }
      },
      (error: unknown) => {
        this.resetReadyPromise(readyPromise);
        throw error;
      }
    );

    this.readyPromise = readyPromise;
    return readyPromise;
  }

  /**
   * Clears the cached ready promise if it is still the given one, so ensureReady() can retry.
   */
  private resetReadyPromise(promise: Promise<void>): void {
    if (this.readyPromise === promise) {
      this.readyPromise = null;
    }
  }

  async ensureRunning(): Promise<void> {
    await this.ensureReady();
    if (this.context?.state === 'suspended') {
      await this.context.resume();
    }
  }

  private getOrCreateTrackNodes(trackId: string, trackVolume: number = 1, trackPan: number = 0): TrackAudioNodes | null {
    if (!this.context || !this.masterGain || !this.masterEffectChain) {
      return null;
    }

    if (this.trackNodes.has(trackId)) {
      return this.trackNodes.get(trackId)!;
    }

    // Create track-level gain node
    const volumeTarget = Number.isFinite(trackVolume) ? clamp(trackVolume, 0, 1) : 1;
    const trackGain = this.context.createGain();
    trackGain.gain.value = volumeTarget;

    // Create track-level panner
    const panTarget = Number.isFinite(trackPan) ? clamp(trackPan, -1, 1) : 0;
    const trackPanner = this.context.createStereoPanner();
    trackPanner.pan.value = panTarget;

    // Create effect chain
    const effectChain = new EffectChain(this.context);
    
    // 초기 이펙터 설정 (트랙 노드 생성 시점에는 빈 배열로 시작)
    // 실제 이펙터는 updateTrackEffects에서 설정됨
    effectChain.updateEffects([]);

    // Create analysers for left and right channels
    const leftAnalyser = this.context.createAnalyser();
    leftAnalyser.fftSize = 2048;
    leftAnalyser.smoothingTimeConstant = 0.8;
    const leftMeterData = new Float32Array(leftAnalyser.fftSize);

    const rightAnalyser = this.context.createAnalyser();
    rightAnalyser.fftSize = 2048;
    rightAnalyser.smoothingTimeConstant = 0.8;
    const rightMeterData = new Float32Array(rightAnalyser.fftSize);

    // Create splitter to separate left/right channels for metering
    const splitter = this.context.createChannelSplitter(2);

    // Connect: trackGain -> trackPanner -> effectChain -> splitter -> analysers (for metering)
    trackGain.connect(trackPanner);
    trackPanner.connect(effectChain.getInput());
    const effectChainOutput = effectChain.getOutput();
    
    // Connect effect chain output to splitter for metering (트랙 레벨 미터링)
    const gate = this.context.createGain();
    gate.gain.value = this.gatedTracks.has(trackId) ? 0 : 1;
    effectChainOutput.connect(gate);
    gate.connect(splitter);
    splitter.connect(leftAnalyser, 0, 0); // Left channel to left analyser
    splitter.connect(rightAnalyser, 1, 0); // Right channel to right analyser
    
    // Connect effect chain output to master effect chain input (마스터 이펙트 적용 후 master gain으로)
    // 트랙 -> masterEffectChain -> masterGain -> destination
    // masterEffectChain은 getOrCreateTrackNodes 시작 부분에서 null 체크를 했으므로 여기서는 항상 존재함
    gate.connect(this.masterEffectChain.getInput());

    const nodes: TrackAudioNodes = { 
      gate,
      gain: trackGain,
      panner: trackPanner,
      volumeTarget,
      panTarget,
      leftAnalyser, 
      rightAnalyser, 
      leftMeterData,
      rightMeterData,
      splitter,
      effectChain 
    };
    this.trackNodes.set(trackId, nodes);
    return nodes;
  }

  /** Gate after track effects, before both the master bus and the track meters. */
  setTrackGate(trackId: string, open: boolean): void {
    if (this.gatedTracks.has(trackId) === !open) return;
    if (open) this.gatedTracks.delete(trackId);
    else this.gatedTracks.add(trackId);
    const gate = this.trackNodes.get(trackId)?.gate;
    if (gate && this.context) gate.gain.setTargetAtTime(open ? 1 : 0, this.context.currentTime, 0.005);
  }

  /**
   * BPM과 Time Signature를 설정합니다 (박자 기반 딜레이용)
   */
  setTiming(bpm: number, timeSignature: [number, number]): void {
    this.bpm = bpm;
    this.timeSignature = timeSignature;
    
    // 모든 트랙의 EffectChain에 타이밍 정보 업데이트
    for (const trackNodes of this.trackNodes.values()) {
      if (trackNodes.effectChain) {
        trackNodes.effectChain.setTiming(bpm, timeSignature);
      }
    }
    
    // 마스터 EffectChain에도 타이밍 정보 업데이트
    if (this.masterEffectChain) {
      this.masterEffectChain.setTiming(bpm, timeSignature);
    }
  }

  /**
   * 트랙의 이펙터를 업데이트합니다
   * @param trackId - 트랙 ID
   * @param effects - 이펙터 배열
   */
  updateTrackEffects(trackId: string, effects: Effect[]): void {
    const trackNodes = this.trackNodes.get(trackId);
    if (!trackNodes || !trackNodes.effectChain) {
      // 트랙 노드가 없으면 생성 (기본 볼륨/패닝으로)
      this.getOrCreateTrackNodes(trackId, 1, 0);
      const updatedNodes = this.trackNodes.get(trackId);
      if (updatedNodes && updatedNodes.effectChain) {
        updatedNodes.effectChain.setTiming(this.bpm, this.timeSignature);
        updatedNodes.effectChain.updateEffects(effects);
      }
      return;
    }

    trackNodes.effectChain.setTiming(this.bpm, this.timeSignature);
    trackNodes.effectChain.updateEffects(effects);
  }

  /**
   * Smoothly updates the track volume.
   * @param trackId - 트랙 ID
   * @param volume - 볼륨 값 (0-1 정규화)
   */
  updateTrackVolume(trackId: string, volume: number): void {
    if (!this.context || !Number.isFinite(volume)) return;
    const target = clamp(volume, 0, 1);
    const nodes = this.getOrCreateTrackNodes(trackId, target, 0);
    if (!nodes || nodes.volumeTarget === target) return;
    nodes.gain.gain.setTargetAtTime(target, this.context.currentTime, MIXER_TIME_CONSTANT);
    nodes.volumeTarget = target;
  }

  /**
   * Smoothly updates the track pan.
   * @param trackId - 트랙 ID
   * @param pan - 패닝 값 (-1 ~ 1, -1 = 왼쪽, 0 = 중앙, 1 = 오른쪽)
   */
  updateTrackPan(trackId: string, pan: number): void {
    if (!this.context || !Number.isFinite(pan)) return;
    const target = clamp(pan, -1, 1);
    const nodes = this.getOrCreateTrackNodes(trackId, 1, target);
    if (!nodes || nodes.panTarget === target) return;
    nodes.panner.pan.setTargetAtTime(target, this.context.currentTime, MIXER_TIME_CONSTANT);
    nodes.panTarget = target;
  }

  /**
   * Smoothly updates the master volume and retains the target across contexts.
   * @param volume - 볼륨 값 (0-1 정규화)
   */
  updateMasterVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;
    const target = clamp(volume, 0, 1);
    if (this.masterVolume === target) return;
    this.masterVolume = target;
    if (this.masterGain && this.context) {
      this.masterGain.gain.setTargetAtTime(target, this.context.currentTime, MIXER_TIME_CONSTANT);
    }
  }

  /**
   * Smoothly updates the master pan and retains the target across contexts.
   * @param pan - 패닝 값 (-1 ~ 1, -1 = 왼쪽, 0 = 중앙, 1 = 오른쪽)
   */
  updateMasterPan(pan: number): void {
    if (!Number.isFinite(pan)) return;
    const value = clamp(pan, -1, 1);
    if (value === this.masterPan) return;
    this.masterPan = value;
    if (this.masterPanner && this.context) {
      this.masterPanner.pan.setTargetAtTime(value, this.context.currentTime, MIXER_TIME_CONSTANT);
    }
  }

  /**
   * 마스터 이펙터를 업데이트합니다
   * @param effects - 마스터 이펙터 배열
   */
  updateMasterEffects(effects: Effect[]): void {
    if (!this.masterEffectChain) {
      // masterEffectChain이 아직 생성되지 않았으면 pending 상태로 저장
      this.pendingMasterEffects = effects;
      return;
    }

    this.masterEffectChain.setTiming(this.bpm, this.timeSignature);
    this.masterEffectChain.updateEffects(effects);
  }

  scheduleNote(note: ScheduledNote): (() => void) | undefined {
    if (!this.context || !this.masterGain) {
      return;
    }

    const playbackWindow = resolveScheduledPlaybackWindow(
      note.startTime,
      note.duration,
      note.playbackTime
    );
    if (!playbackWindow) {
      return;
    }

    const outputDuration = playbackWindow.duration;
    const baseAudioStartTime = note.audioStartTime + playbackWindow.skipTime;
    const velocityGain = clamp(note.velocity / 127, 0, 1);

    const instrument = resolveInstrument(note.instrument);
    if (!instrument) {
      return;
    }
    if (instrument.kind === 'synth') {
      const trackNodes = this.getScheduledTrackNodes(note);
      if (!trackNodes) return;
      const interrupt = this.context.createGain();
      interrupt.connect(trackNodes.gain);
      const synth = startSynthVoice(
        this.context, interrupt, instrument.id, note.midi,
        velocityGain, baseAudioStartTime, outputDuration, playbackWindow.skipTime,
      );
      scheduleBend(synth.pitched, note);
      const voice = { ...synth, interrupt, start: baseAudioStartTime, trackId: note.trackId };
      const finish = trackVoice(this.activeVoices, voice);
      return () => {
        const now = this.getCurrentTime();
        if (now >= voice.start) return;
        interruptVoice(voice, now);
        finish();
      };
    }

    const keySample = this.getSampleForNote(note.midi, instrument.id);
    if (!keySample) return;
    const buffer = this.sampleBuffers.get(keySample.sampleUrl);
    if (!buffer) {
      return this.scheduleAfterSampleLoad(note, keySample.sampleUrl, baseAudioStartTime);
    }
    const playbackRate = getSamplePlaybackRate(keySample, note.midi);
    const bufferOffset = playbackWindow.skipTime * playbackRate;
    if (bufferOffset >= buffer.duration) return;
    const trackNodes = this.getScheduledTrackNodes(note);
    if (!trackNodes) return;

    // 같은 음계 감지 및 시간 오프셋 적용 (피아노만)
    let audioStartTime = baseAudioStartTime;
    if (keySample.type === 'piano' && this.pitchOffsetMaxMs > 0) {
      const pitchClass = note.midi % 12; // 0-11 (C=0, C#=1, ..., B=11)
      const activeNotes = this.activeNotesByPitchClass.get(pitchClass) || [];
      
      // 현재 시간 범위에 겹치는 노트 확인
      const overlappingNotes = activeNotes.filter(active => 
        baseAudioStartTime < active.endTime && 
        baseAudioStartTime + outputDuration > active.startTime
      );
      
      // 겹치는 노트가 있으면 오프셋 적용
      if (overlappingNotes.length > 0) {
        const offsetSeconds = getBoundedPitchOffsetSeconds(
          overlappingNotes.length,
          this.pitchOffsetMaxMs
        );
        audioStartTime = baseAudioStartTime + offsetSeconds;
      }
    }

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;

    const gainNode = this.context.createGain();
    const interrupt = this.context.createGain();

    source.connect(gainNode);
    gainNode.connect(interrupt);
    interrupt.connect(trackNodes.gain);

    const attack = Math.min(0.005, outputDuration);
    const release = Math.min(0.02, Math.max(0, outputDuration - attack));
    gainNode.gain.setValueAtTime(0, audioStartTime);
    gainNode.gain.linearRampToValueAtTime(velocityGain, audioStartTime + attack);
    gainNode.gain.setValueAtTime(velocityGain, audioStartTime + Math.max(attack, outputDuration - release));
    gainNode.gain.linearRampToValueAtTime(0, audioStartTime + outputDuration);

    try {
      scheduleBend([source], note);
      source.start(audioStartTime, bufferOffset);
      source.stop(audioStartTime + outputDuration);
      // 아래로 벤드한 샘플은 그만큼 오래 울리므로, 정지할 수 있는 구간도 늘립니다.
      const stretch = 2 ** (-(note.bend ?? []).reduce((low, point) => Math.min(low, point.cents), 0) / 1200);
      const end = audioStartTime + Math.min(outputDuration, (buffer.duration - bufferOffset) / playbackRate * stretch);
      const voice = { sources: [source], interrupt, start: audioStartTime, end, trackId: note.trackId };
      let removePitchOverlap: (() => void) | undefined;
      
      // 활성 노트 추적 (피아노만, 같은 음계 감지용)
      if (keySample.type === 'piano' && this.pitchOffsetMaxMs > 0) {
        const pitchClass = note.midi % 12;
        if (!this.activeNotesByPitchClass.has(pitchClass)) {
          this.activeNotesByPitchClass.set(pitchClass, []);
        }
        const activeNotes = this.activeNotesByPitchClass.get(pitchClass)!;
        activeNotes.push({
          startTime: audioStartTime,
          endTime: audioStartTime + outputDuration,
          source: source,
        });
        
        // 노트 종료 시 추적 목록에서 제거
        removePitchOverlap = () => {
          const notes = this.activeNotesByPitchClass.get(pitchClass);
          if (notes) {
            const index = notes.findIndex(n => n.source === source);
            if (index !== -1) {
              notes.splice(index, 1);
            }
            if (notes.length === 0) {
              this.activeNotesByPitchClass.delete(pitchClass);
            }
          }
        };
      }
      const finish = trackVoice(this.activeVoices, voice, removePitchOverlap);
      return () => {
        const now = this.getCurrentTime();
        if (now >= voice.start) return;
        interruptVoice(voice, now);
        // Release pitch-overlap bookkeeping before scheduling a replacement voice.
        finish();
      };
    } catch (error) {
      interrupt.disconnect();
      console.error('[AudioEngine] Error starting audio source', error);
    }
  }

  /**
   * 건반을 누르는 동안 울리는 음을 지금 시각에 시작합니다. 트랙의 볼륨·패닝·이펙터를 거칩니다.
   * 샘플이 아직 없으면 읽기만 시작하고 null을 돌려줍니다(늦게 울리지 않게 한다).
   */
  playLiveNote(request: LiveNoteRequest): LiveVoice | null {
    const context = this.context;
    const instrument = resolveInstrument(request.instrument);
    if (!context || !this.masterGain || !instrument) return null;
    if (context.state === 'suspended') void context.resume().catch(() => {});
    const sample = instrument.kind === 'sample' ? this.getSampleForNote(request.midi, instrument.id) : null;
    const buffer = sample && this.sampleBuffers.get(sample.sampleUrl);
    if (instrument.kind === 'sample' && !buffer) {
      if (sample) void this.ensureSampleLoaded(sample.sampleUrl);
      return null;
    }
    const nodes = this.getOrCreateTrackNodes(request.trackId, request.trackVolume, request.trackPan);
    if (!nodes) return null;
    const interrupt = context.createGain();
    interrupt.connect(nodes.gain);
    const start = context.currentTime;
    const velocityGain = clamp(request.velocity / 127, 0, 1);
    let voice: AudioVoice & { releaseSeconds: number; hold?: number };
    let envelope: GainNode;
    if (instrument.kind === 'synth') {
      const synth = startSynthVoice(context, interrupt, instrument.id, request.midi, velocityGain, start, Infinity);
      envelope = synth.gain;
      voice = { ...synth, interrupt, start, trackId: request.trackId, live: true };
    } else {
      const source = context.createBufferSource();
      const rate = getSamplePlaybackRate(sample!, request.midi);
      source.buffer = buffer!;
      source.playbackRate.value = rate;
      envelope = context.createGain();
      source.connect(envelope);
      envelope.connect(interrupt);
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(velocityGain, start + 0.005);
      source.start(start);
      voice = {
        sources: [source], interrupt, start, end: start + buffer!.duration / rate,
        releaseSeconds: 0.02, trackId: request.trackId, live: true,
      };
    }
    trackVoice(this.activeVoices, voice);
    let released = false;
    return {
      release: () => {
        const now = this.getCurrentTime();
        if (released || voice.interrupted || voice.end <= now) return;
        released = true;
        const gain = envelope.gain;
        if (typeof gain.cancelAndHoldAtTime === 'function') {
          gain.cancelAndHoldAtTime(now);
        } else {
          const value = gain.value;
          gain.cancelScheduledValues(now);
          gain.setValueAtTime(value, now);
        }
        if (voice.hold !== undefined) gain.setValueAtTime(voice.hold, now);
        voice.end = Math.min(voice.end, now + voice.releaseSeconds);
        gain.linearRampToValueAtTime(0, voice.end);
        for (const source of voice.sources) source.stop(voice.end);
      },
    };
  }

  /** 오디오 조각이 쓰는 출력. 노트와 같은 트랙 노드와 voice 목록을 써서 믹서, stopAll, 반복 끝이 함께 적용됩니다. */
  clipOutput(): ClipOutput | null {
    const context = this.context;
    if (!context) return null;
    return {
      sampleRate: context.sampleRate,
      now: () => context.currentTime,
      play: (track, channels, when) => {
        const nodes = this.getOrCreateTrackNodes(track.id, track.volume, track.pan);
        if (!nodes) return null;
        const buffer = context.createBuffer(channels.length, channels[0].length, context.sampleRate);
        channels.forEach((data, channel) => buffer.copyToChannel(data, channel));
        const source = context.createBufferSource();
        source.buffer = buffer;
        const interrupt = context.createGain();
        source.connect(interrupt);
        interrupt.connect(nodes.gain);
        source.start(when);
        const voice: AudioVoice = { sources: [source], interrupt, start: when, end: when + buffer.duration, trackId: track.id };
        trackVoice(this.activeVoices, voice);
        return { release: (at: number) => releaseVoiceAt(voice, at) };
      },
    };
  }

  /** 트랙의 악기를 누르는 즉시 울릴 수 있게 그 악기의 샘플을 미리 읽습니다. */
  async prepareInstrument(instrumentId: string): Promise<void> {
    await this.ensureReady();
    const id = resolveInstrument(instrumentId)?.id;
    const map = id === 'piano' ? this.pianoKeyMap : id === 'drum' ? this.drumSampleMap : null;
    if (!map) return;
    await this.prefetchSampleUrls([...new Set([...map.values()].map(sample => sample.sampleUrl))], 6, true);
  }

  private getScheduledTrackNodes(note: ScheduledNote): TrackAudioNodes | null {
    return this.getOrCreateTrackNodes(note.trackId, note.trackVolume, note.trackPan);
  }

  /**
   * Discards notes that are waiting for a sample to load, without stopping voices that already play.
   * Called whenever the playback schedule is rebuilt (start, seek, mute/solo, snapshot replacement),
   * so a retry from the old schedule cannot sound twice or at an old position.
   */
  invalidatePendingSampleRetries(): void {
    this.stopGeneration += 1;
    for (const retries of this.trackSampleRetries.values()) for (const cancel of retries) cancel();
    this.trackSampleRetries.clear();
  }

  /**
   * Loads a missing sample and schedules the note once it is decoded, if it can still start on time.
   * The note is dropped when stopAll() (stop, seek, reschedule) ran in the meantime,
   * or when its start time has already passed.
   */
  private scheduleAfterSampleLoad(note: ScheduledNote, sampleUrl: string, audioStartTime: number): () => void {
    const generation = this.stopGeneration;
    let cancelled = false;
    let cancelSource: (() => void) | undefined;
    const retries = this.trackSampleRetries.get(note.trackId) ?? new Set<() => void>();
    this.trackSampleRetries.set(note.trackId, retries);
    const unregister = () => {
      retries.delete(cancel);
      if (retries.size === 0 && this.trackSampleRetries.get(note.trackId) === retries) {
        this.trackSampleRetries.delete(note.trackId);
      }
    };
    const cancel = () => {
      cancelled = true;
      unregister();
      cancelSource?.();
    };
    retries.add(cancel);
    void this.ensureSampleLoaded(sampleUrl).then((loaded) => {
      unregister();
      if (cancelled || !loaded || !this.context || generation !== this.stopGeneration) {
        return;
      }
      if (this.context.currentTime + LATE_SAMPLE_MARGIN_SECONDS >= audioStartTime) {
        return;
      }
      cancelSource = this.scheduleNote(note);
    });
    return cancel;
  }

  /** Release one deleted track without touching shared samples or other tracks. */
  disposeTrack(trackId: string): void {
    for (const cancel of this.trackSampleRetries.get(trackId) ?? []) cancel();
    this.trackSampleRetries.delete(trackId);
    for (const voice of this.activeVoices) {
      if (voice.trackId !== trackId) continue;
      interruptVoice(voice, this.getCurrentTime());
      for (const source of voice.sources) source.disconnect();
      voice.finish?.();
    }
    const nodes = this.trackNodes.get(trackId);
    if (nodes) {
      for (const node of [nodes.gain, nodes.gate, nodes.panner, nodes.leftAnalyser, nodes.rightAnalyser, nodes.splitter]) {
        try { node.disconnect(); } catch { /* Continue releasing the other nodes. */ }
      }
      try { nodes.effectChain?.dispose(); } catch (error) {
        console.warn('[AudioEngine] Error disposing track effect chain:', error);
      }
      this.trackNodes.delete(trackId);
    }
    this.gatedTracks.delete(trackId);
  }

  /** Prune resources absent from the installed project, including while stopped. */
  retainTracks(trackIds: Iterable<string>): void {
    const retained = new Set(trackIds);
    const allocated = new Set([...this.trackNodes.keys(), ...this.gatedTracks, ...this.trackSampleRetries.keys()]);
    for (const voice of this.activeVoices) if (voice.trackId !== undefined) allocated.add(voice.trackId);
    for (const id of allocated) if (!retained.has(id)) this.disposeTrack(id);
  }

  /**
   * Preview a note immediately (for piano key clicks)
   * @param midi - MIDI note number (0-127)
   * @param velocity - Velocity (0-127, default 100)
   */
  async previewNote(midi: number, velocity: number = 100, instrument: string = 'piano'): Promise<void> {
    // Claim this pitch before the first await. A later previewNote for the same pitch,
    // stopPreview (key-up), stopAll or dispose invalidates the token, so a request whose
    // decode finishes afterwards never starts a voice.
    this.previewRequestCounter += 1;
    const token = this.previewRequestCounter;
    this.previewRequestTokens.set(midi, token);

    await this.ensureReady();
    if (!this.isPreviewRequestCurrent(midi, token) || !this.context || !this.masterGain) {
      return;
    }

    const preset = resolveInstrument(instrument);
    if (!preset) return;
    const gainValue = clamp(velocity / 127, 0, 1) * 0.7;
    if (preset.kind === 'synth') {
      this.fadeOutPreviewSource(midi, 10);
      const interrupt = this.context.createGain();
      interrupt.connect(this.masterGain);
      const start = this.context.currentTime;
      const voice = startSynthVoice(
        this.context, interrupt, preset.id, midi, gainValue, start, 2,
      );
      this.trackPreviewVoice(midi, { ...voice, interrupt, start });
      return;
    }
    const keySample = this.getSampleForNote(midi, preset.id);
    if (!keySample) {
      return;
    }

    const buffer = await this.ensureSampleLoaded(keySample.sampleUrl);
    if (!buffer) {
      return;
    }
    // Re-check after the decode await: the request may be stale or the engine disposed.
    if (!this.isPreviewRequestCurrent(midi, token) || !this.context || !this.masterGain) {
      return;
    }

    // Fade out the voice that is still sounding for this pitch (does not touch the token).
    this.fadeOutPreviewSource(midi, 10);

    // 드럼은 피치 변경 없이 재생, 피아노는 피치 변경
    const playbackRate = getSamplePlaybackRate(keySample, midi);

    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;

    const gainNode = this.context.createGain();
    const interrupt = this.context.createGain();
    const panner = this.context.createStereoPanner();
    panner.pan.value = 0; // Center pan for preview

    source.connect(gainNode);
    gainNode.connect(interrupt);
    interrupt.connect(panner);
    panner.connect(this.masterGain);

    const attack = 0.005;
    const release = 0.1;
    const duration = Math.min(buffer.duration / playbackRate, 2.0); // Max 2 seconds for preview
    
    const now = this.context.currentTime;
    gainNode.gain.setValueAtTime(0, now);
    gainNode.gain.linearRampToValueAtTime(gainValue, now + attack);
    gainNode.gain.setValueAtTime(gainValue, now + Math.max(attack, duration - release));
    gainNode.gain.linearRampToValueAtTime(0, now + duration);

    try {
      source.start(now);
      source.stop(now + duration);
      this.trackPreviewVoice(midi, {
        sources: [source], gain: gainNode, interrupt, start: now, end: now + duration, releaseSeconds: 0.01,
      });
    } catch (error) {
      interrupt.disconnect();
      console.error('[AudioEngine] Error starting preview', error);
    }
  }

  /**
   * Stop preview for a specific note with fadeout
   * @param midi - MIDI note number
   * @param fadeOutMs - Override the instrument's release time, in milliseconds.
   */
  stopPreview(midi: number, fadeOutMs?: number): void {
    // Key-up also cancels a preview request that is still waiting for its sample.
    this.previewRequestTokens.delete(midi);
    this.fadeOutPreviewSource(midi, fadeOutMs);
  }

  /**
   * Returns true while the given preview request is still the latest one for its pitch.
   */
  private isPreviewRequestCurrent(midi: number, token: number): boolean {
    return this.previewRequestTokens.get(midi) === token;
  }

  /**
   * Fades out and stops the preview voice currently sounding for a pitch.
   * Pending preview requests are not affected.
   */
  private fadeOutPreviewSource(midi: number, fadeOutMs?: number): void {
    const voice = this.previewVoices.get(midi);
    if (!voice || !this.context) return;
    this.previewVoices.delete(midi);
    const now = this.context.currentTime;
    if (voice.end <= now) return;
    const end = Math.min(voice.end, now + (fadeOutMs === undefined ? voice.releaseSeconds : Math.max(0, fadeOutMs / 1000)));
    voice.end = end;
    const gain = voice.gain.gain;
    if (typeof gain.cancelAndHoldAtTime === 'function') {
      gain.cancelAndHoldAtTime(now);
    } else {
      const currentGain = gain.value;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(currentGain, now);
    }
    if (voice.hold !== undefined) gain.setValueAtTime(voice.hold, now);
    gain.linearRampToValueAtTime(0, end);
    for (const source of voice.sources) source.stop(end);
  }

  /**
   * Keep releasing sources stoppable even after another voice takes over the pitch.
   */
  private trackPreviewVoice(midi: number, voice: PreviewVoice): void {
    this.previewVoices.set(midi, voice);
    trackVoice(this.activeVoices, voice, () => {
      if (this.previewVoices.get(midi) === voice) this.previewVoices.delete(midi);
    });
  }

  private getSampleForNote(midi: number, instrument: string): PianoKeySample | DrumSample | null {
    if (instrument === 'drum') {
      if (!this.drumSampleMap) {
        return null;
      }
      // 드럼은 GM 표준 범위 (35-81)만 재생
      if (midi < DRUM_KEY_MIN || midi > DRUM_KEY_MAX) {
        return null;
      }
      return this.drumSampleMap.get(midi) || null;
    }
    if (instrument !== 'piano' || !this.pianoKeyMap) {
      return null;
    }
    // Only the real piano range is playable. We still render 0-127 in UI,
    // but notes outside 21-108 should not produce sound.
    if (midi < PIANO_KEY_MIN || midi > PIANO_KEY_MAX) {
      return null;
    }
    return this.pianoKeyMap.get(midi) || null;
  }

  /** `quiet`이면 불러오는 동안 화면을 가리는 표시를 띄우지 않습니다. */
  private async ensureSampleLoaded(sampleUrl: string, quiet = false): Promise<AudioBuffer | null> {
    if (this.sampleBuffers.has(sampleUrl)) {
      return this.sampleBuffers.get(sampleUrl) ?? null;
    }
    const existing = this.pendingSampleBuffers.get(sampleUrl);
    if (existing) {
      return existing;
    }
    const context = this.context;
    if (!context || context.state === 'closed') {
      return null;
    }

    const ownsLoad = (): boolean => this.context === context && context.state !== 'closed'
      && this.pendingSampleBuffers.get(sampleUrl) === loadPromise;
    const loadPromise: Promise<AudioBuffer | null> = Promise.resolve().then(async () => {
      if (!quiet) beginAudioLoading();
      try {
        const response = await fetch(sampleUrl);
        if (!response.ok) {
          throw new Error(`Failed to fetch sample: ${response.status} ${response.statusText}`);
        }
        const data = await response.arrayBuffer();
        if (!ownsLoad()) return null;
        let buffer: AudioBuffer;
        try {
          buffer = await context.decodeAudioData(data);
        } catch (error) {
          if (ownsLoad() && !sampleDecodeWarningShown) {
            sampleDecodeWarningShown = true;
            showWarning('An instrument sample could not be decoded. For Ogg Opus playback, try an updated browser. Synth instruments are still available.', 0);
          }
          throw error;
        }
        if (!ownsLoad()) return null;
        this.sampleBuffers.set(sampleUrl, buffer);
        return buffer;
      } catch (error) {
        console.error('[AudioEngine] Failed to load sample', sampleUrl, error);
        return null;
      } finally {
        if (!quiet) endAudioLoading();
        if (this.pendingSampleBuffers.get(sampleUrl) === loadPromise) {
          this.pendingSampleBuffers.delete(sampleUrl);
        }
      }
    });

    this.pendingSampleBuffers.set(sampleUrl, loadPromise);
    return loadPromise;
  }

  private async prefetchSampleUrls(sampleUrls: string[], batchSize: number = 6, quiet = false): Promise<void> {
    if (!this.context) {
      return;
    }
    for (let i = 0; i < sampleUrls.length; i += batchSize) {
      const batch = sampleUrls.slice(i, i + batchSize);
      await Promise.allSettled(batch.map((url) => this.ensureSampleLoaded(url, quiet)));
      if (i + batchSize < sampleUrls.length) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  async prefetchSamplesForEvents(events: NoteEvent[]): Promise<void> {
    await this.ensureReady();
    if (!this.context) {
      return;
    }
    const uniqueSamples = new Set<string>();
    for (const event of events) {
      const keySample = this.getSampleForNote(event.note.note, resolveInstrument(event.track.instrument)?.id ?? '');
      if (keySample) {
        uniqueSamples.add(keySample.sampleUrl);
      }
    }
    await this.prefetchSampleUrls(Array.from(uniqueSamples));
  }

  async prefetchSamplesForProject(project: Project): Promise<void> {
    const events = buildPlaybackEvents(project);
    await this.prefetchSamplesForEvents(events);
  }

  private async loadDrumSampleMap(): Promise<Map<number, DrumSample>> {
    const baseUrl = typeof window !== 'undefined' ? window.location.href : '';
    const drumMap = new Map<number, DrumSample>();

    for (const [midiNote, filename] of Object.entries(DRUM_SAMPLE_MAP)) {
      const noteNum = Number(midiNote);
      const encodedFilename = encodeURIComponent(filename);
      const sampleUrl = new URL(
        `${import.meta.env.BASE_URL ?? '/'}${DRUM_SAMPLES_BASE_PATH}${encodedFilename}`,
        baseUrl
      ).toString();
      
      drumMap.set(noteNum, {
        sampleUrl,
        midiNote: noteNum,
        type: 'drum' as const,
      });
    }

    return drumMap;
  }

  private async loadPianoKeyMap(): Promise<Map<number, PianoKeySample>> {
    const baseUrl = typeof window !== 'undefined' ? window.location.href : '';
    const sfzUrl = new URL(`${import.meta.env.BASE_URL ?? '/'}${PIANO_SFZ_PATH}`, baseUrl).toString();
    
    try {
      const response = await fetch(sfzUrl);
      if (!response.ok) {
        throw new Error(`Failed to fetch SFZ file: ${response.status} ${response.statusText}`);
      }
      const sfzText = await response.text();
      
      const regions = this.parseSfzRegions(sfzText);
      
      const sfzBase = new URL(sfzUrl, baseUrl);
      const keyMap = new Map<number, PianoKeySample>();

      for (const region of regions) {
        if (
          region.lokey === undefined ||
          region.hikey === undefined ||
          region.pitchKeycenter === undefined ||
          !region.sample
        ) {
          continue;
        }

        // IMPORTANT: SFZ sample filenames may contain '#' (e.g. F#1vH.flac, D#4vH.flac).
        // In URLs, '#' starts a fragment and is NOT sent to the server, causing 404s.
        // Encode each path segment so '#' becomes '%23' while preserving '/' separators.
        const encodedSamplePath = region.sample
          .split('/')
          .map((segment) => encodeURIComponent(segment))
          .join('/');
        const sampleUrl = new URL(encodedSamplePath, sfzBase).toString();
        for (let key = region.lokey; key <= region.hikey; key += 1) {
          keyMap.set(key, {
            sampleUrl,
            root: region.pitchKeycenter,
            type: 'piano' as const,
          });
        }
      }

      for (let key = PIANO_KEY_MIN; key <= PIANO_KEY_MAX; key += 1) {
        if (!keyMap.has(key)) {
          const nearest = this.findNearestKeySample(keyMap, key);
          if (nearest) {
            keyMap.set(key, nearest);
          }
        }
      }

      return keyMap;
    } catch (error) {
      console.error('[AudioEngine] Failed to load piano key map', error);
      throw error;
    }
  }

  private findNearestKeySample(map: Map<number, PianoKeySample>, key: number): PianoKeySample | null {
    let closest: PianoKeySample | null = null;
    let closestDistance = Number.POSITIVE_INFINITY;

    for (const [existingKey, sample] of map.entries()) {
      const distance = Math.abs(existingKey - key);
      if (distance < closestDistance) {
        closestDistance = distance;
        closest = sample;
      }
    }

    return closest;
  }

  private parseSfzRegions(sfzText: string): SfzRegion[] {
    const regions: SfzRegion[] = [];
    let current: SfzRegion | null = null;

    const lines = sfzText.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('//')) {
        continue;
      }

      if (line.startsWith('<') && line.endsWith('>')) {
        if (line === '<region>') {
          if (current) {
            regions.push(current);
          }
          current = {};
        }
        continue;
      }

      if (!current) {
        continue;
      }

      const [key, value] = line.split('=');
      if (!key || value === undefined) {
        continue;
      }

      const trimmedValue = value.trim();
      switch (key.trim()) {
        case 'lokey':
          current.lokey = Number(trimmedValue);
          break;
        case 'hikey':
          current.hikey = Number(trimmedValue);
          break;
        case 'pitch_keycenter':
          current.pitchKeycenter = Number(trimmedValue);
          break;
        case 'sample':
          current.sample = trimmedValue;
          break;
        default:
          break;
      }
    }

    if (current) {
      regions.push(current);
    }

    return regions;
  }

  /**
   * AudioEngine의 모든 리소스를 정리하고 해제합니다.
   * 
   * @returns Promise<void> - 비동기 리소스 해제 완료
   * 
   * @remarks
   * - 모든 활성 오디오 소스 중지
   * - 모든 오디오 노드 disconnect
   * - AudioContext 종료
   * - 상태 초기화
   * - 컴포넌트 언마운트 또는 페이지 전환 시 호출해야 합니다
   */
  dispose(): Promise<void> {
    const disposal = this.disposePromise ?? this.releaseResources().finally(() => {
      this.disposePromise = null;
    });
    this.disposePromise = disposal;
    return disposal;
  }

  private async releaseResources(): Promise<void> {
    // 1. 모든 활성 오디오 소스 중지
    this.invalidatePendingSampleRetries();
    const now = this.getCurrentTime();
    for (const voice of this.activeVoices) {
      if (voice.end > now) {
        for (const source of voice.sources) source.stop(now);
      }
      voice.interrupt.disconnect();
    }
    this.activeVoices.clear();
    this.activeNotesByPitchClass.clear();
    this.previewVoices.clear();
    this.previewRequestTokens.clear();
    this.pendingSampleBuffers.clear();

    // 2. 모든 트랙 노드 disconnect
    for (const trackId of this.trackNodes.keys()) this.disposeTrack(trackId);
    this.gatedTracks.clear();

    // 3. 마스터 노드 disconnect
    if (this.masterEffectChain) {
      try {
        this.masterEffectChain.dispose();
      } catch (error) {
        console.warn('[AudioEngine] Error disposing master effect chain:', error);
      }
    }
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch (error) {
        console.warn('[AudioEngine] Error disconnecting master gain:', error);
      }
    }
    this.masterPanner?.disconnect();
    this.masterPanner = null;
    if (this.masterSplitter) {
      try {
        this.masterSplitter.disconnect();
      } catch (error) {
        console.warn('[AudioEngine] Error disconnecting master splitter:', error);
      }
    }
    if (this.masterLeftAnalyser) {
      try {
        this.masterLeftAnalyser.disconnect();
      } catch (error) {
        console.warn('[AudioEngine] Error disconnecting master left analyser:', error);
      }
    }
    if (this.masterRightAnalyser) {
      try {
        this.masterRightAnalyser.disconnect();
      } catch (error) {
        console.warn('[AudioEngine] Error disconnecting master right analyser:', error);
      }
    }

    // 4. AudioContext 종료
    if (this.context) {
      detachOutputDevice(this.context);
      try {
        // AudioContext 상태 확인 후 종료
        if (this.context.state !== 'closed') {
          await this.context.close();
        }
      } catch (error) {
        console.warn('[AudioEngine] Error closing AudioContext:', error);
      }
    }

    // 5. 상태 초기화
    this.context = null;
    this.masterGain = null;
    this.masterEffectChain = null;
    this.pendingMasterEffects = null;
    this.masterLeftAnalyser = null;
    this.masterRightAnalyser = null;
    this.masterSplitter = null;
    this.masterLeftMeterData = null;
    this.masterRightMeterData = null;
    this.pianoKeyMap = null;
    this.drumSampleMap = null;
    this.sampleBuffers.clear();
    this.pendingSampleBuffers.clear();
    this.previewVoices.clear();
    this.previewRequestTokens.clear();
    // Requests that started during the close await belong to the disposed engine.
    this.stopGeneration += 1;
    this.readyPromise = null;
    this.appliedLatencyHintSeconds = null;
  }
}
