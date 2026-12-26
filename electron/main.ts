import { allowPermission } from './mediaPermissions.js';
import { decodeSelectedFile } from './loadedFile.js';
import { atomicWriteFile } from './atomicWrite.js';
import { createSongFolders } from './songFolders.js';
import { decidePermission } from './midiPermission.js';
import { app, BrowserWindow, ipcMain, dialog, Menu, type WebContents } from 'electron';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { WebSocket } from 'ws';
import { HttpRequestRegistry, type HttpRequestOptions } from './httpRequest.js';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// .env 파일 로드 (실행 모드에 따라 .env.development / .env.production)
const envFileName = app.isPackaged ? '.env.production' : '.env.development';
const envCandidates = [
  // 빌드 앱 실행 위치(실행 파일과 같은 폴더)
  join(dirname(app.getPath('exe')), envFileName),
  // 빌드된 앱의 resources 디렉토리 상위
  join(app.getAppPath(), '..', envFileName),
  // 현재 작업 디렉토리
  join(process.cwd(), envFileName),
  // 개발 모드 기준
  join(__dirname, '..', envFileName),
];

const envPath = envCandidates.find((candidate) => existsSync(candidate));
if (envPath) {
  dotenv.config({ path: envPath });
  console.log('[main] Loaded env file:', envPath);
} else {
  console.warn(`[main] ${envFileName} not found in expected paths`);
}

function parseBooleanEnv(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.split('#')[0].trim().toLowerCase();
  return normalized === 'true';
}

let mainWindow: BrowserWindow | null = null;

// WebSocket 연결 관리
const wsConnections = new Map<string, WebSocket>();

function createWindow() {
  // 패키징 여부로 dev/prod를 판단해야 함.
  // (NODE_ENV는 사용자 시스템 환경변수에 의해 패키징 앱에서도 'development'로 들어올 수 있음)
  const isDev = !app.isPackaged;
  
  // 환경 변수로 개발자 도구 제어 (기본값: false)
  const enableDevTools = parseBooleanEnv(process.env.ENABLE_DEVTOOLS);

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 1200, // 최소 창 너비
    minHeight: 800, // 최소 창 높이
    autoHideMenuBar: true, // 메뉴 바 자동 숨김
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      devTools: enableDevTools,
    },
  });

  // 메뉴 설정: DevTools 활성화 시에만 메뉴 추가 (키보드 단축키 사용 가능)
  if (enableDevTools) {
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'View',
        submenu: [
          {
            label: 'Toggle Developer Tools',
            accelerator: process.platform === 'darwin' ? 'Alt+Cmd+I' : 'Ctrl+Shift+I',
            click: () => {
              const focusedWindow = BrowserWindow.getFocusedWindow();
              if (focusedWindow) {
                focusedWindow.webContents.toggleDevTools();
              }
            }
          }
        ]
      }
    ];
    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
  } else {
    // 메뉴 완전히 제거 (Alt 키로도 나타나지 않음)
    Menu.setApplicationMenu(null);
  }

  restrictPermissions(mainWindow, isDev ? 'http://localhost:5173' : pathToFileURL(join(app.getAppPath(), 'dist', 'index.html')).href);

  // 개발 모드에서는 Vite dev server 사용 (HMR 지원)
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    // 개발 모드에서도 환경 변수로 제어 가능
    if (enableDevTools) {
      mainWindow.webContents.openDevTools();
    }
  } else {
    // 프로덕션/빌드 모드에서는 빌드된 파일 사용 (네이티브)
    // electron-builder로 빌드하면 dist/가 app.asar/dist/로 패키징됨
    const appPath = app.getAppPath();
    const indexPath = join(appPath, 'dist', 'index.html');
    mainWindow.loadFile(indexPath);
    
    // 프로덕션 모드에서도 환경 변수로 개발자 도구 활성화 가능
    if (enableDevTools) {
      mainWindow.webContents.openDevTools();
    }
  }

  mainWindow.on('closed', () => { mainWindow = null; });

  // 렌더러의 beforeunload는 Electron에서 창을 말없이 붙잡으므로 여기서 묻습니다.
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    const leave = dialog.showMessageBoxSync(mainWindow!, {
      type: 'warning',
      buttons: ['Cancel', 'Close anyway'],
      defaultId: 0,
      cancelId: 0,
      message: 'Unsaved sound will be lost',
      detail: 'This project has sound that has not been saved to disk.',
    }) === 1;
    // preventDefault는 렌더러의 막기를 무시하고 닫는다는 뜻입니다.
    if (leave) event.preventDefault();
  });

  // 로드 실패/크래시 디버깅을 위한 최소 로그
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
     
    console.error('[main] did-fail-load', { errorCode, errorDescription, validatedURL });
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
     
    console.error('[main] render-process-gone', details);
  });
}

