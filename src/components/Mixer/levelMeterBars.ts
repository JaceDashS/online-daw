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
