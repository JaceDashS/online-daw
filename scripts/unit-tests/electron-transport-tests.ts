import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { test, mock } from 'node:test';
import { HttpRequestRegistry } from '../../electron/httpRequest';
import { ElectronTransport } from '../../src/transport/ElectronTransport';
import { SignalingClient } from '../../src/core/sync/SignalingClient';
import { setTransport, resetTransport, type IWebSocket } from '../../src/transport';

test('signaling settles once, rejects early close and pending platform timeout, and ignores disconnected sockets', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousApi = process.env.VITE_API_URL;
  process.env.VITE_API_URL = 'https://example.test';
  mock.timers.enable({ apis: ['setTimeout'] });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout } });
  const makeSocket = (readyState = 1) => {
    let closed = 0;
    let handler: (() => void) | null = null;
    const socket: IWebSocket = {
      readyState, send() {}, close() { closed++; },
      get onopen() { return handler; },
      set onopen(value) { handler = value; if (readyState === 1) queueMicrotask(() => value?.()); },
      onmessage: null, onerror: null, onclose: null,
    };
    return { socket, closed: () => closed };
  };
  let next!: Promise<IWebSocket>;
  let connects = 0;
  setTransport({ request: async () => { throw new Error('Unexpected HTTP'); }, connectWebSocket: () => { connects++; return next; } });
  const client = new SignalingClient();
  const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  try {
    const open = makeSocket(); next = Promise.resolve(open.socket);
    let restores = 0;
    Object.assign(client, { roomCode: '1234' });
    client.onRoomRestore(async () => { restores++; });
    await client.connect(); await flush();
    assert.equal(restores, 1);
    const staleOpen = open.socket.onopen;
    const staleClose = open.socket.onclose;
    const staleMessage = open.socket.onmessage;
    let messages = 0; client.onMessage('connected', () => messages++);
    client.disconnect();
    staleOpen?.(); staleClose?.(); staleMessage?.({ data: '{"action":"connected"}' });
    mock.timers.tick(60000); await flush();
    assert.equal(connects, 1); assert.equal(messages, 0); assert.equal(client.connected, false);
    assert.equal(open.closed(), 1);

    const early = makeSocket(0); next = Promise.resolve(early.socket);
    const connecting = client.connect();
    const closed = assert.rejects(connecting, /closed before/);
    await flush(); early.socket.onclose?.(); await closed;
    client.disconnect();

    let finish!: (socket: IWebSocket) => void;
    next = new Promise(resolve => { finish = resolve; });
    const pending = client.connect();
    const timedOut = assert.rejects(pending, /timeout/);
    await flush(); mock.timers.tick(10000); await timedOut;
    client.disconnect();
    const late = makeSocket(); finish(late.socket); await flush();
    assert.equal(late.closed(), 1); assert.equal(client.connected, false);

    next = new Promise(resolve => { finish = resolve; });
    const canceled = client.connect();
    const rejected = assert.rejects(canceled, /canceled/);
    await flush(); client.disconnect(); await rejected;
    const canceledLate = makeSocket(); finish(canceledLate.socket); await flush();
    assert.equal(canceledLate.closed(), 1);

    const recovered = makeSocket(); next = Promise.resolve(recovered.socket);
    await client.connect();
    const replacement = makeSocket(); next = Promise.resolve(replacement.socket);
    recovered.socket.onclose?.();
    mock.timers.tick(1000); await flush();
    assert.equal(client.connected, true);
    assert.equal(replacement.closed(), 0);
    client.disconnect();
  } finally {
    client.disconnect(); resetTransport(); mock.timers.reset();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousApi === undefined) delete process.env.VITE_API_URL;
    else process.env.VITE_API_URL = previousApi;
  }
});

class Owner extends EventEmitter {
  isDestroyed() { return false; }
}

test('native HTTP handles UTF8, cancellation isolation, total deadlines, disposal and broken bodies', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/ok') {
      const bytes = Buffer.from('가나다');
      res.write(bytes.subarray(0, 1));
      setTimeout(() => res.end(bytes.subarray(1)), 5);
    } else if (req.url === '/broken') {
      res.writeHead(200, { 'content-length': '100' });
      res.write('partial');
      setTimeout(() => res.destroy(), 5);
    } else if (req.url === '/body') { res.writeHead(200); res.write('partial'); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  const registry = new HttpRequestRegistry(100);
  const owner = new Owner();
  try {
    assert.deepEqual(await registry.request(owner, { requestId: 'ok', url: url + '/ok' }), { ok: true, status: 200, body: '가나다' });
    assert.equal(owner.listenerCount('destroyed'), 0);
    for (const path of ['/headers', '/body']) {
      await assert.rejects(registry.request(owner, { requestId: path, url: url + path }), /timed out/);
      assert.equal(owner.listenerCount('destroyed'), 0);
    }
    await assert.rejects(registry.request(owner, { requestId: 'broken', url: url + '/broken' }), /aborted|closed|reset/);
    const other = new Owner();
    const a = registry.request(owner, { requestId: 'same', url });
    const b = registry.request(other, { requestId: 'same', url });
    registry.cancel(owner, 'same');
    await assert.rejects(a, /aborted/);
    other.emit('destroyed');
    await assert.rejects(b, /destroyed/);
    registry.cancel(owner, 'same');
    await registry.request(owner, { requestId: 'same', url: url + '/ok' });
    assert.equal(owner.listenerCount('destroyed'), 0);
    assert.equal(other.listenerCount('destroyed'), 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('Electron transport aborts locally immediately and sends a request-scoped cancel', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const calls: string[] = [];
  let complete!: (value: unknown) => void;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: {
    httpRequest: ({ requestId }: { requestId: string }) => {
      calls.push(requestId);
      return new Promise(resolve => { complete = resolve; });
    },
    httpRequestCancel: (id: string) => calls.push('cancel:' + id),
  } } });
  try {
    const transport = new ElectronTransport();
    const before = new AbortController(); before.abort();
    await assert.rejects(transport.request({ url: 'http://example.test', signal: before.signal }), { name: 'AbortError' });
    assert.equal(calls.length, 0);
    const controller = new AbortController();
    const pending = transport.request({ url: 'http://example.test', signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.deepEqual(calls, [calls[0], 'cancel:' + calls[0]]);
    complete({ ok: true, status: 200, text: async () => 'late', json: async () => ({}) });
    await Promise.resolve();
    const after = new AbortController();
    const success = transport.request({ url: 'http://example.test', signal: after.signal });
    complete({ ok: true, status: 201, text: async () => 'done', json: async () => ({ saved: true }) });
    const response = await success;
    assert.equal(response.status, 201);
    assert.equal(await response.text(), 'done');
    assert.deepEqual(await response.json(), { saved: true });
    after.abort();
    assert.equal(calls.length, 3);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
