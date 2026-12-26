import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';

import { createSongFolders } from '../../electron/songFolders';
import { isSongPath, songFolderName } from '../../src/core/songStorage/names';
import { SongFolderError, readSong, writeSong, type SongContent, type SongFolder } from '../../src/core/songStorage/songFolder';
import { adoptSong, songContent } from '../../src/core/songStorage/songProject';
import { openSongZip, zipSong } from '../../src/core/songStorage/songZip';
import { createSongFolderIn } from '../../src/core/songStorage/webFolder';
import { crc32, openZip, writeZip } from '../../src/core/songStorage/zip';
import {
  addSound, getSound, hasSound, hasUnsavedSounds, holdSounds, listSounds, markSoundsSaved, missingSounds, setSoundUsage,
} from '../../src/core/sounds/soundStore';
import { repairAudioFiles, soundFileName } from '../../src/domain/sounds';
import { createInitialProject, getProject, setProject } from '../../src/store/projectState';
import type { ProjectAudioFile } from '../../src/types/project';
import { wavBytes } from './song-wav';

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const description = { originalName: 'take.wav', extension: 'wav', sampleRate: 8000, channels: 1, frames: 100 };

const entry = (id: string, byteLength = 3): ProjectAudioFile => ({
  id, file: `${id}.wav`, originalName: `${id}.wav`, sampleRate: 8000, channels: 1, frames: 1, byteLength,
});

function content(...ids: string[]): SongContent {
  const sounds = ids.map(id => ({ info: entry(id), data: new Blob([id.padEnd(3, '.')]) }));
  return {
    json: JSON.stringify({ tag: ids.join('+'), audioFiles: sounds.map(sound => sound.info) }),
    midi: new Uint8Array([77, 84]),
    sounds,
  };
}

/** 쓴 순서를 남기고, failAt 경로의 쓰기를 실패시킬 수 있는 메모리 폴더 */
function memoryFolder() {
  const files = new Map<string, Blob>();
  const log: string[] = [];
  const state = { failAt: '' };
  const folder: SongFolder = {
    name: 'Song',
    location: 'Song',
    async ensureWritable() {},
    async size(file) { return files.get(file)?.size ?? null; },
    async read(file) { return files.get(file) ?? null; },
    async write(file, data) {
      if (file === state.failAt) throw new Error('disk full');
      log.push(`write ${file}`);
      files.set(file, data);
    },
    async remove(file) {
      log.push(`remove ${file}`);
      files.delete(file);
    },
  };
  return { folder, files, log, state };
}

test('names allow only the three song paths and make folder names safe', () => {
  for (const good of ['project.json', 'song.mid', 'audio/ab-1_C.wav']) assert.ok(isSongPath(good), good);
  for (const bad of ['../project.json', 'audio/../x.wav', 'audio\\x.wav', 'audio/x/y.wav', '/project.json',
    'audio/.wav', 'audio/x.wav.exe/..', 'other.txt', 'audio/x', 'C:project.json', '', null]) {
    assert.equal(isSongPath(bad), false, String(bad));
  }
  assert.equal(songFolderName('  My/Song: "1"?. '), 'MySong 1');
  assert.equal(songFolderName('..'), 'project');
  assert.equal(songFolderName('CON'), '_CON');
  assert.equal(soundFileName('a', '.WAV'), 'a.wav');
  assert.throws(() => soundFileName('../a', 'wav'));
  assert.throws(() => soundFileName('a', 'w/v'));
  assert.deepEqual(repairAudioFiles([
    entry('a'), entry('a'), { ...entry('b'), file: '../b.wav' }, { ...entry('c'), file: 'd.wav' },
    { ...entry('e'), sampleRate: 0 }, null,
  ]), [entry('a')]);
});

