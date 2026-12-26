/**
 * 조각의 출력 샘플을 만듭니다. 출력 위치 n의 값은 n만으로 정해지므로, 어디에서 잘라 만들어도
 * 이어 붙인 결과는 한 번에 만든 것과 같습니다. 파일과 컨텍스트의 샘플레이트가 달라도 이음매가 없습니다.
 */

/** 창을 씌운 sinc의 0 교차 수. 한쪽에 8개씩 씁니다. */
const ZERO_CROSSINGS = 8;
const STEPS = 512;
let table: Float32Array | null = null;

function sincTable(): Float32Array {
  if (table) return table;
  table = new Float32Array(ZERO_CROSSINGS * STEPS + 2);
  for (let i = 0; i <= ZERO_CROSSINGS * STEPS; i++) {
    const x = i / STEPS;
    const window = 0.5 + 0.5 * Math.cos(Math.PI * x / ZERO_CROSSINGS);
    table[i] = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x) * window;
  }
  return table;
}

export interface SliceRequest {
  /** 첫 출력 프레임. 조각의 시작이 0입니다. */
  first: number;
  count: number;
  /** 조각이 시작하는 파일 위치(파일 프레임) */
  offsetFrames: number;
  sourceRate: number;
  outputRate: number;
}

const filterReach = (sourceRate: number, outputRate: number) =>
  Math.ceil(ZERO_CROSSINGS * Math.max(1, sourceRate / outputRate)) + 1;

/** 이 출력 구간을 만드는 데 필요한 파일 프레임 범위 [from, to) */
export function sourceRange(request: SliceRequest): { from: number; to: number } {
  const { first, count, offsetFrames, sourceRate, outputRate } = request;
  const reach = filterReach(sourceRate, outputRate);
  return {
    from: Math.floor(offsetFrames + first * sourceRate / outputRate) - reach,
    to: Math.ceil(offsetFrames + (first + count) * sourceRate / outputRate) + reach,
  };
}

/**
 * `source`는 파일의 `sourceFrom` 프레임부터 읽은 채널 데이터입니다. 범위 밖은 0으로 봅니다.
 * `gain`은 출력 프레임마다의 음량입니다.
 */
export function renderSlice(
  source: readonly Float32Array[], sourceFrom: number, request: SliceRequest, gain: (frame: number) => number,
): Float32Array<ArrayBuffer>[] {
  const { first, count, offsetFrames, sourceRate, outputRate } = request;
  const same = sourceRate === outputRate && Math.abs(offsetFrames - Math.round(offsetFrames)) < 1e-4;
  // 낮은 샘플레이트로 바꿀 때는 차단 주파수도 함께 낮춥니다.
  const cutoff = Math.min(1, outputRate / sourceRate);
  const reach = ZERO_CROSSINGS / cutoff;
  const kernel = sincTable();
  const out = source.map(() => new Float32Array(count));
  for (let i = 0; i < count; i++) {
    const frame = first + i;
    const level = gain(frame);
    if (level === 0) continue;
    if (same) {
      const at = Math.round(offsetFrames) + frame - sourceFrom;
      for (let c = 0; c < source.length; c++) out[c][i] = (source[c][at] ?? 0) * level;
      continue;
    }
    const position = offsetFrames + frame * sourceRate / outputRate - sourceFrom;
    const from = Math.ceil(position - reach);
    const to = Math.floor(position + reach);
    for (let c = 0; c < source.length; c++) {
      const data = source[c];
      let sum = 0;
      for (let at = from; at <= to; at++) {
        const x = Math.abs(position - at) * cutoff * STEPS;
        const step = x | 0;
        const weight = kernel[step] + (kernel[step + 1] - kernel[step]) * (x - step);
        sum += (data[at] ?? 0) * weight;
      }
      out[c][i] = sum * cutoff * level;
    }
  }
  return out;
}
