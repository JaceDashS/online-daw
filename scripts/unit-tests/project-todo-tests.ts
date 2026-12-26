import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repairTodos, TODO_MAX_ITEMS } from '../../src/domain/todos';
import { addTodo, getTodos, moveTodo, removeTodo, renameTodo, setTodoCompleted } from '../../src/store/actions/todoActions';
import { getDocumentGeneration, getProject, setProject, checkLoadableProject } from '../../src/store/projectState';
import { subscribeToProjectChanges, subscribeToMidiNoteChanges, subscribeToMidiPartChanges, subscribeToTrackChanges, notifyProjectChange } from '../../src/store/projectEvents';
import { detectProjectChanges } from '../../src/core/recovery/recoveryChangeDetector';
import { toRecoveryRecords, fromRecoveryRecords } from '../../src/core/recovery/recoveryRecords';
import { addNoteToMidiPart } from '../../src/store/actions/noteActions';
import { undoMidiPart, redoMidiPart } from '../../src/store/projectStore';
import { playbackController } from '../../src/core/audio/PlaybackController';
import { importMidiFileToProject } from '../../src/core/midi/MidiParser';
import { exportProjectToMidiFile } from '../../src/core/midi/MidiExporter';
import { toastStore } from '../../src/utils/toastStore';
import type { Project, ProjectTodo } from '../../src/types/project';

const DATE = '2026-01-02T03:04:05.000Z';
const todo = (id: string, extra: Partial<ProjectTodo> = {}): ProjectTodo =>
  ({ id, title: `title ${id}`, completed: false, createdAt: DATE, updatedAt: DATE, ...extra });
const project = (todos?: unknown): Project => ({
  version: 2,
  timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
  tracks: [{ id: 't', name: 'Lead', instrument: 'piano', volume: 0.8, pan: 0, effects: [], solo: false, mute: false, mutedBySolo: false }],
  midiParts: [{ id: 'p', trackId: 't', startTick: 0, durationTicks: 1920, notes: [] }],
  ...(todos !== undefined && { todos: todos as ProjectTodo[] }),
});
const titles = () => getTodos().map(item => item.id).join('');
const warnings = () => toastStore.getToasts().map(toast => toast.message);
const clearWarnings = () => toastStore.getToasts().forEach(toast => toastStore.removeToast(toast.id));

function events<T>(work: () => T): { result: T; types: string[] } {
  const types: string[] = [];
  const off = [
    subscribeToProjectChanges(event => types.push(event.type)),
    subscribeToTrackChanges(() => types.push('track-event')),
    subscribeToMidiPartChanges(() => types.push('part-event')),
    subscribeToMidiNoteChanges(() => types.push('note-event')),
  ];
  try {
    return { result: work(), types };
  } finally {
    off.forEach(unsubscribe => unsubscribe());
  }
}

