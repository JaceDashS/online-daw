/**
 * 컴포넌트 CSS 모듈의 색 검사
 *
 * 테마에 따라 달라지는 색은 src/styles/theme.css의 토큰만 사용한다.
 * 아래 허용 목록은 두 테마에서 똑같이 보여야 하는 색이다.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE_ROOT = 'src';

// どのセレクタでも許可する半透明のアクセント色
const SHARED_TINTS = [
  'rgba(122, 170, 122, 0.1)',
  'rgba(122, 170, 122, 0.3)',
  'rgba(122, 170, 122, 0.5)',
  'rgba(122, 154, 170, 0.1)',
  'rgba(74, 158, 255, 0.1)',
  'rgba(255, 77, 77, 0.1)',
  'rgba(255, 77, 77, 0.2)',
  'rgba(255, 77, 79, 0.12)',
  'rgba(255, 77, 79, 0.35)',
  'rgba(82, 196, 26, 0.12)',
  'rgba(82, 196, 26, 0.35)',
];

// ファイルごとの許可: [セレクタの正規表現, 色]。box-shadow の影は別扱い。
const ALLOWED: Record<string, Array<[RegExp, string[]]>> = {
  // 클립, 클립 노트, 로케이터, 분할 미리보기는 콘텐츠·신호 색이다
  'components/EventDisplay/EventDisplay.module.css': [
    [/^\.clip(:hover|\.clipSelected|Content|Preview|Note)?$/, ['#4a7a4a', '#6aaa6a', '#5a8a5a', '#3a5a3a', '#ffffff', 'rgba(74, 122, 74, 0.5)', '#4a9eff', '#2d6bc7']],
    [/^\.splitPreviewLine$/, ['#ff4444']],
    [/^\.selectionRect$/, ['rgba(74, 154, 255, 0.2)', '#4a9eff']],
    [/LocatorLine/, ['#4a9eff']],
    [/^\.midiEditorLoadingOverlay$/, ['rgba(0, 0, 0, 0.7)']],
  ],
  'components/EventDisplay/MeasureRuler.module.css': [
    [/^\.playheadRecording$/, ['#ff4444']],
    [/Locator(Handle|Line)$/, ['#4a9eff']],
  ],
  'components/Floating/FeedbackModal.module.css': [[/^\.backdrop$/, ['rgba(0, 0, 0, 0.55)']]],
  // 피아노 건반, 노트, 벨로시티, 서스테인은 두 테마에서 같은 색을 쓴다
  'components/MidiEditor/MidiEditor.module.css': [
    [/^\.midiEditorOverlay$/, ['rgba(0, 0, 0, 0.7)']],
    [/^\.pianoKey(White|Black)/, ['#ffffff', '#ccc', '#e0e0e0', '#b0b0b0', '#d0d0d0', '#1a1a1a', '#333', '#3a3a3a', '#5a5a5a', '#4a4a4a', '#000000', 'rgba(255, 255, 255, 0.87)']],
    [/^\.midiNote/, ['#4a9eff', '#6bb0ff', '#2a6ecc', '#3a7edc', '#4a8eec', '#2a5a9e', '#3a6aae', '#1a3a6e', '#2a4a7e', 'rgba(74, 158, 255, 0.5)', 'rgba(42, 110, 204, 0.5)']],
    [/^\.selectionRect$/, ['rgba(100, 150, 255, 0.2)', 'rgba(100, 150, 255, 0.8)']],
    [/^\.velocityBar/, ['rgba(107, 176, 255, 0.9)', 'rgba(42, 90, 158, 0.9)', 'rgba(58, 106, 174, 1)', 'rgba(255, 165, 0, 0.9)', 'rgba(255, 140, 0, 1)', 'rgba(58, 106, 174, 0.95)']],
    [/^\.sustain/, ['rgba(255, 158, 74, 0.35)', 'rgba(255, 176, 107, 0.9)', 'rgba(255, 176, 107, 0.7)', 'rgba(255, 176, 107, 1)', 'rgba(255, 158, 74, 0.2)']],
    [/^\.(playheadRecording|splitPreviewLine)$/, ['#ff4444']],
    [/LocatorLine/, ['#4a9eff']],
  ],
  // 솔로 켜짐의 빨강과, 채운 버튼 위의 흰 글자
  'components/Mixer/MixerChannel.module.css': [
    [/\.solo\.active$/, ['#aa5a5a', '#cc7a7a', '#ffffff']],
    [/\.mute\.active$/, ['#ffffff']],
  ],
  'components/TrackList/TrackList.module.css': [
    [/\.solo\.active$/, ['#aa5a5a', '#cc7a7a', '#ffffff']],
    [/\.mute\.active$/, ['#ffffff']],
  ],
  'components/Toolbar/CollaborationButtons.module.css': [
    [/(allowButton|joinConfirmButton|confirmButton)$/, ['white']],
    [/^\.modalOverlay$/, ['rgba(0, 0, 0, 0.5)']],
  ],
  // 기존 저장·불러오기 대화상자와 같은 가림막과 채운 버튼
  'components/Recovery/RecoveryDialog.module.css': [
    [/^\.recover(:hover)?$/, ['white']],
    [/^\.backdrop$/, ['rgba(0, 0, 0, 0.5)']],
  ],
  'components/Toolbar/SaveLoadButtons.module.css': [
    [/^\.modalButton(Import|Confirm)$/, ['white']],
    [/^\.modalOverlay$/, ['rgba(0, 0, 0, 0.5)']],
  ],
  'pages/DawPage.module.css': [[/^\.audioLoadingOverlay$/, ['rgba(0, 0, 0, 0.45)']]],
};

const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b|(?:rgba?|hsla?)\([^)]*\)|(?<![-\w])(?:white|black|red|green|blue|yellow|orange|gray|grey|silver)(?![-\w])/g;
const COLOR_PROPERTY = /^(color|background.*|border.*|outline.*|accent-color|caret-color|fill|stroke|box-shadow|text-shadow|scrollbar-color|--.*)$/;

function cssModules(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return cssModules(path);
    return entry.name.endsWith('.module.css') && !entry.name.startsWith('QaPage') ? [path] : [];
  });
}

export function findRawColors(file: string, css: string): string[] {
  const allowed = ALLOWED[file] ?? [];
  const violations: string[] = [];
  for (const [, selectorText, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const selector = selectorText.trim().replace(/\s+/g, ' ');
    for (const declaration of body.split(';')) {
      const separator = declaration.indexOf(':');
      const property = declaration.slice(0, separator).trim();
      if (separator < 0 || !COLOR_PROPERTY.test(property)) continue;
      for (const [color] of declaration.slice(separator + 1).matchAll(RAW_COLOR)) {
        // 검은 그림자는 두 테마 공통이다
        if (property === 'box-shadow' && /^rgba\(0, 0, 0,/.test(color)) continue;
        if (SHARED_TINTS.includes(color)) continue;
        if (allowed.some(([pattern, colors]) => pattern.test(selector) && colors.includes(color))) continue;
        // 컨텐츠 색의 그림자(발광)는 같은 요소의 색과 함께 허용한다
        if (property === 'box-shadow' && allowed.some(([pattern]) => pattern.test(selector))) continue;
        violations.push(`${file}: ${selector} { ${property}: ${color} }`);
      }
    }
  }
  return violations;
}

export function findComponentColorViolations(): string[] {
  return cssModules(SOURCE_ROOT).flatMap((path) =>
    findRawColors(path.replace(/\\/g, '/').slice(SOURCE_ROOT.length + 1), readFileSync(path, 'utf8')));
}
