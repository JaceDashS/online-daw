import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { handleTransportKey } from '../../src/components/Toolbar/transportKey';

// Node SSR needs only the CSS module's class map.
register('data:text/javascript,' + encodeURIComponent(`
  export async function load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export default {}', shortCircuit: true };
    return next(url, context);
  }
`));

test('Record renders enabled with its shortcut and the MIDI input control beside it', async () => {
  const { default: Transport } = await import('../../src/components/Toolbar/TransportControls');
  const { UIProvider } = await import('../../src/store/uiStore');
  const markup = renderToStaticMarkup(createElement(UIProvider, { children: createElement(Transport) }));
  const button = markup.match(/<button[^>]*aria-label="Record"[^>]*>/)?.[0];
  assert.ok(button && !button.includes('disabled') && button.includes('title="Record (R)"'));
  assert.ok(markup.includes('data-midi-status="unsupported"'));
});

test('transport releases R and Shift+R and keeps Space playback', () => {
  class Element { tagName = 'DIV'; }
  Object.assign(globalThis, { HTMLElement: Element, HTMLInputElement: class extends Element {} });
  let prevented = 0;
  let toggles = 0;
  try {
    for (const key of ['r', 'R', ' ']) {
      handleTransportKey({ key, target: new Element(), preventDefault: () => prevented++ } as unknown as KeyboardEvent,
        () => toggles++);
      assert.equal(toggles, key === ' ' ? 1 : 0);
    }
    assert.equal(prevented, 1);
  } finally {
    Reflect.deleteProperty(globalThis, 'HTMLElement');
    Reflect.deleteProperty(globalThis, 'HTMLInputElement');
  }
});
