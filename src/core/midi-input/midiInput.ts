/**
 * Web MIDI 입력 장치 관리. 권한 요청, 장치 선택, 연결과 분리를 맡습니다.
 * 권한은 `connect()`를 부를 때만 묻고, 이미 허용된 경우에만 `autoConnect()`가 연결합니다.
 */
import { parseMidiMessage, type MidiInputMessage } from './midiMessages';

export type MidiInputStatus = 'unsupported' | 'idle' | 'requesting' | 'denied' | 'no-device' | 'connected';

export interface MidiDevice { id: string; name: string }

export interface MidiInputState {
  status: MidiInputStatus;
  devices: MidiDevice[];
  /** null이면 모든 입력입니다. */
  selectedId: string | null;
}

/** `MIDIAccess`와 `MIDIInput`에서 쓰는 부분만 적어, 테스트가 가짜를 넣을 수 있게 합니다. */
export interface MidiPort {
  id: string;
  name?: string | null;
  state?: string;
  onmidimessage: ((event: { data: ArrayLike<number> | null; timeStamp: number }) => void) | null;
}
export interface MidiAccessLike {
  inputs: { forEach(callback: (port: MidiPort) => void): void };
  onstatechange: ((event: unknown) => void) | null;
}

export interface MidiInputEnvironment {
  requestAccess: (() => Promise<MidiAccessLike>) | null;
  /** 저장해 둔 권한 상태. 알 수 없으면 null */
  queryPermission(): Promise<string | null>;
  loadDevice(): string | null;
  saveDevice(id: string | null): void;
}

export type MidiMessageListener = (message: MidiInputMessage, timeStamp: number, inputId: string) => void;

export class MidiInput {
  private environment: MidiInputEnvironment;
  private access: MidiAccessLike | null = null;
  private state: MidiInputState;
  private listening = new Map<string, MidiPort>();
  private stateListeners = new Set<() => void>();
  private messageListeners = new Set<MidiMessageListener>();
  private lostListeners = new Set<() => void>();
  private pending: Promise<void> | null = null;

  constructor(environment: MidiInputEnvironment) {
    this.environment = environment;
    this.state = {
      status: environment.requestAccess ? 'idle' : 'unsupported',
      devices: [],
      selectedId: environment.loadDevice(),
    };
  }

  getState = (): MidiInputState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => { this.stateListeners.delete(listener); };
  };

  onMessage(listener: MidiMessageListener): () => void {
    this.messageListeners.add(listener);
    return () => { this.messageListeners.delete(listener); };
  }

  /** 듣던 장치가 빠지거나 선택에서 제외되면 알립니다. 그 장치의 note off는 오지 않습니다. */
  onDeviceLost(listener: () => void): () => void {
    this.lostListeners.add(listener);
    return () => { this.lostListeners.delete(listener); };
  }

  async autoConnect(): Promise<void> {
    if (this.state.status !== 'idle') return;
    const permission = await this.environment.queryPermission();
    if (permission === 'granted') await this.connect();
    else if (permission === 'denied' && this.state.status === 'idle') this.update({ status: 'denied' });
  }

  connect(): Promise<void> {
    const request = this.environment.requestAccess;
    if (!request || this.access) return Promise.resolve();
    if (this.pending) return this.pending;
    this.update({ status: 'requesting' });
    this.pending = request().then(access => {
      this.access = access;
      access.onstatechange = () => this.refresh();
      this.refresh();
    }, () => {
      this.update({ status: 'denied' });
    }).finally(() => { this.pending = null; });
    return this.pending;
  }

  selectDevice(id: string | null): void {
    this.environment.saveDevice(id);
    this.update({ selectedId: id });
    if (this.access) this.refresh();
  }

  private refresh(): void {
    const ports: MidiPort[] = [];
    this.access!.inputs.forEach(port => {
      if (port.state !== 'disconnected') ports.push(port);
    });
    const { selectedId } = this.state;
    const active = ports.filter(port => selectedId === null || port.id === selectedId);
    const activeIds = new Set(active.map(port => port.id));
    let lost = false;
    for (const [id, port] of this.listening) {
      if (activeIds.has(id)) continue;
      port.onmidimessage = null;
      this.listening.delete(id);
      lost = true;
    }
    for (const port of active) {
      // 다시 꽂은 장치는 같은 ID의 다른 객체일 수 있어 매번 붙인다.
      port.onmidimessage = event => {
        const message = parseMidiMessage(event.data);
        if (!message) return;
        for (const listener of this.messageListeners) listener(message, event.timeStamp, port.id);
      };
      this.listening.set(port.id, port);
    }
    if (lost) for (const listener of this.lostListeners) listener();
    this.update({
      status: active.length ? 'connected' : 'no-device',
      devices: ports.map(port => ({ id: port.id, name: port.name || 'MIDI input' })),
    });
  }

  private update(changes: Partial<MidiInputState>): void {
    this.state = { ...this.state, ...changes };
    for (const listener of this.stateListeners) listener();
  }
}

const DEVICE_KEY = 'midi-input-device';
const CONNECTED_KEY = 'midi-input-connected';

export function browserMidiEnvironment(): MidiInputEnvironment {
  const request = typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'
    ? async () => {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      try {
        localStorage.setItem(CONNECTED_KEY, '1');
      } catch {
        // 저장할 수 없으면 다음에 다시 메뉴를 열어 연결한다.
      }
      return access as unknown as MidiAccessLike;
    }
    : null;
  return {
    requestAccess: request,
    async queryPermission() {
      try {
        // Electron은 묻지 않고도 granted이므로, 한 번도 연결한 적이 없으면 켤 때 요청하지 않는다.
        if (window.__ELECTRON__ && !localStorage.getItem(CONNECTED_KEY)) return 'prompt';
        const status = await navigator.permissions.query({ name: 'midi' as PermissionName });
        return status.state;
      } catch {
        return null;
      }
    },
    loadDevice() {
      try {
        return localStorage.getItem(DEVICE_KEY);
      } catch {
        return null;
      }
    },
    saveDevice(id) {
      try {
        if (id === null) localStorage.removeItem(DEVICE_KEY);
        else localStorage.setItem(DEVICE_KEY, id);
      } catch {
        // 저장할 수 없으면 이번 실행에만 적용한다.
      }
    },
  };
}
