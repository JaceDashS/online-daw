import { randomUUID } from 'node:crypto';
import { lstat, open, realpath, rename, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

interface AtomicWriteOperations {
  write: (file: FileHandle, content: Uint8Array) => Promise<void>;
  rename: typeof rename;
}

interface AtomicWriteOptions extends Partial<AtomicWriteOperations> {
  format?: 'json' | 'midi';
}

const operations: AtomicWriteOperations = {
  write: (file, content) => file.writeFile(content),
  rename,
};

async function destinationPath(filePath: string): Promise<string> {
  try {
    return await realpath(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // A dangling symlink must not be silently replaced by a regular file.
    try {
      await lstat(filePath);
    } catch (statError) {
      if ((statError as NodeJS.ErrnoException).code !== 'ENOENT') throw statError;
      return join(await realpath(dirname(resolve(filePath))), basename(filePath));
    }
    throw error;
  }
}

async function writableMode(destination: string): Promise<number | undefined> {
  let file: FileHandle;
  try {
    // Verify the original target's write permissions without truncating it.
    file = await open(destination, 'r+');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const { mode } = await file.stat();
    if ((mode & 0o222) === 0) {
      throw Object.assign(new Error('Save destination is read-only'), { code: 'EACCES' });
    }
    return mode & 0o777;
  } finally {
    await file.close();
  }
}

async function replaceFile(source: string, destination: string, move: typeof rename): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await move(source, destination);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || attempt >= 4 || !['EBUSY', 'EPERM', 'EACCES'].includes(code ?? '')) throw error;
      await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
}

async function writeAtomicDestination(
  destination: string,
  content: string | Uint8Array,
  overrides: Partial<AtomicWriteOperations> = {},
): Promise<void> {
  const mode = await writableMode(destination);
  const temporary = join(dirname(destination), `.${basename(destination)}.${randomUUID()}.tmp`);
  const io = { ...operations, ...overrides };
  let file: FileHandle | undefined;
  let owned = false;
  try {
    file = await open(temporary, 'wx', mode ?? 0o666);
    owned = true;
    await io.write(file, typeof content === 'string' ? Buffer.from(content, 'utf8') : content);
    if (mode !== undefined) await file.chmod(mode);
    await file.sync();
    await file.close();
    file = undefined;
    // Recheck permissions immediately before replacement, too.
    await writableMode(destination);
    await replaceFile(temporary, destination, io.rename);
    owned = false;
  } finally {
    try {
      if (file) await file.close();
    } finally {
      if (owned) await unlink(temporary);
    }
  }
}

const pendingSaves = new Map<string, Promise<void>>();
let resolvingDestinations: Promise<void> = Promise.resolve();

/** Flush and replace each desktop file in invocation order, including saves through symlink aliases. */
export function atomicWriteFile(
  filePath: string,
  content: string | Uint8Array,
  overrides: AtomicWriteOptions = {},
): Promise<void> {
  // Resolve paths in invocation order, then serialize writes independently per destination.
  const queued = resolvingDestinations.then(async () => {
    const destination = await destinationPath(filePath);
    if (overrides.format) {
      const extension = overrides.format === 'midi' ? /\.midi?$/i : /\.json$/i;
      if (!extension.test(filePath) || !extension.test(destination)) {
        throw new Error(`Save destination must be a ${overrides.format.toUpperCase()} file`);
      }
    }
    const key = process.platform === 'win32' ? destination.toLowerCase() : destination;
    const previous = pendingSaves.get(key) ?? Promise.resolve();
    const write = previous.catch(() => {}).then(() => writeAtomicDestination(destination, content, overrides));
    pendingSaves.set(key, write);
    void write.finally(() => {
      if (pendingSaves.get(key) === write) pendingSaves.delete(key);
    }).catch(() => {});
    return { write };
  });
  resolvingDestinations = queued.then(() => {}, () => {});
  return queued.then(({ write }) => write);
}