test('adding trims to one line, stamps UTC dates and sends one todos event', () => {
  setProject(project());
  assert.equal(getProject().todos, undefined);
  const { result, types } = events(() => addTodo('  first\r\nline  '));
  assert.deepEqual(types, ['todos']);
  assert.equal(result!.title, 'first line');
  assert.equal(result!.completed, false);
  assert.equal(result!.createdAt, result!.updatedAt);
  assert.match(result!.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
});

test('titles and the item count are limited, counting code points', () => {
  setProject(project());
  assert.deepEqual(events(() => [addTodo('   '), addTodo('a'.repeat(201))]), { result: [null, null], types: [] });
  assert.ok(addTodo('a'.repeat(200)));
  assert.ok(addTodo('🎵'.repeat(200)));
  setProject(project(Array.from({ length: TODO_MAX_ITEMS - 1 }, (_, i) => todo(String(i)))));
  assert.ok(addTodo('last'));
  assert.deepEqual(events(() => addTodo('over')), { result: null, types: [] });
  assert.equal(getTodos().length, TODO_MAX_ITEMS);
});

test('rename and completion update updatedAt only when something changes', () => {
  setProject(project([todo('a'), todo('long', { title: 'x'.repeat(300) })]));
  for (const change of [
    () => renameTodo('a', 'title a'), () => renameTodo('a', '  title a '), () => renameTodo('a', ' '),
    () => renameTodo('a', 'y'.repeat(201)), () => renameTodo('none', 'b'),
    () => renameTodo('long', 'x'.repeat(300)), () => setTodoCompleted('a', false), () => setTodoCompleted('none', true),
    () => moveTodo('a', 'a'), () => moveTodo('a', 'none'), () => removeTodo('none'),
  ]) assert.deepEqual(events(change), { result: false, types: [] });
  assert.equal(getTodos()[0].updatedAt, DATE);

  assert.deepEqual(events(() => renameTodo('a', ' renamed ')), { result: true, types: ['todos'] });
  assert.equal(getTodos()[0].title, 'renamed');
  assert.notEqual(getTodos()[0].updatedAt, DATE);
  assert.equal(getTodos()[0].createdAt, DATE);
  assert.deepEqual(events(() => setTodoCompleted('long', true)), { result: true, types: ['todos'] });
  assert.equal(getTodos()[1].title.length, 300);
});

test('moving past a neighbour keeps the order of the items between them and no date changes', () => {
  setProject(project(['a', 'b', 'c', 'd'].map(id => todo(id))));
  // b와 c가 필터에 숨은 것처럼 a와 d를 이웃으로 넘긴다.
  assert.deepEqual(events(() => moveTodo('d', 'a')), { result: true, types: ['todos'] });
  assert.equal(titles(), 'dabc');
  moveTodo('d', 'c');
  assert.equal(titles(), 'abcd');
  assert.ok(getTodos().every(item => item.updatedAt === DATE));
  removeTodo('b');
  assert.equal(titles(), 'acd');
});

test('Todo edits leave the note undo and redo history alone', () => {
  setProject(project());
  addNoteToMidiPart('p', { note: 60, velocity: 100, startTick: 0, durationTicks: 120 });
  const added = addTodo('keep')!;
  undoMidiPart('p');
  assert.equal(getProject().midiParts[0].notes.length, 0);
  assert.equal(titles(), added.id);
  setTodoCompleted(added.id, true);
  redoMidiPart('p');
  assert.equal(getProject().midiParts[0].notes.length, 1);
  assert.equal(getTodos()[0].completed, true);
});

test('loading keeps valid items, repairs ids and dates and warns once with the dropped count', () => {
  clearWarnings();
  const long = 'z'.repeat(500);
  const loaded = project([
    todo('a', { title: long }), null, 'text', todo('b', { title: '  ' }), { ...todo('c'), title: 7 },
    { ...todo('d'), completed: 'no' }, todo('a'), { title: 'no id or dates', completed: true },
    todo('e', { createdAt: 'yesterday' }), todo('f', { updatedAt: undefined as unknown as string }),
  ]);
  setProject(loaded);
  const items = getTodos();
  assert.equal(items.length, 5);
  assert.equal(items[0].title, long);
  assert.equal(new Set(items.map(item => item.id)).size, 5);
  assert.ok(items.every(item => !Number.isNaN(Date.parse(item.createdAt)) && !Number.isNaN(Date.parse(item.updatedAt))));
  assert.equal(items[3].createdAt, DATE);
  assert.equal(items[4].updatedAt, DATE);
  assert.deepEqual(warnings(), ['5 unreadable Todo items were left out of this project.']);
});

test('a list that is not an array opens empty with one warning; no list stays absent', () => {
  for (const value of ['junk', { length: 3 }, 5]) {
    clearWarnings();
    setProject(project(value));
    assert.deepEqual(getTodos(), []);
    assert.equal(warnings().length, 1);
  }
  clearWarnings();
  setProject(project(null));
  assert.equal('todos' in getProject(), false);
  setProject(project());
  assert.equal('todos' in getProject(), false);
  assert.deepEqual(warnings(), []);
});

test('checking a project does not repair it, so the warning appears when it is opened', () => {
  clearWarnings();
  const broken = project([null]);
  checkLoadableProject(broken);
  setProject(broken);
  assert.deepEqual(warnings(), ['1 unreadable Todo item was left out of this project.']);
});

test('more items than the limit are all kept when loading', () => {
  const { todos, dropped } = repairTodos(Array.from({ length: 501 }, (_, i) => todo(String(i))), () => 'new', DATE);
  assert.deepEqual([todos.length, dropped], [501, 0]);
});

test('legacy projects keep their Todos and MIDI files carry none', () => {
  const legacy = { tracks: project().tracks, midiParts: [], todos: [todo('a')] } as unknown as Project;
  setProject(legacy);
  assert.equal(titles(), 'a');
  setProject(project([todo('b')]));
  const imported = importMidiFileToProject(exportProjectToMidiFile(getProject()));
  assert.equal(imported.todos, undefined);
  setProject(imported);
  assert.deepEqual(getTodos(), []);
});

test('a Todo edit is a user edit and is in the recovery copy', () => {
  setProject(project());
  let edits = 0;
  let replaced = 0;
  let guest = false;
  const generation = getDocumentGeneration();
  const detector = detectProjectChanges({
    onEdit: () => edits++, onReplace: () => replaced++, isGuest: () => guest, isMixerAnimating: () => false,
  });
  const added = addTodo('recover me')!;
  setTodoCompleted(added.id, true);
  renameTodo(added.id, 'renamed');
  addTodo('second');
  moveTodo(added.id, getTodos()[1].id);
  removeTodo(added.id);
  assert.equal(edits, 6);
  assert.equal(replaced, 0);
  guest = true;
  addTodo('guest item');
  assert.equal(edits, 6);
  assert.equal(getDocumentGeneration(), generation);
  detector.dispose();
  const { project: restored } = fromRecoveryRecords(structuredClone(toRecoveryRecords(getProject(), 'Song', 1)));
  assert.deepEqual(restored.todos, getTodos());
});

test('playback does not refresh anything for a Todo edit', () => {
  const controller = playbackController as unknown as { queueEventRefresh(): void; syncProjectTracks(): void };
  let work = 0;
  controller.queueEventRefresh = () => { work++; };
  controller.syncProjectTracks = () => { work++; };
  addTodo('silent');
  assert.equal(work, 0);
  notifyProjectChange({ type: 'midiPart', partId: 'p' });
  assert.ok(work > 0);
});
