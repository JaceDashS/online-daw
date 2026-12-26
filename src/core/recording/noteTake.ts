/**
 * 녹음 한 번에 친 음과 페달을 곡의 tick으로 모읍니다. 시각 변환과 저장은 밖에서 합니다.
 * 반복 녹음은 회차(`pass`)로 구분하며, 회차를 넘긴 음과 페달은 구간 끝에서 끊습니다.
 */
import type { MidiNote } from '../../types/project';

export interface LoopTicks { startTick: number; endTick: number }
export interface TakePosition { pass: number; tick: number; loop: LoopTicks | null }
export interface PedalRange { channel: number; value: number; startTick: number; endTick: number }
export interface TakeResult { notes: MidiNote[]; pedals: PedalRange[] }

export interface TakeOptions {
  startTick: number;
  /** 이 tick부터 시작 직전에 친 음을 시작 위치의 음으로 받습니다. */
  earliestTick: number;
  /** 음의 시작을 맞출 격자. null이면 친 그대로 둡니다. */
  quantizeStep: number | null;
  pedals?: ReadonlyArray<{ channel: number; value: number }>;
}

interface HeldNote {
  pitch: number;
  velocity: number;
  channel: number;
  pass: number;
  /** 실제로 누른 회차. 구간 끝으로 맞춘 음은 `pass`보다 하나 작습니다. */
  pressedPass: number;
  loop: LoopTicks | null;
  /** 실제로 누른 tick. 시작 전에 누른 음의 길이를 지키는 데 씁니다. */
  pressedTick: number;
  /** 시작 위치 앞으로는 가지 않는, 누른 tick */
  onTick: number;
  startTick: number;
}

export class NoteTake {
  private options: TakeOptions;
  private pass = 0;
  private opened = false;
  private held = new Map<string, HeldNote>();
  private notes: Array<MidiNote & { pass: number }> = [];
  private down = new Map<number, number>();
  private open = new Map<number, PedalRange>();
  private pedals: PedalRange[] = [];

  constructor(options: TakeOptions) {
    this.options = options;
    for (const { channel, value } of options.pedals ?? []) this.down.set(channel, value);
  }

  get startTick(): number {
    return this.options.startTick;
  }

  /** 지금 위치를 알립니다. 반복을 넘었으면 누르고 있던 것을 구간 끝에서 끊습니다. */
  advance(position: TakePosition): void {
    if (!this.accepts(position)) return;
    this.openPedals();
    if (position.pass <= this.pass) return;
    for (const [key, note] of this.held) {
      const loop = note.loop ?? position.loop;
      if (note.pass >= position.pass || !loop) continue;
      this.held.delete(key);
      this.push(note, loop.endTick);
    }
    const loop = position.loop;
    for (let pass = this.pass; loop && pass < position.pass; pass++) {
      for (const range of this.open.values()) {
        this.closePedal(range, loop.endTick);
        this.open.set(range.channel, { ...range, startTick: loop.startTick, endTick: loop.startTick });
      }
    }
    this.pass = position.pass;
  }

  noteOn(key: string, pitch: number, velocity: number, channel: number, position: TakePosition): void {
    this.noteOff(key, position);
    this.advance(position);
    if (!this.accepts(position)) return;
    const { quantizeStep, startTick } = this.options;
    let { pass } = position;
    const onTick = pass === 0 ? Math.max(startTick, position.tick) : position.tick;
    let start = quantizeStep ? Math.round(onTick / quantizeStep) * quantizeStep : onTick;
    // 구간 끝으로 맞춰진 음은 다음 회차의 첫 음이다.
    if (position.loop && start >= position.loop.endTick) {
      start = position.loop.startTick;
      pass += 1;
    }
    this.held.set(key, {
      pitch, velocity, channel, pass, pressedPass: position.pass, loop: position.loop, pressedTick: position.tick, onTick, startTick: Math.round(start),
    });
  }

