/**
 * 오디오 조각의 예약입니다. 컨트롤러의 기준점과 반복 구간을 받아, 곧 울릴 부분을 짧게 잘라
 * 컨텍스트의 샘플 프레임에 맞춰 예약합니다. UI 시간은 읽지 않습니다.
 */
import { clipEnvelope, clipStartSeconds, CUT_FADE_SECONDS, joinContinuousClips } from '../../domain/audio/audioClips';
import type { AudioClip, Project, Track } from '../../types/project';
import { renderSlice, sourceRange } from './clipRender';
import type { LoopSpan, PlaybackAnchor } from './playbackTimeline';
import type { SoundBlocks } from './soundBlocks';

export const SLICE_SECONDS = 0.5;
/** 노트 lookahead보다 더 앞서 만드는 시간. 파일 읽기와 큰 출력 버퍼를 함께 감당합니다. */
export const READ_AHEAD_SECONDS = 1;
/** 재생 중 바뀐 조각이 새 모양으로 바뀌기까지의 여유 */
export const SWITCH_LEAD_SECONDS = 0.05;
/** 이보다 촉박한 조각은 건너뛰고 조금 뒤부터 만듭니다. */
const MIN_LEAD_SECONDS = 0.01;

export interface ClipVoice {
  /** `at`부터 짧게 줄여 끕니다. 아직 시작하지 않았으면 울리지 않습니다. */
  release(at: number): void;
}

export interface ClipOutput {
  readonly sampleRate: number;
  now(): number;
  play(track: Track, channels: Float32Array<ArrayBuffer>[], when: number): ClipVoice | null;
}

export interface ClipSchedule {
  project: Project;
  anchor: PlaybackAnchor;
  loop: LoopSpan | null;
  lookaheadSeconds: number;
}

/** 조각 하나가 반복 한 회차에서 차지하는 컨텍스트 프레임 범위 */
interface Segment {
  clip: AudioClip;
  track: Track;
  /** 조각의 0번 프레임 */
  origin: number;
  from: number;
  to: number;
}

interface Stream extends Segment {
  key: string;
  /** 다음에 예약할 프레임 */
  next: number;
  /** 중간에서 들어갈 때 짧게 키우기 시작한 프레임 */
  entry: number | null;
  voices: Array<{ voice: ClipVoice; until: number }>;
}

const clipKey = (clip: AudioClip) => [
  clip.id, clip.trackId, clip.soundId, clip.offsetSeconds.toFixed(6), clip.durationSeconds.toFixed(6), clip.gain,
  clip.fadeInSeconds, clip.fadeOutSeconds,
].join();

/** 지금부터 `horizon`까지에 걸치는 조각의 구간들 */
export function clipSegments(schedule: ClipSchedule, sampleRate: number, now: number, horizon: number): Segment[] {
  const { project, anchor, loop } = schedule;
  const clips = project.audioClips;
  if (!clips?.length) return [];
  const tracks = new Map(project.tracks.map(track => [track.id, track]));
  const base = anchor.audioTime - anchor.timelineTime;
  const length = loop ? loop.end - loop.start : 0;
  const passAt = (time: number) => !loop || time < base + loop.end ? 0 : Math.floor((time - base - loop.end) / length) + 1;
  // 회차 경계는 한 식으로 구해야 앞 회차의 끝과 다음 회차의 시작이 같은 프레임입니다.
  const boundary = (pass: number) => Math.round((base + loop!.end + (pass - 1) * length) * sampleRate);
  const nowFrame = Math.round(now * sampleRate);
  const horizonFrame = Math.round(horizon * sampleRate);
  const firstPass = passAt(now);
  const lastPass = passAt(horizon);
  const segments: Segment[] = [];
  for (const clip of joinContinuousClips(project, clips)) {
    const track = tracks.get(clip.trackId);
    if (!track) continue;
    const start = clipStartSeconds(project, clip);
    const frames = Math.round(clip.durationSeconds * sampleRate);
    for (let pass = firstPass; pass <= lastPass; pass++) {
      const origin = Math.round((base + start + pass * length) * sampleRate);
      const from = pass > 0 ? Math.max(origin, boundary(pass)) : origin;
      const to = loop ? Math.min(origin + frames, boundary(pass + 1)) : origin + frames;
      if (to > from && from < horizonFrame && to > nowFrame) segments.push({ clip, track, origin, from, to });
    }
  }
  return segments;
}

export class AudioClipPlayer {
  private streams: Stream[] = [];
  private schedule: ClipSchedule | null = null;

  private readonly output: () => ClipOutput | null;
  private readonly sounds: SoundBlocks;

  constructor(output: () => ClipOutput | null, sounds: SoundBlocks) {
    this.output = output;
    this.sounds = sounds;
    sounds.onLoad(() => this.pump());
  }