test('zip files written here read back, and the data is not compressed', async () => {
  const wav = wavBytes(500);
  const zip = await writeZip([{ name: 'S/audio/a.wav', data: new Blob([wav]) }, { name: 'S/곡.txt', data: new Blob(['노래']) }]);
  assert.ok(zip.size > wav.length);
  const opened = await openZip(zip);
  assert.deepEqual(opened.names, ['S/audio/a.wav', 'S/곡.txt']);
  assert.deepEqual(await bytesOf((await opened.read('S/audio/a.wav'))!), wav);
  assert.equal(await (await opened.read('S/곡.txt'))!.text(), '노래');
  assert.equal(await opened.read('nothing'), null);
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

/** 운영체제가 만드는 것처럼 deflate, 폴더 항목, __MACOSX가 있는 ZIP */
function packedZip(files: Array<[string, Uint8Array, { method?: number; size?: number; flags?: number }?]>): Blob {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data, options = {}] of files) {
    const encoded = Buffer.from(name, 'utf8');
    const method = options.method ?? (name.endsWith('/') ? 0 : 8);
    const packed = method === 8 ? deflateRawSync(data) : Buffer.from(data);
    const size = options.size ?? data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(encoded.length, 26);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(options.flags ?? 0, 8);
    directory.writeUInt16LE(method, 10);
    directory.writeUInt32LE(crc32(data), 16);
    directory.writeUInt32LE(packed.length, 20);
    directory.writeUInt32LE(size, 24);
    directory.writeUInt16LE(encoded.length, 28);
    directory.writeUInt32LE(offset, 42);
    parts.push(local, encoded, packed);
    central.push(directory, encoded);
    offset += 30 + encoded.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.reduce((total, part) => total + part.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return new Blob([...parts, ...central, end] as BlobPart[]);
}

test('a song zipped again by an operating system opens', async () => {
  const wav = wavBytes(2000);
  const json = Buffer.from(JSON.stringify({ audioFiles: [entry('a', wav.length), entry('gone')] }));
  const zip = packedZip([['My Song/', new Uint8Array()], ['__MACOSX/My Song/project.json', Buffer.from('x')],
    ['My Song/project.json', json], ['My Song/audio/a.wav', wav]]);
  const song = await openSongZip(zip);
  assert.equal(song.json, json.toString());
  assert.deepEqual([...song.sounds.keys()], ['a']);
  assert.deepEqual(await bytesOf(song.sounds.get('a')!), wav);
});

test('broken, unsupported and oversized zip input is rejected with a message', async () => {
  const good = await bytesOf(await zipSong('S', content('a')));
  const open = (bytes: Uint8Array) => openSongZip(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  await assert.rejects(open(new TextEncoder().encode('not a zip at all, but long enough to scan')), /damaged/);
  await assert.rejects(open(good.slice(0, good.length - 10)), /damaged/);
  await assert.rejects(open(good.slice(20)), /damaged/);
  const flipped = good.slice();
  flipped[30 + 'S/project.json'.length + 2] ^= 1;
  await assert.rejects(open(flipped), /damaged/);
  const json = Buffer.from('{}');
  for (const zip of [
    packedZip([['project.json', json, { method: 12 }]]),
    packedZip([['project.json', json, { flags: 1 }]]),
    packedZip([['../project.json', json]]),
    packedZip([['project.json', json, { size: 1 }]]),
    packedZip([['project.json', json, { size: 100 }]]),
  ]) await assert.rejects(openSongZip(zip), /damaged/);
  await assert.rejects(openSongZip(packedZip([['a/b/project.json', json]])), /one project/);
  await assert.rejects(openSongZip(packedZip([['a/project.json', json], ['b/project.json', json]])), /one project/);
  await assert.rejects(openZip(new Blob([good]), { entries: 1, bytes: 1e6 }), /too large/);
  await assert.rejects(openZip(new Blob([good]), { entries: 100, bytes: 10 }), /too large/);
  // 압축을 풀면 상한을 넘는 입력
  await assert.rejects(openZip(packedZip([['big', new Uint8Array(100_000)]]), { entries: 10, bytes: 5_000 }), /too large/);
});

test('a save writes new sounds first, then the project, and never rewrites a sound', async () => {
  const { folder, files, log } = memoryFolder();
  await writeSong(folder, content('a'), false);
  assert.deepEqual(log, ['write audio/a.wav', 'write project.json', 'write song.mid']);
  log.length = 0;
  await writeSong(folder, content('a', 'b'), true);
  assert.deepEqual(log, ['write audio/b.wav', 'write project.json', 'write song.mid']);
  // 중간에 끊겨 남은 0바이트 파일은 다시 씁니다.
  files.set('audio/a.wav', new Blob([]));
  await writeSong(folder, content('a', 'b'), true);
  assert.equal(files.get('audio/a.wav')!.size, 3);
});

test('a failed write leaves the old project readable and removes nothing', async () => {
  const { folder, files, state } = memoryFolder();
  await writeSong(folder, content('a'), false);
  for (const failAt of ['audio/b.wav', 'project.json']) {
    state.failAt = failAt;
    await assert.rejects(writeSong(folder, content('b'), true), /disk full/);
    assert.equal(JSON.parse(await files.get('project.json')!.text()).tag, 'a');
    assert.ok(files.has('audio/a.wav'));
  }
});

test('only unused sounds listed by the previous project are removed, after a successful save', async () => {
  const { folder, files, state } = memoryFolder();
  await writeSong(folder, content('a', 'b'), false);
  files.set('audio/mine.wav', new Blob(['user file']));
  files.set('notes.txt', new Blob(['user file']));
  state.failAt = 'song.mid';
  await assert.rejects(writeSong(folder, content('b'), true));
  assert.ok(files.has('audio/a.wav'));
  state.failAt = '';
  // 앞 project.json에는 b만 있으므로 a는 더 이상 지우지 않습니다.
  await writeSong(folder, content('b', 'c'), true);
  await writeSong(folder, content('c'), true);
  assert.deepEqual([...files.keys()].sort(),
    ['audio/a.wav', 'audio/c.wav', 'audio/mine.wav', 'notes.txt', 'project.json', 'song.mid']);
});

test('a folder that lost its project is reported and nothing is written', async () => {
  const { folder, log } = memoryFolder();
  await assert.rejects(writeSong(folder, content('a'), true),
    (error: unknown) => error instanceof SongFolderError && error.problem === 'gone');
  assert.deepEqual(log, []);
  await assert.rejects(readSong(folder), /no project.json/);
});

test('missing sounds are left out of the writes but stay listed', async () => {
  const { folder, files } = memoryFolder();
  const song = content('a', 'b');
  song.sounds[1].data = null;
  const { written } = await writeSong(folder, song, false);
  assert.deepEqual(written, ['a']);
  assert.equal(JSON.parse(await files.get('project.json')!.text()).audioFiles.length, 2);
  assert.deepEqual([...(await readSong(folder)).sounds.keys()], ['a']);
});

/** createSongFolderIn이 쓰는 만큼만 흉내 냅니다. */
function fakeDirectory(name: string, entries: Record<string, 'file' | string[]>): FileSystemDirectoryHandle {
  const directory = (folder: string, children: string[]) => ({
    name: folder,
    async *keys() { yield* children; },
  });
  return {
    name,
    async getDirectoryHandle(child: string, options?: { create?: boolean }) {
      const found = entries[child];
      if (found === 'file') throw Object.assign(new Error('file'), { name: 'TypeMismatchError' });
      if (found) return directory(child, found);
      if (!options?.create) throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
      return directory(child, entries[child] = []);
    },
  } as unknown as FileSystemDirectoryHandle;
}

test('a new web song folder never reuses a folder with content or a file of that name', async () => {
  assert.equal((await createSongFolderIn(fakeDirectory('p', {}), 'Song')).name, 'Song');
  assert.equal((await createSongFolderIn(fakeDirectory('p', { Song: [] }), 'Song')).name, 'Song');
  const busy = fakeDirectory('p', { Song: ['project.json'], 'Song (2)': 'file' });
  assert.equal((await createSongFolderIn(busy, 'Song')).name, 'Song (3)');
});

test('the desktop process reads and writes only inside folders it granted, with fixed names', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'sequencer-folder-'));
  try {
    const folders = createSongFolders();
    await mkdir(path.join(root, 'Song'));
    await writeFile(path.join(root, 'Song', 'other.txt'), 'keep');
    const grant = await folders.create(root, '../Song');
    assert.equal(grant.name, '..Song');
    const second = await folders.create(root, 'Song');
    assert.equal(second.name, 'Song (2)');
    const data = new TextEncoder().encode('sound').buffer;
    await folders.write(second.id, 'audio/a.wav', data);
    await folders.write(second.id, 'project.json', data);
    assert.equal(await folders.size(second.id, 'audio/a.wav'), 5);
    assert.equal(Buffer.from((await folders.read(second.id, 'audio/a.wav'))!).toString(), 'sound');
    assert.equal(await folders.size(second.id, 'song.mid'), null);
    await folders.remove(second.id, 'audio/a.wav');
    assert.equal(await folders.size(second.id, 'audio/a.wav'), null);
    for (const file of ['../escape.json', 'audio/../../x.wav', path.join(root, 'x.wav'), 'other.txt', 'audio\\a.wav']) {
      await assert.rejects(folders.write(second.id, file, data), /Invalid file name/, file);
      await assert.rejects(folders.read(second.id, file), /Invalid file name/, file);
      await assert.rejects(folders.remove(second.id, file), /Invalid file name/, file);
    }
    await assert.rejects(folders.write('not-granted', 'project.json', data), /not chosen/);
    await assert.rejects(folders.read(root, 'project.json'), /not chosen/);
    assert.deepEqual((await readdir(root)).sort(), ['..Song', 'Song', 'Song (2)']);

    await t.test('links cannot lead outside', async (inner) => {
      const outside = path.join(root, 'outside');
      await mkdir(outside);
      const linked = await folders.create(root, 'linked');
      // Windows의 junction은 권한 없이 만들 수 있습니다.
      await symlink(outside, path.join(linked.path, 'audio'), 'junction');
      await assert.rejects(folders.write(linked.id, 'audio/a.wav', data), /not a folder/);
      assert.deepEqual(await readdir(outside), []);
      await writeFile(path.join(outside, 'target.json'), 'original');
      try {
        await symlink(path.join(outside, 'target.json'), path.join(linked.path, 'project.json'), 'file');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EPERM') return inner.skip('Windows requires symlink privileges');
        throw error;
      }
      await assert.rejects(folders.write(linked.id, 'project.json', data), /not a regular file/);
      assert.equal(await readFile(path.join(outside, 'target.json'), 'utf8'), 'original');
    });

    await rm(second.path, { recursive: true });
    await assert.rejects(folders.write(second.id, 'project.json', data), /SONG_FOLDER_GONE/);
    assert.ok(!(await readdir(root)).includes('Song (2)'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the sound store adds, returns, lists and saves generated WAV sounds', async () => {
  setProject(createInitialProject());
  assert.equal(hasUnsavedSounds(), false);
  const wav = wavBytes(100);
  const id = await addSound(wav, description);
  assert.ok(hasSound(id) && hasUnsavedSounds());
  assert.deepEqual(await bytesOf((await getSound(id))!), wav);
  assert.deepEqual(getProject().audioFiles, [{
    id, file: `${id}.wav`, originalName: 'take.wav', sampleRate: 8000, channels: 1, frames: 100, byteLength: wav.length,
  }]);

  const saved = await songContent(getProject());
  assert.equal(JSON.parse(saved.json).audioFiles[0].id, id);
  assert.equal(JSON.parse(saved.json).midiFileName, 'song.mid');
  markSoundsSaved([id]);
  assert.equal(hasUnsavedSounds(), false);

  // 쓰이지 않는다고 알려 주면 저장 목록에서 빠지고, 소리 데이터는 그대로입니다.
  setSoundUsage(() => new Set());
  assert.deepEqual(listSounds(), []);
  assert.equal(JSON.parse((await songContent(getProject())).json).audioFiles, undefined);
  setSoundUsage(null);

  const zip = await zipSong('S', saved);
  setProject(createInitialProject());
  assert.equal(hasSound(id), false);
  assert.equal((await songContent(getProject())).sounds.length, 0);

  const song = await openSongZip(zip);
  assert.equal(await adoptSong(song, JSON.parse(song.json), () => true), true);
  assert.deepEqual(await bytesOf((await getSound(id))!), wav);
  assert.deepEqual(missingSounds(), []);
  assert.equal(hasUnsavedSounds(), false);

  const without = JSON.parse(song.json);
  setProject(createInitialProject());
  setProject(without);
  assert.deepEqual(missingSounds().map(sound => sound.id), [id]);
  assert.equal(hasUnsavedSounds(), false);

  await assert.rejects(adoptSong(song, { ...without, version: 9 }, () => true), /Unsupported/);
  assert.equal(hasSound(id), false);
});

test('a save that ends while a song is being opened keeps the sounds already read', async () => {
  setProject(createInitialProject());
  const releaseSave = holdSounds();
  const project = { ...structuredClone(createInitialProject()), audioFiles: [entry('early'), entry('late')] };
  const sounds = new Map([['early', new Blob(['one'])], ['late', new Blob(['two'])]]);
  const opening = adoptSong({ json: '', sounds }, project, () => {
    releaseSave();
    return true;
  });
  assert.equal(await opening, true);
  assert.deepEqual(missingSounds(), []);
});

test('a project without sounds is written as before', async () => {
  setProject(createInitialProject());
  const { json, sounds } = await songContent(getProject());
  assert.ok(!('audioFiles' in JSON.parse(json)));
  assert.deepEqual(sounds, []);
});