  noteOff(key: string, position: TakePosition): void {
    this.advance(position);
    const note = this.held.get(key);
    if (!note) return;
    this.held.delete(key);
    this.push(note, this.endOf(note, position));
  }

  pedal(channel: number, value: number, position: TakePosition): void {
    this.advance(position);
    if (value >= 64) this.down.set(channel, value);
    else this.down.delete(channel);
    // 시작 전의 변화는 상태만 남기고, 시작할 때 밟고 있으면 시작 위치에 기록한다.
    if (!this.opened) return;
    const tick = Math.max(position.pass === 0 ? this.options.startTick : 0, position.tick);
    const range = this.open.get(channel);
    if (value >= 64 && !range) this.open.set(channel, { channel, value, startTick: tick, endTick: tick });
    else if (value < 64 && range) {
      this.closePedal(range, tick);
      this.open.delete(channel);
    }
  }

  /** 장치가 사라지거나 창이 포커스를 잃어 모든 건반을 뗀 것으로 봅니다. */
  releaseKeys(position: TakePosition, forgetPedals: boolean): void {
    for (const key of [...this.held.keys()]) this.noteOff(key, position);
    if (forgetPedals) for (const channel of [...this.down.keys()]) this.pedal(channel, 0, position);
  }

  /** 지금까지의 결과. 누르고 있는 음과 페달은 `position`에서 끝난 것으로 보여 줍니다. */
  preview(position: TakePosition): TakeResult {
    const notes = this.notes.map(({ pass: _pass, ...note }) => note);
    for (const note of this.held.values()) notes.push(this.toNote(note, this.endOf(note, position)));
    return { notes, pedals: [...this.pedals] };
  }

  /** 지금 위치보다 앞에서 이미 끝난 음. 반복 녹음에서 다시 들려줄 것들입니다. */
  playedBefore(position: TakePosition): TakeResult {
    const notes = this.notes
      .filter(note => note.pass < position.pass || (note.pass === position.pass && note.startTick < position.tick))
      .map(({ pass: _pass, ...note }) => note);
    return { notes, pedals: [...this.pedals] };
  }

  finish(position: TakePosition): TakeResult {
    this.advance(position);
    for (const key of [...this.held.keys()]) this.noteOff(key, position);
    for (const range of this.open.values()) this.closePedal(range, position.tick);
    this.open.clear();
    return { notes: this.notes.map(({ pass: _pass, ...note }) => note), pedals: this.pedals };
  }

  private accepts(position: TakePosition): boolean {
    return position.pass > 0 || position.tick >= this.options.earliestTick;
  }

  private openPedals(): void {
    if (this.opened) return;
    this.opened = true;
    const { startTick } = this.options;
    for (const [channel, value] of this.down) this.open.set(channel, { channel, value, startTick, endTick: startTick });
  }

  private closePedal(range: PedalRange, tick: number): void {
    if (tick > range.startTick) this.pedals.push({ ...range, endTick: tick });
  }

  /** 길이는 친 그대로 두고, 반복 구간 끝을 넘지 않게 합니다. */
  private endOf(note: HeldNote, position: TakePosition): number {
    // 구간 끝으로 맞춘 음은 누른 회차와 뗀 회차가 다를 수 있다.
    const wraps = note.loop ? Math.max(0, position.pass - note.pressedPass) : 0;
    const offTick = position.tick + (note.loop ? wraps * (note.loop.endTick - note.loop.startTick) : 0);
    const length = offTick > note.onTick ? offTick - note.onTick : offTick - note.pressedTick;
    const end = note.startTick + length;
    return note.loop ? Math.min(end, note.loop.endTick) : end;
  }

  private toNote(note: HeldNote, endTick: number): MidiNote {
    return {
      note: note.pitch, velocity: note.velocity, channel: note.channel,
      startTick: note.startTick, durationTicks: Math.max(1, Math.round(endTick) - note.startTick),
    };
  }

  private push(note: HeldNote, endTick: number): void {
    this.notes.push({ ...this.toNote(note, endTick), pass: note.pass });
  }
}
