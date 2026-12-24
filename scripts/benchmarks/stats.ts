export type Metrics = Record<string, number | null>;

/** `__bench.end()`가 돌려주는 한 구간의 원자료 */
export interface WindowData {
  name: string;
  from: number;
  to: number;
  frames: number[];
  /** 예정 시작에서 예약 시점의 AudioContext 시각을 뺀 값. 음수면 늦었다 */
  leads: number[];
  /** 타임라인 0의 오디오 시각 */
  anchor: number | null;
  /** 샘플 음의 예정 시작(오디오 시각) */
  sampledStarts: number[];
  startedAt: number[];
  renders: number[];
  timerGaps: number[];
  visibility: string[];
  longTasks: number[];
  peakActive: number;
}

export function percentile(values: number[], ratio: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * ratio;
  const low = Math.floor(position);
  return sorted[low] + (sorted[Math.ceil(position)] - sorted[low]) * (position - low);
}

export const median = (values: number[]): number | null => percentile(values, 0.5);

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const max = (values: number[]) => values.reduce<number | null>((top, value) => top === null || value > top ? value : top, null);
const round = (value: number | null) => value === null ? null : Math.round(value * 100) / 100;

/** 화면 주기보다 늦게 도착한 프레임이 건너뛴 화면 갱신 수 */
export function droppedFrames(frames: number[], refreshMs: number): number {
  return sum(frames.map((frame) => Math.max(0, Math.round(frame / refreshMs) - 1)));
}

/**
 * 예약 범위 안에서 만들어졌어야 하는데 아예 만들어지지 않은 샘플 음의 수.
 * `onsets`는 타임라인 0부터의 초 단위 시작 시각을 정렬한 것이다.
 */
export function droppedNotes(starts: number[], anchor: number, onsets: number[]): number {
  if (starts.length === 0) return 0;
  const from = starts.reduce((low, value) => Math.min(low, value)) - anchor - 0.001;
  const to = starts.reduce((top, value) => Math.max(top, value)) - anchor + 0.001;
  const expected = onsets.filter((onset) => onset >= from && onset <= to).length;
  return Math.max(0, expected - starts.length);
}

export function summarizeWindow(data: WindowData, refreshMs: number, onsets?: number[]): Metrics {
  // 1ms 안쪽의 차이는 부동소수점 오차로 본다.
  const late = data.leads.filter((lead) => lead < -1);
  const gaps = data.startedAt.slice(1).map((time, index) => time - data.startedAt[index]);
  const metrics: Metrics = {
    seconds: (data.to - data.from) / 1000,
    frames: data.frames.length,
    frameMedianMs: median(data.frames),
    frameP95Ms: percentile(data.frames, 0.95),
    frameMaxMs: max(data.frames),
    droppedFrames: droppedFrames(data.frames, refreshMs),
    longTasks: data.longTasks.length,
    longTaskTotalMs: sum(data.longTasks),
    longTaskMaxMs: max(data.longTasks),
    reactCommits: data.renders.length,
    reactRenderTotalMs: sum(data.renders),
    reactRenderP95Ms: percentile(data.renders, 0.95),
    reactRenderMaxMs: max(data.renders),
    scheduledSources: data.leads.length,
    lateSources: late.length,
    maxLatenessMs: late.length ? -Math.min(...late) : 0,
    droppedSampledNotes: onsets && data.anchor !== null ? droppedNotes(data.sampledStarts, data.anchor, onsets) : null,
    leadMedianMs: median(data.leads),
    leadP5Ms: percentile(data.leads, 0.05),
    peakActiveSources: data.peakActive,
    maxScheduleGapMs: max(gaps),
    maxTimerGapMs: max(data.timerGaps),
  };
  return Object.fromEntries(Object.entries(metrics)
    .filter(([key, value]) => key !== 'droppedSampledNotes' || value !== null)
    .map(([key, value]) => [key, round(value)]));
}

/**
 * 장시간 실행의 표본 하나를 이루는 구간들을 합친다. 다시 재생할 때 울리던 음은 중간부터 시작해
 * 늦은 음원으로 세어지므로, 일시정지 구간의 지연은 `resume*`로 따로 둔다.
 */
export function summarizeSession(steady: WindowData[], resumes: WindowData[], refreshMs: number): Metrics {
  const all = [...steady, ...resumes].sort((a, b) => a.from - b.from);
  const joined: WindowData = {
    name: 'session',
    from: all[0].from,
    to: all.at(-1)!.to,
    frames: all.flatMap((part) => part.frames),
    leads: all.flatMap((part) => part.leads),
    anchor: null,
    sampledStarts: [],
    startedAt: all.flatMap((part) => part.startedAt),
    renders: all.flatMap((part) => part.renders),
    timerGaps: all.flatMap((part) => part.timerGaps),
    visibility: all.flatMap((part) => part.visibility),
    longTasks: all.flatMap((part) => part.longTasks),
    peakActive: Math.max(...all.map((part) => part.peakActive)),
  };
  const parts = (windows: WindowData[]) => windows.map((part) => summarizeWindow(part, refreshMs));
  const total = (values: Metrics[], key: string) => values.reduce((sum_, value) => sum_ + (value[key] ?? 0), 0);
  const top = (values: Metrics[], key: string) => Math.max(0, ...values.map((value) => value[key] ?? 0));
  const [steadyParts, resumeParts] = [parts(steady), parts(resumes)];
  return {
    ...summarizeWindow(joined, refreshMs),
    lateSources: total(steadyParts, 'lateSources'),
    maxLatenessMs: top(steadyParts, 'maxLatenessMs'),
    // 일시정지 동안의 빈 시간은 예약 간격으로 세지 않는다.
    maxScheduleGapMs: top(steadyParts, 'maxScheduleGapMs'),
    resumeLateSources: total(resumeParts, 'lateSources'),
    resumeMaxLatenessMs: top(resumeParts, 'maxLatenessMs'),
  };
}

export function prefixed(prefix: string, metrics: Metrics): Metrics {
  return Object.fromEntries(Object.entries(metrics).map(([key, value]) => [`${prefix}.${key}`, value]));
}

export interface Aggregate {
  median: number | null;
  min: number | null;
  max: number | null;
}

/** 반복 실행 결과를 지표마다 중앙값과 범위로 모은다. */
export function aggregate(runs: Metrics[]): Record<string, Aggregate> {
  const keys = [...new Set(runs.flatMap((run) => Object.keys(run)))];
  return Object.fromEntries(keys.map((key) => {
    const values = runs.map((run) => run[key]).filter((value): value is number => typeof value === 'number');
    return [key, {
      median: round(median(values)),
      min: values.length ? Math.min(...values) : null,
      max: max(values),
    }];
  }));
}

/** `90`, `90s`, `5m`, `3h` 형태의 시간을 초로 바꾼다. */
export function parseDuration(text: string): number {
  const match = /^(\d+(?:\.\d+)?)(s|m|h)?$/.exec(text.trim());
  if (!match) throw new Error(`Invalid duration: ${text}`);
  return Number(match[1]) * { s: 1, m: 60, h: 3600 }[match[2] as 's' | 'm' | 'h' ?? 's'];
}
