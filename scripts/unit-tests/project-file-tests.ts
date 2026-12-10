import path from 'node:path';
import { decodeSelectedFile } from '../../electron/loadedFile';
import { test } from 'node:test';
import { saveNativeProjectAs, type ProjectFile } from '../../src/components/Toolbar/projectFiles';
import { getDocumentGeneration, getProject, setProject } from '../../src/store/projectState';
import assert from 'node:assert/strict';

test('native Save As binds successful destinations to the original document', async () => {
  const original = getProject();
  const generation = getDocumentGeneration();
  let binding: ProjectFile | undefined;
  await saveNativeProjectAs({ saveFile: async ({ isBinary }) => isBinary
    ? { canceled: true } : { canceled: false, filePath: 'A.json' } }, 'A', '{}', new Uint8Array(), generation,
    file => { binding = file; });
  assert.equal(binding?.jsonHandle, 'A.json');
  assert.equal(binding?.midiHandle, undefined);
  setProject(original, true);
  assert.equal(getDocumentGeneration(), generation);
  setProject(structuredClone(original), true);
  assert.notEqual(binding?.generation, getDocumentGeneration());
});

test('desktop loads preserve Unicode text, native sibling paths and binary MIDI bytes', () => {
  const json = JSON.stringify({ name: '곡🎵', midiFileName: '파트.mid' });
  for (const paths of [path.win32, path.posix]) {
    const folder = paths === path.win32 ? 'C:\\Music' : '/music';
    const result = decodeSelectedFile(paths.join(folder, 'A.json'), Buffer.from(json), paths);
    assert.ok(!result.canceled && result.kind === 'text');
    assert.equal(result.content, json);
    assert.equal(result.midiPath, paths.join(folder, '파트.mid'));
  }
  assert.throws(() => decodeSelectedFile('A.json', Buffer.from('{')));
  const bytes = Buffer.from([77, 84, 104, 100, 0, 255]);
  const midi = decodeSelectedFile('A.MIDI', bytes);
  assert.ok(!midi.canceled && midi.kind === 'binary');
  assert.deepEqual(Buffer.from(midi.content, 'base64'), bytes);
});
