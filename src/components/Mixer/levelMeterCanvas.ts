/**
 * レベルメーターの描画
 *
 * 미터 하나는 캔버스 하나이고, 켜진 바 개수가 바뀌면 달라진 바만 다시 칠한다.
 * 관찰자는 모든 미터가 함께 써서, 크기를 모두 읽은 뒤에 쓰므로 레이아웃을 한 번만 계산한다.
 */

import { BAR_COLORS, TOTAL_BARS, layoutMeter, type MeterLayout } from './levelMeterBars';

export interface MeterPainter {
  setCount(count: number): void;
  dispose(): void;
}

interface Meter {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  layout: MeterLayout | null;
  count: number;
  /** 지금 캔버스에 그려진 개수. null이면 전부 다시 그린다. */
  drawn: number | null;
  visible: boolean;
}

// 화면 밖으로 조금 벗어난 채널(두 칸)은 계속 그려, 스크롤해 들어올 때 옛 값이 보이지 않게 한다.
const VISIBLE_MARGIN = '0px 120px';
const OFF_COLOR = 'var(--meter-off)';

const meters = new Map<Element, Meter>();
let resizeObserver: ResizeObserver | null = null;
let themeObserver: MutationObserver | null = null;
let ratioQuery: MediaQueryList | null = null;
const viewportObservers = new Map<Element | null, { observer: IntersectionObserver; size: number }>();
let palette: Map<string, string> | null = null;

/** 캔버스는 CSS 변수를 해석하지 못하므로 테마마다 한 번 읽어 둔다. */
const resolveColor = (color: string): string => {
  if (!palette) {
    const style = getComputedStyle(document.documentElement);
    palette = new Map([OFF_COLOR, ...BAR_COLORS].map((value) => [value, style.getPropertyValue(value.slice(4, -1)).trim()]));
  }
  return palette.get(color)!;
};

const draw = (meter: Meter): void => {
  const { context, layout, count, drawn, visible } = meter;
  if (!layout || !visible || drawn === count) return;
  const ratio = layout.pixelRatio;
  // 배율이 1보다 작으면 간격이 장치 픽셀보다 좁아 이웃한 바의 가장자리가 겹치므로 전부 다시 그린다.
  const full = drawn === null || ratio < 1;
  const from = full ? 0 : Math.min(drawn, count);
  const to = full ? TOTAL_BARS : Math.max(drawn, count);
  if (full) {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, layout.width, layout.height);
  }
  for (let index = from; index < to; index += 1) {
    const { y, height } = layout.segments[index];
    if (!full) {
      // 가장자리의 반투명 픽셀까지 지우도록 장치 픽셀 경계로 넓힌다.
      const start = Math.floor(layout.originY + y * ratio);
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, start, layout.width, Math.ceil(layout.originY + (y + height) * ratio) - start);
    }
    context.setTransform(ratio, 0, 0, ratio, layout.originX, layout.originY);
    context.fillStyle = resolveColor(index < count ? BAR_COLORS[index] : OFF_COLOR);
    context.beginPath();
    context.roundRect(0, y, layout.barWidth, height, 1);
    context.fill();
  }
  meter.drawn = count;
  meter.canvas.dataset.bars = String(count);
};

const redraw = (meter: Meter): void => {
  meter.drawn = null;
  draw(meter);
};

/** 모든 상자를 읽은 뒤에 쓴다. 위치와 크기가 그대로인 캔버스는 건드리지 않는다. */
const measure = (hosts: Iterable<Element>): void => {
  const pixelRatio = window.devicePixelRatio;
  const measured = Array.from(hosts).flatMap((host) => {
    const meter = meters.get(host);
    return meter ? [{ meter, layout: layoutMeter(host.getBoundingClientRect(), pixelRatio) }] : [];
  });
  for (const { meter, layout } of measured) {
    if (JSON.stringify(layout) === JSON.stringify(meter.layout)) continue;
    const { canvas } = meter;
    meter.layout = layout;
    canvas.width = layout.width;
    canvas.height = layout.height;
    canvas.style.width = `${layout.cssWidth}px`;
    canvas.style.height = `${layout.cssHeight}px`;
    canvas.style.left = `${layout.offsetX}px`;
    canvas.style.top = `${layout.offsetY}px`;
    redraw(meter);
  }
};

