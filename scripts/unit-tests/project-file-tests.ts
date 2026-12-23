import path from 'node:path';
import { mkdtemp, readFile, readdir, rename, rm, writeFile, chmod, stat, symlink, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { atomicWriteFile } from '../../electron/atomicWrite';
import { decodeSelectedFile } from '../../electron/loadedFile';
import { test } from 'node:test';
import { boundFile, quickSaveNativeProject, saveNativeProjectAs, type ProjectFile } from '../../src/components/Toolbar/projectFiles';
import { addTrackToProject, getDocumentGeneration, getProject, setProject } from '../../src/store/projectState';
import assert from 'node:assert/strict';

test('desktop atomic saves replace complete Unicode JSON and binary MIDI without leftover temporary files', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'sequencer-save-'));
  try {
    const target = path.join(folder, 'project.json');
    await writeFile(target, 'original');
    const json = '{"name":"곡🎵"}';
    await atomicWriteFile(target, json);
    assert.equal(await readFile(target, 'utf8'), json);
    const bytes = new Uint8Array([77, 84, 104, 100, 0, 255]);
    await atomicWriteFile(path.join(folder, 'project.mid'), bytes);
    assert.deepEqual(await readFile(path.join(folder, 'project.mid')), Buffer.from(bytes));
    assert.deepEqual((await readdir(folder)).sort(), ['project.json', 'project.mid']);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('desktop atomic saves preserve original bytes and clean temporary files after partial write or rename failure', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'sequencer-save-'));
  const target = path.join(folder, 'project.json');
  try {
    await writeFile(target, 'original');
    await assert.rejects(atomicWriteFile(target, 'replacement', {
      write: async (file, bytes) => {
        await file.write(bytes.subarray(0, 3));
        throw new Error('injected partial write failure');
      },
    }), /partial write failure/);
    assert.equal(await readFile(target, 'utf8'), 'original');
    assert.deepEqual(await readdir(folder), ['project.json']);
    await assert.rejects(atomicWriteFile(target, 'replacement', {
      rename: async () => { throw new Error('injected rename failure'); },
    }), /rename failure/);
    assert.equal(await readFile(target, 'utf8'), 'original');
    assert.deepEqual(await readdir(folder), ['project.json']);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('desktop atomic saves preserve permissions and reject read-only destinations', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'sequencer-save-'));
  const target = path.join(folder, 'project.json');
  try {
    await writeFile(target, 'original');
    await chmod(target, 0o600);
    await atomicWriteFile(target, 'replacement');
    if (process.platform !== 'win32') assert.equal((await stat(target)).mode & 0o777, 0o600);
    await chmod(target, 0o444);
    await assert.rejects(atomicWriteFile(target, 'forbidden'));
    assert.equal(await readFile(target, 'utf8'), 'replacement');
    assert.deepEqual(await readdir(folder), ['project.json']);
  } finally {
    await chmod(target, 0o600);
    await rm(folder, { recursive: true, force: true });
  }
});

