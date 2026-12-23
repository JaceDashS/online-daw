import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';

interface RequestOwner {
  isDestroyed(): boolean;
  once(event: 'destroyed', listener: () => void): unknown;
  removeListener(event: 'destroyed', listener: () => void): unknown;
}

export interface HttpRequestOptions {
  requestId: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

/** Owns native requests per renderer, with a total deadline covering the body. */
export class HttpRequestRegistry {
  private readonly requests = new Map<RequestOwner, Map<string, () => void>>();

  constructor(private readonly timeoutMs = 30_000) {}

  cancel(owner: RequestOwner, requestId: string): void {
    this.requests.get(owner)?.get(requestId)?.();
  }

  request(owner: RequestOwner, options: HttpRequestOptions): Promise<{ ok: boolean; status: number; body: string }> {
    return new Promise((resolve, reject) => {
      if (owner.isDestroyed()) { reject(new Error('Request sender destroyed')); return; }
      let owned = this.requests.get(owner);
      if (!owned) { owned = new Map(); this.requests.set(owner, owned); }
      if (!options.requestId || owned.has(options.requestId)) {
        if (!owned.size) this.requests.delete(owner);
        reject(new Error('Invalid or duplicate HTTP request ID')); return;
      }
      let req: ClientRequest | undefined;
      let response: IncomingMessage | undefined;
      let settled = false;
      const finish = (error?: Error, body?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        owner.removeListener('destroyed', destroyed);
        owned.delete(options.requestId);
        if (!owned.size) this.requests.delete(owner);
        if (error) {
          response?.destroy();
          req?.destroy();
          reject(error);
        } else {
          const status = response?.statusCode || 0;
          resolve({ ok: status >= 200 && status < 300, status, body: body || '' });
        }
      };
      const destroyed = () => finish(new Error('Request sender destroyed'));
      const timer = setTimeout(() => finish(new Error('HTTP request timed out')), this.timeoutMs);
      owned.set(options.requestId, () => finish(new Error('HTTP request aborted')));
      owner.once('destroyed', destroyed);
      try {
        const url = new URL(options.url);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Unsupported HTTP protocol');
        req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
          method: options.method || 'GET', headers: options.headers || {},
        }, res => {
          response = res;
          if (settled) { res.destroy(); return; }
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('error', error => finish(error));
          res.on('aborted', () => finish(new Error('HTTP response aborted')));
          res.on('end', () => finish(undefined, Buffer.concat(chunks).toString('utf8')));
          res.on('close', () => { if (!res.complete) finish(new Error('HTTP response closed prematurely')); });
        });
        req.on('error', error => finish(error));
        req.end(options.body);
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
}
