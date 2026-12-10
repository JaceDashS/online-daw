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