test('desktop overlapping saves commit in invocation order and a failed save releases the destination queue', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'sequencer-save-'));
  const target = path.join(folder, 'project.json');
  try {
    await writeFile(target, 'original');
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const order: string[] = [];
    const first = atomicWriteFile(target, 'first', {
      write: async (file, content) => {
        entered();
        await blocked;
        await file.writeFile(content);
        order.push('first');
      },
    });
    await started;
    const second = atomicWriteFile(target, 'second', {
      write: async (file, content) => { order.push('second'); await file.writeFile(content); },
    });
    release();
    await Promise.all([first, second]);
    assert.deepEqual(order, ['first', 'second']);
    assert.equal(await readFile(target, 'utf8'), 'second');
    const failed = atomicWriteFile(target, 'failed', { write: async () => { throw new Error('queued failure'); } });
    const recovered = atomicWriteFile(target, 'recovered');
    await assert.rejects(failed, /queued failure/);
    await recovered;
    assert.equal(await readFile(target, 'utf8'), 'recovered');
    assert.deepEqual(await readdir(folder), ['project.json']);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('desktop atomic saves retry transient Windows rename failures', { skip: process.platform !== 'win32' }, async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'sequencer-save-'));
  const target = path.join(folder, 'project.json');
  try {
    await writeFile(target, 'original');
    let attempts = 0;
    await atomicWriteFile(target, 'replacement', {
      rename: async (from, to) => {
        if (++attempts < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        await rename(from, to);
      },
    });
    assert.equal(attempts, 3);
    assert.equal(await readFile(target, 'utf8'), 'replacement');
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('desktop atomic saves follow existing symlinks without replacing the link', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'sequencer-save-'));
  try {
    const target = path.join(folder, 'project.json');
    const link = path.join(folder, 'linked.json');
    await writeFile(target, 'original');
    try {
      await symlink(target, link, 'file');
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        t.skip('Windows requires symlink privileges');
        return;
      }
      throw error;
    }
    await atomicWriteFile(link, 'replacement');
    assert.ok((await lstat(link)).isSymbolicLink());
    assert.equal(await readFile(target, 'utf8'), 'replacement');
    assert.deepEqual((await readdir(folder)).sort(), ['linked.json', 'project.json']);
    const dangling = path.join(folder, 'dangling.json');
    await symlink(path.join(folder, 'missing.json'), dangling, 'file');
    await assert.rejects(atomicWriteFile(dangling, 'replacement'), { code: 'ENOENT' });
    assert.ok((await lstat(dangling)).isSymbolicLink());
    assert.deepEqual((await readdir(folder)).sort(), ['dangling.json', 'linked.json', 'project.json']);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('native Save As binds successful destinations to the original document', async () => {
  const original = getProject();
  const generation = getDocumentGeneration();
  let binding: ProjectFile | undefined;
  await saveNativeProjectAs({ saveFileHandle: async () => ({ success: true }), saveFile: async ({ isBinary }) => isBinary
    ? { canceled: true } : { canceled: false, filePath: 'A.json' } }, 'A', '{}', new Uint8Array(), generation,
    file => { binding = file; });
  assert.equal(binding?.jsonHandle, 'A.json');
  assert.equal(binding?.midiHandle, undefined);
  setProject(original, true);
  assert.equal(getDocumentGeneration(), generation);
  setProject(structuredClone(original), true);
  assert.notEqual(binding?.generation, getDocumentGeneration());
});

test('native saves reject mismatched selected and resolved extensions while retaining same-format symlinks', async t => {
  const folder = await mkdtemp(path.join(tmpdir(), 'sequencer-save-'));
  try {
    const json = path.join(folder, 'project.json');
    const midi = path.join(folder, 'project.mid');
    await writeFile(json, 'original json');
    await writeFile(midi, 'original midi');
    await assert.rejects(atomicWriteFile(json, 'binary', { format: 'midi' }), /MIDI/);
    await assert.rejects(atomicWriteFile(midi, '{}', { format: 'json' }), /JSON/);
    try {
      await symlink(json, path.join(folder, 'alias.mid'), 'file');
      await symlink(midi, path.join(folder, 'alias.json'), 'file');
      await symlink(json, path.join(folder, 'same.json'), 'file');
      await symlink(midi, path.join(folder, 'same.midi'), 'file');
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        t.skip('Windows requires symlink privileges');
        return;
      }
      throw error;
    }
    await assert.rejects(atomicWriteFile(path.join(folder, 'alias.mid'), 'binary', { format: 'midi' }), /MIDI/);
    await assert.rejects(atomicWriteFile(path.join(folder, 'alias.json'), '{}', { format: 'json' }), /JSON/);
    assert.equal(await readFile(json, 'utf8'), 'original json');
    assert.equal(await readFile(midi, 'utf8'), 'original midi');
    await atomicWriteFile(path.join(folder, 'same.json'), 'saved json', { format: 'json' });
    await atomicWriteFile(path.join(folder, 'same.midi'), 'saved midi', { format: 'midi' });
    assert.equal(await readFile(json, 'utf8'), 'saved json');
    assert.equal(await readFile(midi, 'utf8'), 'saved midi');
    assert.ok((await lstat(path.join(folder, 'same.json'))).isSymbolicLink());
    assert.ok((await lstat(path.join(folder, 'same.midi'))).isSymbolicLink());
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('quick-save retains A after a MIDI merge and releases A when starting B as new', () => {
  const original = getProject();
  setProject(structuredClone(original));
  try {
    const file = { generation: getDocumentGeneration(), name: 'A', jsonHandle: 'A.json', midiFileName: 'A.mid' };
    const imported = structuredClone(getProject());
    imported.tracks[0].id = 'imported-track';
    addTrackToProject(imported.tracks[0]);
    assert.equal(boundFile(file, getDocumentGeneration()), file);
    setProject(imported);
    assert.equal(boundFile(file, getDocumentGeneration()), null);
  } finally {
    setProject(original, true);
  }
});

test('desktop loads preserve Unicode text and MIDI names without authorizing companion overwrites', () => {
  const json = JSON.stringify({ name: '곡🎵', midiFileName: '파트.mid' });
  for (const paths of [path.win32, path.posix]) {
    const folder = paths === path.win32 ? 'C:\\Music' : '/music';
    const result = decodeSelectedFile(paths.join(folder, 'A.json'), Buffer.from(json), paths);
    assert.ok(!result.canceled && result.kind === 'text');
    assert.equal(result.content, json);
    assert.equal(result.midiFileName, '파트.mid');
    assert.ok(!('midiPath' in result));
  }
  assert.throws(() => decodeSelectedFile('A.json', Buffer.from('{')));
  const bytes = Buffer.from([77, 84, 104, 100, 0, 255]);
  const midi = decodeSelectedFile('A.MIDI', bytes);
  assert.ok(!midi.canceled && midi.kind === 'binary');
  assert.deepEqual(Buffer.from(midi.content, 'base64'), bytes);
});

test('native Save As records actual sibling MIDI basename only after both saves succeed', async () => {
  for (const [jsonPath, midiPath] of [['/music/Renamed.json', '/music/B.mid'], ['C:\\Music\\A.json', 'C:\\Music\\B.midi'], ['/A.json', '/B.mid'], ['A.json', 'B.mid']]) {
    const writes: Array<{ filePath?: string; content: string | ArrayBuffer; fileName?: string }> = [];
    let binding: ProjectFile | undefined;
    await saveNativeProjectAs({
      saveFile: async options => {
        writes.push(options);
        return { canceled: false, filePath: options.isBinary ? midiPath : jsonPath };
      },
      saveFileHandle: async options => { writes.push(options); return { success: true }; },
    }, 'A', '{"midiFileName":"wrong.mid","name":"song"}', new Uint8Array(), 1, file => { binding = file; });
    assert.equal(JSON.parse(writes[0].content as string).midiFileName, undefined);
    assert.equal(writes[1].fileName, jsonPath.replace(/\.json$/, '.mid'));
    assert.equal(writes[2].filePath, jsonPath);
    assert.equal(JSON.parse(writes[2].content as string).midiFileName, midiPath.endsWith('.midi') ? 'B.midi' : 'B.mid');
    assert.equal(binding?.midiHandle, midiPath);
    assert.equal(binding?.name, jsonPath.includes('Renamed') ? 'Renamed' : 'A');
  }
});

test('native Save As cancel and cross-directory destinations never invent a sibling reference', async () => {
  for (const midiPath of [undefined, '/elsewhere/B.mid']) {
    let binding: ProjectFile | undefined;
    const writes: string[] = [];
    const api = {
      saveFile: async ({ isBinary, content }: { isBinary?: boolean; content: string | ArrayBuffer }) => {
        if (!isBinary) { writes.push(content as string); return { canceled: false, filePath: '/music/A.json' }; }
        return { canceled: !midiPath, filePath: midiPath };
      },
      saveFileHandle: async ({ filePath, content }: { filePath: string; content: string | ArrayBuffer }) => {
        if (filePath.endsWith('.json')) writes.push(content as string);
        return { success: true };
      },
    };
    await saveNativeProjectAs(api, 'A', '{"midiFileName":"A.mid"}', new Uint8Array(), 1, file => { binding = file; });
    assert.ok(binding);
    assert.equal(binding.midiHandle, midiPath);
    assert.equal(binding.companionFileName, undefined);
    await quickSaveNativeProject(api, binding, '{}', new Uint8Array(), file => { binding = file; }, () => true);
    assert.ok(writes.every(json => JSON.parse(json).midiFileName === undefined));
  }
});

test('first native quick save after reopen requests a safe sibling location and cancel retains JSON-only saving', async () => {
  let file: ProjectFile = { generation: 1, name: 'A', midiFileName: 'untrusted.mid', jsonHandle: '/music/A.json', requestMidiDestination: true };
  const dialogs: string[] = [];
  const writes: string[] = [];
  const api = {
    saveFile: async ({ fileName }: { fileName: string }) => { dialogs.push(fileName); return { canceled: true }; },
    saveFileHandle: async ({ filePath }: { filePath: string }) => { writes.push(filePath); return { success: true }; },
  };
  await quickSaveNativeProject(api, file, '{"midiFileName":"untrusted.mid"}', new Uint8Array(), bound => { file = bound; }, () => true);
  await quickSaveNativeProject(api, file, '{}', new Uint8Array(), bound => { file = bound; }, () => true);
  assert.deepEqual(dialogs, ['/music/untrusted.mid']);
  assert.deepEqual(writes, ['/music/A.json', '/music/A.json']);
  assert.equal(file.midiHandle, undefined);
});

test('native quick save after reopen binds only the chosen MIDI handle and persists its actual sibling name', async () => {
  let file: ProjectFile = { generation: 1, name: 'A', midiFileName: 'guessed.mid', jsonHandle: '/music/A.json', requestMidiDestination: true };
  const writes: Array<{ filePath: string; content: string | ArrayBuffer }> = [];
  let dialogs = 0;
  const api = {
    saveFile: async () => { dialogs++; return { canceled: false, filePath: '/music/B.mid' }; },
    saveFileHandle: async (options: { filePath: string; content: string | ArrayBuffer }) => { writes.push(options); return { success: true }; },
  };
  await quickSaveNativeProject(api, file, '{}', new Uint8Array(), bound => { file = bound; }, () => true);
  assert.equal(JSON.parse(writes[1].content as string).midiFileName, 'B.mid');
  await quickSaveNativeProject(api, file, '{}', new Uint8Array(), bound => { file = bound; }, () => true);
  assert.equal(dialogs, 1);
  assert.deepEqual(writes.map(write => write.filePath), ['/music/A.json', '/music/A.json', '/music/A.json', '/music/B.mid']);
});

test('native save follow-ups discard stale dialog bindings and metadata rewrites', async () => {
  for (const staleAt of ['json', 'midi', 'quick-json']) {
    let current = true;
    const bindings: ProjectFile[] = [];
    const rewrites: string[] = [];
    const api = {
      saveFile: async ({ isBinary }: { isBinary?: boolean }) => {
        if (staleAt === (isBinary ? 'midi' : 'json')) current = false;
        return { canceled: false, filePath: isBinary ? '/music/B.mid' : '/music/A.json' };
      },
      saveFileHandle: async ({ filePath }: { filePath: string }) => {
        rewrites.push(filePath);
        if (staleAt === 'quick-json') current = false;
        return { success: true };
      },
    };
    if (staleAt === 'quick-json') {
      await quickSaveNativeProject(api, { generation: 1, name: 'A', midiFileName: 'A.mid', jsonHandle: '/music/A.json', requestMidiDestination: true }, '{}', new Uint8Array(), file => bindings.push(file), () => current);
      assert.deepEqual(rewrites, ['/music/A.json']);
    } else {
      await saveNativeProjectAs(api, 'A', '{}', new Uint8Array(), 1, file => bindings.push(file), () => current);
      assert.deepEqual(rewrites, []);
    }
    assert.equal(bindings.length, staleAt === 'midi' ? 1 : 0);
  }
});