/** MIDI, 마이크, 출력 장치는 앱의 페이지에만 허용합니다. 한 세션에는 처리기를 하나만 둘 수 있습니다. */
function restrictPermissions(window: BrowserWindow, appUrl: string) {
  const isMain = (contents: WebContents | null) => contents !== null && contents === window.webContents;
  const { session } = window.webContents;
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(decidePermission(permission, details.requestingUrl, appUrl) && allowPermission({
      permission,
      url: details.requestingUrl,
      isMainWindow: isMain(contents),
      isMainFrame: details.isMainFrame,
      mediaTypes: 'mediaTypes' in details ? details.mediaTypes : undefined,
    }, appUrl));
  });
  session.setPermissionCheckHandler((contents, permission, _origin, details) => {
    const url = details.requestingUrl ?? contents?.getURL() ?? '';
    return decidePermission(permission, url, appUrl) && allowPermission({
      permission,
      url,
      isMainWindow: isMain(contents),
      isMainFrame: details.isMainFrame,
      mediaTypes: details.mediaType === 'video' ? ['video'] : undefined,
    }, appUrl);
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// 이번 실행에서 사용자가 열기·저장 대화상자로 고른 경로만 덮어쓸 수 있습니다.
const chosenPaths = new Set<string>();

// MIDI 저장 대상 선택 IPC 핸들러
ipcMain.handle('save-file', async (event, { fileName, content }) => {
  const { filePath, canceled } = await dialog.showSaveDialog(mainWindow!, {
    defaultPath: fileName,
    filters: [{ name: 'MIDI Files', extensions: ['mid', 'midi'] }],
  });

  if (canceled || !filePath) {
    return { canceled: true };
  }

  await atomicWriteFile(filePath, Buffer.from(content), { format: 'midi' });
  chosenPaths.add(filePath);
  return { canceled: false, filePath };
});

// 노래 폴더 IPC 핸들러
const songFolders = createSongFolders();
const chooseDirectory = async (title: string, buttonLabel: string) => {
  const { filePaths, canceled } = await dialog.showOpenDialog(mainWindow!, {
    title,
    buttonLabel,
    properties: ['openDirectory', 'createDirectory'],
  });
  return canceled ? undefined : filePaths[0];
};
ipcMain.handle('song-folder-create', async (event, { name }) => {
  const parent = await chooseDirectory('Choose where to make the project folder', 'Save here');
  return parent ? songFolders.create(parent, name) : null;
});
ipcMain.handle('song-folder-open', async () => {
  const folder = await chooseDirectory('Choose a project folder', 'Open');
  return folder ? songFolders.allow(folder) : null;
});
ipcMain.handle('song-folder-size', (event, { id, file }) => songFolders.size(id, file));
ipcMain.handle('song-folder-read', (event, { id, file }) => songFolders.read(id, file));
ipcMain.handle('song-folder-write', (event, { id, file, data }) => songFolders.write(id, file, data));
ipcMain.handle('song-folder-remove', (event, { id, file }) => songFolders.remove(id, file));

// 파일 로드 IPC 핸들러
ipcMain.handle('load-file', async (event, { filters }) => {
  const { filePaths, canceled } = await dialog.showOpenDialog(mainWindow!, {
    filters: filters || [{ name: 'All Files', extensions: ['*'] }],
    properties: ['openFile'],
  });

  if (canceled || filePaths.length === 0) {
    return { canceled: true };
  }

  const filePath = filePaths[0];
  const content = await readFile(filePath);
  const loaded = decodeSelectedFile(filePath, content);
  chosenPaths.add(filePath);
  return loaded;
});

// 파일 핸들 저장 (덮어쓰기용)
ipcMain.handle('save-file-handle', async (event, { filePath, content, isBinary = false }) => {
  if (!chosenPaths.has(filePath)) {
    throw new Error('Save destination was not chosen in a file dialog');
  }
  if (isBinary) {
    const buffer = Buffer.from(content);
    await atomicWriteFile(filePath, buffer, { format: 'midi' });
  } else {
    await atomicWriteFile(filePath, content, { format: 'json' });
  }
  return { success: true };
});

// HTTP 요청 IPC 핸들러
const httpRequests = new HttpRequestRegistry();
ipcMain.handle('http-request', (event, options: HttpRequestOptions) => httpRequests.request(event.sender, options));
ipcMain.on('http-request-cancel', (event, requestId: string) => { httpRequests.cancel(event.sender, requestId); });

// WebSocket 연결 IPC 핸들러
ipcMain.handle('ws-connect', async (event, { connectionId, url }: { connectionId: string; url: string }) => {
  const owner = event.sender;
  return new Promise((resolve, reject) => {
    try {
      const ws = new WebSocket(url);
      // 연결 중에도 정리할 수 있도록 생성 직후 등록합니다.
      wsConnections.set(connectionId, ws);
      const notify = (channel: string, payload: object = {}) => {
        if (!owner.isDestroyed()) owner.send(channel, { connectionId, ...payload });
      };
      // 새로고침하거나 창이 사라진 렌더러의 연결은 서버에서도 닫아야 합니다.
      const dispose = () => ws.close();
      owner.on('did-navigate', dispose);
      owner.on('destroyed', dispose);

      // 타임아웃 처리 (10초)
      const timeout = setTimeout(() => {
        if (ws.readyState === WebSocket.CONNECTING) {
          reject(new Error('WebSocket connection timeout'));
          ws.close();
        }
      }, 10000);

      ws.on('open', () => {
        clearTimeout(timeout);
        notify('ws-open');
        resolve(undefined);
      });

      ws.on('message', (data: Buffer) => {
        notify('ws-message', { data: data.toString() });
      });

      ws.on('error', (error) => {
        notify('ws-error', { error: error.message || 'WebSocket error' });
        reject(error);
      });

      ws.on('close', () => {
        clearTimeout(timeout);
        owner.removeListener('did-navigate', dispose);
        owner.removeListener('destroyed', dispose);
        notify('ws-close-event');
        wsConnections.delete(connectionId);
      });
    } catch (error) {
      reject(error);
    }
  });
});

// WebSocket 메시지 전송 IPC 핸들러
ipcMain.handle('ws-send', (event, { connectionId, data }: { connectionId: string; data: string }) => {
  const ws = wsConnections.get(connectionId);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(data);
  } else {
    throw new Error(`WebSocket ${connectionId} is not connected`);
  }
});

// WebSocket 연결 종료 IPC 핸들러
ipcMain.handle('ws-close', (event, { connectionId }: { connectionId: string }) => {
  const ws = wsConnections.get(connectionId);
  if (ws) {
    ws.close();
    wsConnections.delete(connectionId);
  }
});
