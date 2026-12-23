/**
 * Electron 메인·프리로드 검증. `electron` 모듈만 모의하고 실제 main.ts·preload.ts를 실행한다.
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';

type Handler = (event: { sender: FakeContents }, args?: unknown) => Promise<unknown>;

class FakeContents extends EventEmitter {
  destroyed = false;
  sent: string[] = [];
  isDestroyed() { return this.destroyed; }
  send(channel: string) {
    if (this.destroyed) throw new Error('Object has been destroyed');
    this.sent.push(channel);
  }
  openDevTools() {}
}

const handlers = new Map<string, Handler>();
const windows: FakeWindow[] = [];
class FakeWindow extends EventEmitter {
  webContents = new FakeContents();
  constructor() { super(); windows.push(this); }
  loadURL() {}
  loadFile() {}
  static getAllWindows() { return windows; }
}

let chosen: string | null = null;
const ipcListeners = new Map<string, (event: unknown, payload: unknown) => void>();
let invoke: (channel: string, args: unknown) => Promise<unknown> = async () => undefined;
let api: Record<string, (...args: never[]) => unknown> = {};

Object.assign(globalThis, { electronStub: {
  app: { isPackaged: false, getPath: () => process.cwd(), getAppPath: () => process.cwd(),
    whenReady: () => Promise.resolve(), on: () => {}, quit: () => {} },
  BrowserWindow: FakeWindow,
  ipcMain: { handle: (name: string, fn: Handler) => handlers.set(name, fn), on: () => {} },
  dialog: {
    showSaveDialog: async () => ({ canceled: !chosen, filePath: chosen ?? undefined }),
    showOpenDialog: async () => ({ canceled: !chosen, filePaths: chosen ? [chosen] : [] }),
  },
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => ({}) },
  contextBridge: { exposeInMainWorld: (name: string, value: typeof api) => { if (name === 'electronAPI') api = value; } },
  ipcRenderer: {
    on: (channel: string, fn: (event: unknown, payload: unknown) => void) => ipcListeners.set(channel, fn),
    invoke: (channel: string, args: unknown) => invoke(channel, args),
    send: () => {},
  },
} });

registerHooks({
  resolve: (specifier, context, next) => specifier === 'electron'
    ? { url: 'stub:electron', shortCircuit: true } : next(specifier, context),
  load: (url, context, next) => url === 'stub:electron' ? { format: 'module', shortCircuit: true,
    source: ['app', 'BrowserWindow', 'ipcMain', 'dialog', 'Menu', 'contextBridge', 'ipcRenderer']
      .map(name => `export const ${name} = globalThis.electronStub.${name};`).join('\n') } : next(url, context),
});

await import('../../electron/main');
await import('../../electron/preload');
const { ElectronTransport } = await import('../../src/transport/ElectronTransport');
await new Promise(resolve => setImmediate(resolve));

const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
await new Promise(resolve => server.once('listening', resolve));
const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
after(() => { for (const client of server.clients) client.terminate(); server.close(); });

const contents = windows[0].webContents;
const call = (name: string, args?: unknown, sender = contents) => handlers.get(name)!({ sender }, args);
const nextPeer = () => new Promise<ServerSocket>(resolve => server.once('connection', resolve));
const closes = (peer: ServerSocket) => Promise.race([
  new Promise<boolean>(resolve => peer.once('close', () => resolve(true))),
  new Promise<boolean>(resolve => setTimeout(() => resolve(false), 1000)),
]);

test('sockets of a reloaded renderer are closed, including ones still connecting', async () => {
  for (const moment of ['open', 'connecting']) {
    const accepted = nextPeer();
    const connecting = call('ws-connect', { connectionId: moment, url });
    connecting.catch(() => {});
    if (moment === 'open') await connecting;
    contents.emit('did-navigate');
    if (moment === 'connecting') {
      await assert.rejects(connecting);
    } else {
      assert.equal(await closes(await accepted), true);
    }
    await assert.rejects(async () => call('ws-send', { connectionId: moment, data: 'x' }), /not connected/);
  }
});

test('a destroyed renderer closes its sockets and receives no more events', async () => {
  const sender = new FakeContents();
  const accepted = nextPeer();
  await call('ws-connect', { connectionId: 'gone', url }, sender);
  const peer = await accepted;
  const closed = closes(peer);
  sender.destroyed = true;
  sender.emit('destroyed');
  peer.send('late');
  assert.equal(await closed, true);
  assert.equal(sender.listenerCount('did-navigate'), 0);
});
