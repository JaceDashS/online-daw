import { expect, type Page } from '@playwright/test';
import { importQaProject, test } from './fixtures/sequencer';

const MINIMUM_CONTRAST = 4.5;

interface ContrastReport {
  checked: string[];
  failures: string[];
}

// 보이는 글자와 아이콘 버튼의 색을 실제 배경색과 비교한다.
// 제외: 비활성 컨트롤, 의도적으로 opacity가 1보다 작은 요소, 클립 위의 글자
async function auditContrast(page: Page): Promise<ContrastReport> {
  return page.evaluate((minimum) => {
    type Rgba = [number, number, number, number];
    const parse = (value: string): Rgba => {
      const numbers = (value.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
      if (value.startsWith('color(srgb')) {
        return [numbers[0] * 255, numbers[1] * 255, numbers[2] * 255, numbers[3] ?? 1];
      }
      if (!value.startsWith('rgb')) throw new Error(`Unsupported color: ${value}`);
      return [numbers[0], numbers[1], numbers[2], numbers[3] ?? 1];
    };
    const over = (top: Rgba, bottom: Rgba): Rgba => [
      ...[0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])),
      1,
    ] as Rgba;
    const luminance = (color: Rgba) => {
      const [r, g, b] = color.slice(0, 3).map((channel) => {
        const c = channel / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const backgroundOf = (element: Element): Rgba => {
      const layers: Rgba[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        const color = parse(getComputedStyle(node).backgroundColor);
        if (color[3] > 0) layers.push(color);
        if (color[3] === 1) break;
      }
      return layers.reduceRight((below, layer) => over(layer, below), [255, 255, 255, 1] as Rgba);
    };
    const isExempt = (element: Element) => {
      if (element.closest(':disabled, [aria-disabled="true"], [data-part-id]')) return true;
      for (let node: Element | null = element; node; node = node.parentElement) {
        if (Number(getComputedStyle(node).opacity) < 1) return true;
      }
      return false;
    };
    const isVisible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === 'visible';
    };

    const report: ContrastReport = { checked: [], failures: [] };
    const check = (element: Element, color: string, label: string) => {
      const background = backgroundOf(element);
      const foreground = over(parse(color), background);
      const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
      const ratio = (light + 0.05) / (dark + 0.05);
      report.checked.push(label);
      if (ratio < minimum) {
        report.failures.push(
          `"${label}" <${element.tagName.toLowerCase()} class="${element.getAttribute('class') ?? ''}"> `
          + `${color} on rgb(${background.slice(0, 3).map(Math.round).join(', ')}) = ${ratio.toFixed(2)}`,
        );
      }
    };

    for (const element of document.body.querySelectorAll('*')) {
      if (element instanceof SVGElement || element instanceof HTMLOptionElement) continue;
      if (!isVisible(element) || isExempt(element)) continue;
      let text = [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent?.trim() ?? '')
        .join('');
      if (element instanceof HTMLSelectElement) text = element.selectedOptions[0]?.text ?? '';
      else if (element instanceof HTMLTextAreaElement) text = element.value || element.placeholder;
      else if (element instanceof HTMLInputElement && ['text', 'number', 'search', 'email'].includes(element.type)) {
        text = element.value || element.placeholder;
      }
      if (text) check(element, getComputedStyle(element).color, text);

      if (element instanceof HTMLButtonElement) {
        for (const shape of element.querySelectorAll('svg path, svg circle, svg rect, svg line, svg polygon, svg polyline')) {
          if (!isVisible(shape.closest('svg')!) || isExempt(shape)) continue;
          const style = getComputedStyle(shape);
          for (const paint of new Set([style.fill, style.stroke])) {
            if (paint !== 'none') check(element, paint, `icon: ${element.title || element.ariaLabel || text}`);
          }
        }
      }
    }
    return report;
  }, MINIMUM_CONTRAST);
}

async function expectReadable(page: Page, ...mustInclude: string[]): Promise<void> {
  // hover와 테마 전환의 transition이 끝날 때까지 다시 확인한다
  await expect(async () => {
    const report = await auditContrast(page);
    expect(report.checked).toEqual(expect.arrayContaining(mustInclude));
    expect(report.failures).toEqual([]);
  }).toPass({ timeout: 5_000 });
}

async function openInLightTheme(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('theme', 'light'));
  await importQaProject(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
}

async function showPanels(page: Page): Promise<void> {
  for (const title of ['Show Track List', 'Show Inspector', 'Show Mixer']) {
    const toggle = page.getByTitle(title, { exact: true });
    if (await toggle.isVisible()) await toggle.click();
  }
}

// EQ 카드 하나와 Reverb 카드 하나를 만든다.
// 트랙을 고른 직후의 첫 추가는 화면에 나타나지 않을 수 있어 카드가 보일 때까지 누른다.
async function addEffectCards(page: Page): Promise<void> {
  const add = page.getByTitle('Add Effect', { exact: true });
  const types = page.locator('select').filter({ has: page.locator('option[value="reverb"]') });
  for (const count of [1, 2]) {
    await expect(async () => {
      if (await types.count() < count) await add.click();
      await expect(types.nth(count - 1)).toBeVisible({ timeout: 500 });
    }).toPass();
  }
  await types.nth(1).selectOption('reverb');
}

test('keeps the main screen readable in the light theme', async ({ page }) => {
  await openInLightTheme(page);
  await showPanels(page);
  await page.locator('[data-track-id]').first().getByText('QA Piano', { exact: true }).click();
  await addEffectCards(page);
  await expectReadable(page, 'QA Piano', 'BPM', 'Inspector', 'Feedback', 'Low', 'Room');
});

test('keeps the MIDI editor readable in the light theme', async ({ page }) => {
  await openInLightTheme(page);
  await page.locator('[data-part-id="qa-short-1"]').dblclick();
  await expect(page.locator('[data-note-pitch]')).toHaveCount(2);
  await expectReadable(page, 'C4', 'C#');
});

test('keeps the focused BPM input readable in the light theme', async ({ page }) => {
  await openInLightTheme(page);
  const bpm = page.getByText('BPM', { exact: true }).locator('..').locator('input');
  await bpm.click();
  await expect(bpm).toBeFocused();
  await expect(bpm).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expectReadable(page, await bpm.inputValue());
});

test('switches the theme and keeps it after a reload', async ({ page }) => {
  await page.goto('/');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await page.getByTitle('Switch to light mode', { exact: true }).click();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.getByTitle('Switch to dark mode', { exact: true }).click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(43, 43, 43)');
});

test('keeps the File menu readable in the light theme', async ({ page }) => {
  await openInLightTheme(page);
  await page.getByTitle('File operations', { exact: true }).hover();
  await expect(page.getByTitle('Load MIDI file', { exact: true })).toBeVisible();
  await expectReadable(page);
});

test('keeps the Collaboration menu readable in the light theme', async ({ page }) => {
  await openInLightTheme(page);
  await page.getByTitle('Collaboration', { exact: true }).hover();
  await expect(page.getByTitle('Join an existing session', { exact: true })).toBeVisible();
  await expectReadable(page);
});

test('keeps the Feedback dialog readable in the light theme', async ({ page }) => {
  await openInLightTheme(page);
  await page.getByTitle('Send feedback', { exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectReadable(page);
});
