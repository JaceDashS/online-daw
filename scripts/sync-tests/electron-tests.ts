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

type PermissionHandler = (contents: unknown, permission: string, callback: (granted: boolean) => void,
  details: { requestingUrl: string }) => void;
type PermissionCheck = (contents: FakeContents, permission: string, origin: string,
  details: { requestingUrl: string; isMainFrame: boolean }) => boolean;

class FakeContents extends EventEmitter {
  getURL() { return 'http://localhost:5173/'; }
  destroyed = false;
  sent: string[] = [];
  isDestroyed() { return this.destroyed; }
  send(channel: string) {
    if (this.destroyed) throw new Error('Object has been destroyed');
    this.sent.push(channel);
  }
  openDevTools() {}
  permissionHandler: PermissionHandler | null = null;
  checkPermission: PermissionCheck | null = null;
  session = {
    setPermissionRequestHandler: (handler: PermissionHandler) => { this.permissionHandler = handler; },
    setPermissionCheckHandler: (handler: PermissionCheck) => { this.checkPermission = handler; },
  };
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
const { decidePermission } = await import('../../electron/midiPermission');
const call = (name: string, args?: unknown, sender = contents) => handlers.get(name)!({ sender }, args);
const nextPeer = () => new Promise<ServerSocket>(resolve => server.once('connection', resolve));
const closes = (peer: ServerSocket) => Promise.race([
  new Promise<boolean>(resolve => peer.once('close', () => resolve(true))),
  new Promise<boolean>(resolve => setTimeout(() => resolve(false), 1000)),
]);

test('the microphone is allowed for the app page only', () => {
  const check = (requestingUrl: string) => contents.checkPermission!(contents, 'media', requestingUrl,
    { requestingUrl, isMainFrame: true });
  assert.equal(check('http://localhost:5173/'), true);
  assert.equal(check('https://example.com/'), false);
});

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
  // 앱 쪽 소켓은 서버 쪽보다 늦게 닫힐 수 있다.
  for (let i = 0; i < 100 && sender.listenerCount('did-navigate') > 0; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(sender.listenerCount('did-navigate'), 0);
});

test('only paths chosen in a dialog can be overwritten', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sequencer-'));
  try {
    const secret = join(directory, 'other.json');
    await writeFile(secret, '{}');
    await assert.rejects(call('save-file-handle', { filePath: secret, content: '{"a":1}' }), /not chosen/);
    assert.equal(await readFile(secret, 'utf8'), '{}');

    chosen = join(directory, 'opened.json');
    await writeFile(chosen, '{}');
    await call('load-file', {});
    await call('save-file-handle', { filePath: chosen, content: '{"opened":1}' });
    assert.equal(await readFile(chosen, 'utf8'), '{"opened":1}');

    chosen = join(directory, 'saved.json');
    // 저장 대화상자는 MIDI 대상만 만듭니다. 거절한 경로는 덮어쓸 수 없습니다.
    await assert.rejects(call('save-file', { fileName: 'saved.json', content: '{}' }), /MIDI/);
    await assert.rejects(call('save-file-handle', { filePath: chosen, content: '{"saved":1}' }), /not chosen/);
    chosen = join(directory, 'derived.mid');
    await call('save-file', { fileName: chosen, content: new ArrayBuffer(4), isBinary: true });
    await call('save-file-handle', { filePath: chosen, content: new ArrayBuffer(2), isBinary: true });
    assert.equal((await readFile(chosen)).length, 2);

    chosen = null;
    await call('load-file', {});
    await assert.rejects(call('save-file-handle', { filePath: secret, content: '{}' }), /not chosen/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('events that arrive before listeners are delivered, and a failed send is reported', async () => {
  let connectionId = '';
  invoke = async (channel, args) => {
    if (channel === 'ws-connect') connectionId = (args as { connectionId: string }).connectionId;
    if (channel === 'ws-send') throw new Error('WebSocket is not connected');
  };
  const emit = (channel: string, payload: object = {}) => ipcListeners.get(channel)!({}, { connectionId, ...payload });
  Object.assign(globalThis, { window: { electronAPI: {
    ...api,
    wsConnect: async (target: string) => {
      const id = await (api.wsConnect as (url: string) => Promise<string>)(target);
      emit('ws-message', { data: 'first' });
      return id;
    },
  } } });
  try {
    const socket = await new ElectronTransport().connectWebSocket(url);
    emit('ws-message', { data: 'second' });
    const received: string[] = [];
    const errors: string[] = [];
    socket.onerror = error => errors.push(error.message);
    socket.onmessage = event => received.push(event.data);
    assert.deepEqual(received, ['first', 'second']);
    socket.send('x');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(errors, ['WebSocket is not connected']);
    assert.equal(socket.readyState, 3);
  } finally { Reflect.deleteProperty(globalThis, 'window'); }
});

test('a socket that closes before the listeners are set is not reported as open', async () => {
  let connectionId = '';
  invoke = async (channel, args) => {
    if (channel !== 'ws-connect') return;
    connectionId = (args as { connectionId: string }).connectionId;
    ipcListeners.get('ws-close-event')!({}, { connectionId });
  };
  Object.assign(globalThis, { window: { electronAPI: api } });
  try {
    const socket = await new ElectronTransport().connectWebSocket(url);
    assert.equal(socket.readyState, 3);
  } finally { Reflect.deleteProperty(globalThis, 'window'); }
});

test('grants MIDI to the app page only and leaves other permissions at the default', () => {
  const decide = (permission: string, requestingUrl: string) => {
    let granted: boolean | undefined;
    contents.permissionHandler!(contents, permission, value => { granted = value; }, { requestingUrl });
    return granted;
  };
  assert.equal(decide('midi', 'http://localhost:5173/'), true);
  assert.equal(decide('midi', 'https://example.com/'), false);
  assert.equal(decide('midi', ''), false);
  // Electron은 SysEx 없는 요청도 midiSysex로 묻는다.
  assert.equal(decide('midiSysex', 'http://localhost:5173/'), true);
  assert.equal(decide('midiSysex', 'https://example.com/'), false);
  assert.equal(decide('media', 'https://example.com/'), false);
  for (const other of ['clipboard-read', 'notifications']) assert.equal(decide(other, 'https://example.com/'), true);
  const packaged = 'file:///C:/app/resources/app.asar/dist/index.html';
  assert.equal(decidePermission('midi', `${packaged}#/qa`, packaged), true);
  assert.equal(decidePermission('midi', 'file:///C:/Users/other.html', packaged), false);
  assert.equal(decidePermission('midi', 'http://localhost:5173/', packaged), false);
});
