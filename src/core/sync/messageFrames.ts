import { generateUUID } from './utils/uuid';
import type { P2PMessage } from './types/p2p';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_FRAMES = 65536;
const encoder = new TextEncoder();
interface Frame {
  type: 'frame'; id: string; transfer: string; index: number; count: number; size: number; data: string;
}

export function encodeTransfer(message: P2PMessage, negotiated: number | undefined, capable: boolean): string[] {
  const payload = JSON.stringify(message);
  const bytes = encoder.encode(payload);
  const limit = negotiated && negotiated > 0 ? negotiated : 65536;
  if (bytes.length <= limit) return [payload];
  if (!capable) throw new Error('Update required to transfer this session.');
  if (bytes.length > MAX_BYTES) throw new Error('The collaboration transfer exceeds 64 MiB.');
  const transfer = generateUUID();
  const frame = (index: number, count: number, data: string): Frame =>
    ({ type: 'frame', id: transfer + '-' + index, transfer, index, count, size: bytes.length, data });
  const overhead = encoder.encode(JSON.stringify(frame(MAX_FRAMES, MAX_FRAMES, ''))).length;
  const chunk = 3 * Math.floor((Math.min(limit, 65536) - overhead) / 4);
  if (chunk <= 0 || Math.ceil(bytes.length / chunk) > MAX_FRAMES) throw new Error('Channel message limit too small.');
  const count = Math.ceil(bytes.length / chunk);
  return Array.from({ length: count }, (_, index) => {
    const piece = bytes.subarray(index * chunk, (index + 1) * chunk);
    return JSON.stringify(frame(index, count, btoa(String.fromCharCode(...piece))));
  });
}

export class FrameReceiver {
  private active?: { transfer: string; count: number; index: number; size: number; written: number; bytes: Uint8Array };
  private timer?: ReturnType<typeof setTimeout>;
  private readonly failed: () => void;
  constructor(failed: () => void) { this.failed = failed; }

  clear() {
    clearTimeout(this.timer);
    this.active = undefined;
  }

  receive(payload: string): P2PMessage | undefined {
    const message = JSON.parse(payload) as P2PMessage | Frame;
    if (message.type !== 'frame') {
      if (this.active) { this.clear(); this.failed(); return; }
      return message;
    }
    const { transfer, index, count, size, data } = message;
    try {
      if (!Number.isSafeInteger(count) || count < 1 || count > MAX_FRAMES || !Number.isSafeInteger(size) ||
          size < count || size > MAX_BYTES || typeof transfer !== 'string' || transfer.length > 128 ||
          typeof data !== 'string' || !data.length || data.length > 65536) throw new Error();
      if (index === 0 && !this.active) {
        this.active = { transfer, count, index: 0, size, written: 0, bytes: new Uint8Array(size) };
        this.timer = setTimeout(() => { this.clear(); this.failed(); }, 30000);
      }
      const part = this.active;
      if (!part || part.transfer !== transfer || part.index !== index || part.count !== count || part.size !== size) throw new Error();
      const chunk = atob(data);
      if (part.written + chunk.length > size) throw new Error();
      for (let i = 0; i < chunk.length; i++) part.bytes[part.written++] = chunk.charCodeAt(i);
      if (++part.index < count) return;
      if (part.written !== size) throw new Error();
      const complete = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(part.bytes)) as P2PMessage;
      this.clear();
      return complete;
    } catch {
      this.clear();
      this.failed();
    }
  }
}
