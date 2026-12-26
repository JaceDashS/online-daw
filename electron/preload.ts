import type { LoadedFile } from '../src/types/electron';
import { contextBridge, ipcRenderer } from 'electron';

type WsListeners = {
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: (error: Error) => void;
  onclose?: () => void;
};

// WebSocket 연결 관리 (connectionId -> 이벤트 리스너)
const wsEventListeners = new Map<string, WsListeners>();
// 렌더러가 리스너를 등록하기 전에 도착한 이벤트
const wsPendingEvents = new Map<string, Array<(listeners: WsListeners) => void>>();

function deliver(connectionId: string, event: (listeners: WsListeners) => void) {
  const listeners = wsEventListeners.get(connectionId);
  if (listeners) event(listeners);
  else wsPendingEvents.get(connectionId)?.push(event);
}

// IPC 이벤트 리스너 등록
ipcRenderer.on('ws-open', (event, { connectionId }: { connectionId: string }) => {
  deliver(connectionId, listeners => listeners.onopen?.());
});

ipcRenderer.on('ws-message', (event, { connectionId, data }: { connectionId: string; data: string }) => {
  deliver(connectionId, listeners => listeners.onmessage?.({ data }));
});

ipcRenderer.on('ws-error', (event, { connectionId, error }: { connectionId: string; error: string }) => {
  deliver(connectionId, listeners => listeners.onerror?.(new Error(error)));
});

ipcRenderer.on('ws-close-event', (event, { connectionId }: { connectionId: string }) => {
  deliver(connectionId, listeners => {
    listeners.onclose?.();
    wsEventListeners.delete(connectionId);
  });
});

contextBridge.exposeInMainWorld('electronAPI', {
  saveFile: (options: { fileName: string; content: string | ArrayBuffer; isBinary?: boolean }) =>
    ipcRenderer.invoke('save-file', options),
  
  loadFile: (options: { filters?: Array<{ name: string; extensions: string[] }> }): Promise<LoadedFile> =>
    ipcRenderer.invoke('load-file', options),
  
  saveFileHandle: (options: { filePath: string; content: string | ArrayBuffer; isBinary?: boolean }) =>
    ipcRenderer.invoke('save-file-handle', options),
  
  songFolder: {
    create: (name: string) => ipcRenderer.invoke('song-folder-create', { name }),
    open: () => ipcRenderer.invoke('song-folder-open'),
    size: (id: string, file: string) => ipcRenderer.invoke('song-folder-size', { id, file }),
    read: (id: string, file: string) => ipcRenderer.invoke('song-folder-read', { id, file }),
    write: (id: string, file: string, data: ArrayBuffer) => ipcRenderer.invoke('song-folder-write', { id, file, data }),
    remove: (id: string, file: string) => ipcRenderer.invoke('song-folder-remove', { id, file }),
  },

  // HTTP 요청
  httpRequest: async (options: {
    requestId: string;
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  }) => {
    const response = await ipcRenderer.invoke('http-request', options);
    const body = typeof response?.body === 'string' ? response.body : '';
    return {
      ok: !!response?.ok,
      status: typeof response?.status === 'number' ? response.status : 0,
      json: async () => {
        try {
          return JSON.parse(body);
        } catch (error) {
          throw error instanceof Error ? error : new Error('Invalid JSON response');
        }
      },
      text: async () => body,
    };
  },
  
  // WebSocket 연결
  httpRequestCancel: (requestId: string) => ipcRenderer.send('http-request-cancel', requestId),

  wsConnect: async (url: string): Promise<string> => {
    const connectionId = `ws-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    wsPendingEvents.set(connectionId, []);
    try {
      await ipcRenderer.invoke('ws-connect', { connectionId, url });
    } catch (error) {
      wsPendingEvents.delete(connectionId);
      throw error;
    }
    return connectionId;
  },
  
  // WebSocket 메시지 전송
  wsSend: (connectionId: string, data: string) => {
    ipcRenderer.invoke('ws-send', { connectionId, data }).catch((error: unknown) => {
      deliver(connectionId, listeners =>
        listeners.onerror?.(error instanceof Error ? error : new Error(String(error))));
    });
  },
  
  // WebSocket 연결 종료
  wsClose: (connectionId: string) => {
    ipcRenderer.invoke('ws-close', { connectionId });
    wsEventListeners.delete(connectionId);
    wsPendingEvents.delete(connectionId);
  },
  
  // WebSocket 이벤트 리스너 등록
  wsSetListeners: (connectionId: string, listeners: WsListeners) => {
    wsEventListeners.set(connectionId, listeners);
    const pending = wsPendingEvents.get(connectionId) ?? [];
    wsPendingEvents.delete(connectionId);
    pending.forEach(event => event(listeners));
  },
});

// Electron 플래그 추가
contextBridge.exposeInMainWorld('__ELECTRON__', true);