const handleResize = (entries: ResizeObserverEntry[]): void => measure(entries.map(({ target }) => target));

// 배율만 바뀌면 상자의 CSS 크기가 그대로라 크기 관찰자가 알리지 않는다.
// 미디어 쿼리는 지금 배율 하나만 감시하므로 바뀔 때마다 새 값으로 다시 건다.
const watchRatio = (): void => {
  ratioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  ratioQuery.addEventListener('change', handleRatioChange, { once: true });
};

const handleRatioChange = (): void => {
  watchRatio();
  measure(meters.keys());
};

// 배율이 정수가 아니면 스크롤한 거리에 따라 캔버스가 장치 픽셀에서 어긋나 흐려지므로, 멈춘 뒤 다시 맞춘다.
const handleScrollEnd = (): void => {
  if (!Number.isInteger(window.devicePixelRatio)) measure(meters.keys());
};

const handleIntersection = (entries: IntersectionObserverEntry[]): void => {
  for (const entry of entries) {
    const meter = meters.get(entry.target);
    if (!meter) continue;
    meter.visible = entry.isIntersecting;
    draw(meter);
  }
};

const handleThemeChange = (): void => {
  palette = null;
  // 화면 밖의 미터는 옛 색이 남지 않도록 다시 보일 때 전부 그린다.
  meters.forEach(redraw);
};

/**
 * 캔버스의 부모 상자에 맞춰 레벨 미터를 그립니다.
 *
 * @param canvas - 부모 상자를 채울 캔버스
 * @param initialCount - 처음에 켤 바 개수
 */
export const createMeterPainter = (canvas: HTMLCanvasElement, initialCount: number): MeterPainter => {
  const host = canvas.parentElement!;
  const context = canvas.getContext('2d')!;
  const meter: Meter = { canvas, context, layout: null, count: initialCount, drawn: null, visible: true };
  meters.set(host, meter);
  canvas.dataset.bars = String(initialCount);

  const root = host.closest('[data-meter-viewport]');
  let viewport = viewportObservers.get(root);
  if (!viewport) {
    viewport = { observer: new IntersectionObserver(handleIntersection, { root, rootMargin: VISIBLE_MARGIN }), size: 0 };
    viewportObservers.set(root, viewport);
    root?.addEventListener('scrollend', handleScrollEnd);
  }
  viewport.size += 1;
  viewport.observer.observe(host);

  resizeObserver ??= new ResizeObserver(handleResize);
  resizeObserver.observe(host);
  if (!ratioQuery) watchRatio();
  if (!themeObserver) {
    themeObserver = new MutationObserver(handleThemeChange);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  // 브라우저가 그래픽 자원을 되찾아 가면 내용이 지워진다.
  const restore = () => redraw(meter);
  canvas.addEventListener('contextrestored', restore);

  return {
    setCount(count) {
      meter.count = count;
      draw(meter);
    },
    dispose() {
      canvas.removeEventListener('contextrestored', restore);
      meters.delete(host);
      resizeObserver?.unobserve(host);
      viewport.observer.unobserve(host);
      viewport.size -= 1;
      if (viewport.size === 0) {
        viewport.observer.disconnect();
        viewportObservers.delete(root);
        root?.removeEventListener('scrollend', handleScrollEnd);
      }
      if (meters.size === 0) {
        resizeObserver?.disconnect();
        themeObserver?.disconnect();
        ratioQuery?.removeEventListener('change', handleRatioChange);
        ratioQuery = null;
        resizeObserver = null;
        themeObserver = null;
        palette = null;
      }
    },
  };
};
