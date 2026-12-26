/**
 * 레벨 미터 바 계산 (LevelMeter 전용 순수 함수)
 *
 * - 바 20개, -60 dB ~ 0 dB를 amplitude 공간에서 균등 분할한 임계값
 * - 임계값·색상은 모듈 로드 시 한 번만 계산
 */

// Equal amplitude steps from -60 dB to full scale.
const getBarDbThreshold = (barIndex: number, totalBars: number): number => {
  const minAmplitude = 0.001;
  const normalizedIndex = barIndex / (totalBars - 1);
  const amplitude = minAmplitude + normalizedIndex * (1 - minAmplitude);
  return 20 * Math.log10(amplitude);
};

// 각 바의 색상을 결정 (dB 임계값 기반)
const getBarColor = (thresholdDb: number): string => {
  // 클리핑 수준(-1dB ~ 0dB)에서만 빨간색
  if (thresholdDb >= -1) return 'var(--meter-clip)'; // 빨강 (클리핑 직전)
  // 경고 구간
  if (thresholdDb >= -3) return 'var(--meter-hot)'; // 주황-빨강
  if (thresholdDb >= -6) return 'var(--meter-warn)'; // 주황 (경고)
  if (thresholdDb >= -12) return 'var(--meter-caution)'; // 노랑 (주의)
  // 안전 구간
  return 'var(--meter-safe)'; // 초록 (안전)
};

export const TOTAL_BARS = 20;
// 임계값과 색상은 고정이므로 한 번만 계산한다 (index 0 = 맨 아래 바, 오름차순)
export const BAR_THRESHOLDS_DB = Array.from({ length: TOTAL_BARS }, (_, barIndex) => getBarDbThreshold(barIndex, TOTAL_BARS));
export const BAR_COLORS = BAR_THRESHOLDS_DB.map(getBarColor);

/**
 * 현재 레벨(dB)에서 켜져야 하는 바 개수를 계산합니다.
 * 임계값이 아래에서 위로 오름차순이므로, 켜지는 바는 항상 맨 아래부터 연속됩니다.
 */
export const countActiveBars = (levelDb: number): number => {
  if (levelDb === -Infinity || Number.isNaN(levelDb)) {
    return 0;
  }
  let count = 0;
  while (count < TOTAL_BARS && levelDb >= BAR_THRESHOLDS_DB[count]) {
    count += 1;
  }
  return count;
};

export interface MeterLayout {
  /** 위치를 계산할 때의 화면 배율. 그릴 때도 이 값을 쓴다 */
  pixelRatio: number;
  /** 상자에서 캔버스까지의 거리(CSS px) */
  offsetX: number;
  offsetY: number;
  /** 캔버스의 CSS px 크기. 상자보다 조금 클 수 있다 */
  cssWidth: number;
  cssHeight: number;
  /** 캔버스의 장치 픽셀 크기 */
  width: number;
  height: number;
  /** 캔버스 안에서 바를 그리기 시작하는 위치(장치 px) */
  originX: number;
  originY: number;
  /** 바의 너비와 위치(CSS px). index 0 = 맨 아래 바 */
  barWidth: number;
  segments: { y: number; height: number }[];
}

// Chromium은 레이아웃 길이를 1/64px 단위로 맞춘다.
const LAYOUT_UNIT = 1 / 64;

/** CSS px 정수와 장치 px 정수가 함께 되는 가장 짧은 간격. 없으면 1. */
const pixelStep = (pixelRatio: number): number => {
  for (let step = 1; step <= 20; step += 1) {
    if (Math.abs(step * pixelRatio - Math.round(step * pixelRatio)) < 1e-6) return step;
  }
  return 1;
};

/**
 * 높이를 20개 바와 1px 간격으로 나눈 위치를 구합니다.
 * 브라우저가 flex 상자를 배치하는 것처럼 화면 기준의 가장자리를 CSS px 정수로 맞춘 뒤 화면 배율을 곱해야
 * DOM 상자와 같은 픽셀에 그려집니다.
 */
export const layoutMeter = (
  rect: { left: number; top: number; width: number; height: number },
  pixelRatio: number
): MeterLayout => {
  const left = Math.round(rect.left);
  const top = Math.round(rect.top);
  const right = Math.round(rect.left + rect.width);
  const bottom = Math.round(rect.top + rect.height);
  // 브라우저는 캔버스 상자도 CSS px 정수로 맞추므로, 장치 픽셀로도 정수인 경계까지 넓혀야 흐려지지 않는다.
  const step = pixelStep(pixelRatio);
  const boxLeft = Math.floor(left / step) * step;
  const boxTop = Math.floor(top / step) * step;
  const cssWidth = Math.ceil(right / step) * step - boxLeft;
  const cssHeight = Math.ceil(bottom / step) * step - boxTop;
  const gap = 1;
  const free = Math.max(0, rect.height - (TOTAL_BARS - 1) * gap);
  const barHeight = Math.round(free / TOTAL_BARS / LAYOUT_UNIT) * LAYOUT_UNIT;
  return {
    pixelRatio,
    offsetX: boxLeft - rect.left,
    offsetY: boxTop - rect.top,
    cssWidth,
    cssHeight,
    width: Math.round(cssWidth * pixelRatio),
    height: Math.round(cssHeight * pixelRatio),
    originX: (left - boxLeft) * pixelRatio,
    originY: (top - boxTop) * pixelRatio,
    barWidth: right - left,
    segments: Array.from({ length: TOTAL_BARS }, (_, index) => {
      // 단위를 맞추고 남거나 넘치는 길이는 `justify-content: flex-end`처럼 맨 위로 보낸다.
      const barTop = rect.top + rect.height - (index + 1) * barHeight - index * gap;
      const snapped = Math.round(barTop);
      return { y: snapped - top, height: Math.round(barTop + barHeight) - snapped };
    }),
  };
};