  /** 재생을 시작하기 전에 첫 부분을 읽어 둡니다. */
  async prime(project: Project, time: number): Promise<void> {
    const output = this.output();
    if (!output || !project.audioClips?.length) return;
    // 읽기는 형식 확인 뒤에 블록을 읽으므로 두 번 요청합니다.
    for (let round = 0; round < 2; round++) {
      for (const clip of project.audioClips) {
        const into = time - clipStartSeconds(project, clip);
        if (into >= clip.durationSeconds || into < -SLICE_SECONDS * 2) continue;
        const data = this.sounds.describe(clip.soundId);
        if (!data) continue;
        const rate = data.format.sampleRate;
        const from = Math.floor((clip.offsetSeconds + Math.max(0, into)) * rate);
        this.sounds.read(clip.soundId, from, from + Math.ceil(rate * (SLICE_SECONDS * 2)));
      }
      await this.sounds.settled();
    }
  }

  /** 지금 상태에 맞춰 예약을 고치고 이어 갑니다. 같은 상태로 여러 번 불러도 됩니다. */
  update(schedule: ClipSchedule): void {
    this.schedule = schedule;
    const output = this.output();
    if (!output) return;
    const { sampleRate } = output;
    const now = output.now();
    const wanted = clipSegments(schedule, sampleRate, now, this.horizon(schedule, now));
    const remaining = new Set(this.streams);
    const streams: Stream[] = [];
    const switchFrame = Math.round(Math.max(now + SWITCH_LEAD_SECONDS, schedule.anchor.audioTime) * sampleRate);
    for (const segment of wanted) {
      const key = clipKey(segment.clip);
      const same = [...remaining].find(stream => stream.key === key && Math.abs(stream.origin - segment.origin) <= 1
        && Math.abs(stream.from - segment.from) <= 1 && Math.abs(stream.to - segment.to) <= 1);
      if (same) {
        remaining.delete(same);
        same.track = segment.track;
        streams.push(same);
        continue;
      }
      // 시작 전이면 기준점에서, 재생 중에 나타난 조각이면 조금 뒤에서 들어갑니다.
      const earliest = Math.round(Math.max(now + MIN_LEAD_SECONDS, schedule.anchor.audioTime) * sampleRate);
      const next = segment.from >= earliest ? segment.from : Math.max(earliest, this.streams.length ? switchFrame : 0);
      streams.push({ ...segment, key, next, entry: next > segment.origin ? next : null, voices: [] });
    }
    for (const stale of remaining) this.release(stale, switchFrame / sampleRate);
    this.streams = streams;
    this.pump();
  }

  /** 예약을 모두 잊습니다. 울리는 소리를 멈추는 것은 엔진의 stopAll이 합니다. */
  reset(): void {
    this.streams = [];
    this.schedule = null;
  }

  private horizon(schedule: ClipSchedule, now: number): number {
    return now + schedule.lookaheadSeconds + READ_AHEAD_SECONDS;
  }

  private release(stream: Stream, at: number): void {
    for (const { voice, until } of stream.voices) if (until > at) voice.release(at);
    stream.voices = [];
  }

  private pump(): void {
    const output = this.output();
    if (!output || !this.schedule) return;
    const { sampleRate } = output;
    const now = output.now();
    const horizon = Math.round(this.horizon(this.schedule, now) * sampleRate);
    const slice = Math.round(SLICE_SECONDS * sampleRate);
    const fade = Math.round(CUT_FADE_SECONDS * sampleRate);
    for (const stream of this.streams) {
      stream.voices = stream.voices.filter(entry => entry.until > now);
      while (stream.next < Math.min(stream.to, horizon)) {
        if (stream.next < Math.round((now + MIN_LEAD_SECONDS / 2) * sampleRate)) {
          // 늦었으면 지나간 부분을 버립니다. 건너뛴 자리도 짧게 키워 딱 소리를 막습니다.
          stream.next = Math.round((now + SWITCH_LEAD_SECONDS) * sampleRate);
          stream.entry = stream.next;
          continue;
        }
        const data = this.sounds.describe(stream.clip.soundId);
        if (!data) break;
        const { clip, origin, entry } = stream;
        const request = {
          first: stream.next - origin,
          count: Math.min(slice, stream.to - stream.next),
          offsetFrames: clip.offsetSeconds * data.format.sampleRate,
          sourceRate: data.format.sampleRate,
          outputRate: sampleRate,
        };
        const range = sourceRange(request);
        const source = this.sounds.read(clip.soundId, range.from, range.to);
        if (!source) break;
        const envelope = clipEnvelope(clip, (stream.to - origin) / sampleRate);
        const channels = renderSlice(source, range.from, request, frame => {
          const value = envelope(frame / sampleRate);
          const since = entry === null ? fade : frame + origin - entry;
          return since < fade ? value * since / fade : value;
        });
        const voice = output.play(stream.track, channels, stream.next / sampleRate);
        stream.next += request.count;
        if (voice) stream.voices.push({ voice, until: stream.next / sampleRate });
      }
    }
  }
}
