/**
 * プロジェクトTodoのパネル。
 * 설계: docs/design/app/80-project-todo.md
 */
import React, { memo, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import styles from './TodoPanel.module.css';
import { addTodo, getTodos, moveTodo, removeTodo, renameTodo, setTodoCompleted } from '../../store/actions/todoActions';
import { subscribeToProjectChanges } from '../../store/projectEvents';
import { isCollaborationSessionActive, subscribeRoom } from '../../core/sync/collaborationSession';
import { normalizeTodoTitle, todoTitleLength, TODO_MAX_ITEMS, TODO_TITLE_MAX_LENGTH } from '../../domain/todos';
import type { ProjectTodo } from '../../types/project';

type Filter = 'all' | 'open' | 'done';
const FILTERS: Array<{ id: Filter; label: string; empty: string }> = [
  { id: 'all', label: 'All', empty: 'No todos yet.' },
  { id: 'open', label: 'Open', empty: 'No open todos.' },
  { id: 'done', label: 'Done', empty: 'No done todos.' },
];
const matches = (todo: ProjectTodo, filter: Filter) => filter === 'all' || todo.completed === (filter === 'done');
const visibleTodos = (filter: Filter) => getTodos().filter(todo => matches(todo, filter));

type FocusTarget = 'check' | 'edit' | 'up' | 'down' | 'editor';
type PendingFocus = { id: string; target: FocusTarget } | { id: null; revealEnd?: boolean };
interface Editing { id: string; draft: string; error?: string }

const subscribeTodos = (onChange: () => void) => subscribeToProjectChanges((event) => {
  if (event.type === 'todos' || event.type === 'replace') onChange();
});

const isComposing = (event: React.KeyboardEvent) => event.nativeEvent.isComposing || event.keyCode === 229;

const tooLongMessage = (title: string) =>
  `Titles can be up to ${TODO_TITLE_MAX_LENGTH} characters (now ${todoTitleLength(title)}).`;

interface RowHandlers {
  toggle(todo: ProjectTodo): void;
  startEdit(todo: ProjectTodo): void;
  changeDraft(draft: string): void;
  finishEdit(reason: 'enter' | 'blur' | 'cancel'): void;
  move(id: string, step: -1 | 1): void;
  remove(id: string): void;
}

interface TodoRowProps {
  todo: ProjectTodo;
  isFirst: boolean;
  isLast: boolean;
  editing: Editing | null;
  handlers: RowHandlers;
}

const TodoRow = memo(function TodoRow({ todo, isFirst, isLast, editing, handlers }: TodoRowProps) {
  const { title } = todo;
  return (
    <li className={styles.row} data-todo-id={todo.id}>
      <input
        type="checkbox"
        className={styles.checkbox}
        data-todo-focus="check"
        aria-label={`Done: ${title}`}
        checked={todo.completed}
        onChange={() => handlers.toggle(todo)}
      />
      {editing ? (
        <div className={styles.editor}>
          <input
            type="text"
            className={styles.textInput}
            data-todo-focus="editor"
            aria-label="Todo title"
            aria-invalid={editing.error !== undefined}
            value={editing.draft}
            onChange={event => handlers.changeDraft(event.target.value)}
            onKeyDown={(event) => {
              if (isComposing(event) || (event.key !== 'Enter' && event.key !== 'Escape')) return;
              event.preventDefault();
              handlers.finishEdit(event.key === 'Enter' ? 'enter' : 'cancel');
            }}
            onBlur={(event) => {
              // 창을 전환할 때의 blur는 필드를 떠난 것이 아닙니다.
              if (document.activeElement !== event.target) handlers.finishEdit('blur');
            }}
          />
          {editing.error && <div role="alert" className={styles.message}>{editing.error}</div>}
        </div>
      ) : (
        <>
          <span className={todo.completed ? styles.titleDone : styles.title}>{title}</span>
          <span className={styles.actions}>
            <button type="button" className={styles.iconButton} data-todo-focus="edit" title="Edit"
              aria-label={`Edit: ${title}`} onClick={() => handlers.startEdit(todo)}>✎</button>
            {/* disabled로 바꾸면 포커스를 잃으므로 aria-disabled를 씁니다. */}
            <button type="button" className={styles.iconButton} data-todo-focus="up" title="Move up"
              aria-label={`Move up: ${title}`} aria-disabled={isFirst} onClick={() => handlers.move(todo.id, -1)}>↑</button>
            <button type="button" className={styles.iconButton} data-todo-focus="down" title="Move down"
              aria-label={`Move down: ${title}`} aria-disabled={isLast} onClick={() => handlers.move(todo.id, 1)}>↓</button>
            <button type="button" className={styles.iconButton} title="Delete"
              aria-label={`Delete: ${title}`} onClick={() => handlers.remove(todo.id)}>×</button>
          </span>
        </>
      )}
    </li>
  );
});

const TodoPanel: React.FC = () => {
  const todos = useSyncExternalStore(subscribeTodos, getTodos, getTodos);
  const inRoom = useSyncExternalStore(subscribeRoom, isCollaborationSessionActive, isCollaborationSessionActive);
  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<Editing | null>(null);
  const filterRef = useRef(filter);
  const editingRef = useRef(editing);
  const pendingFocus = useRef<PendingFocus | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // 행이 옮겨지거나 사라진 뒤의 화면에서 포커스를 둡니다.
  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    if (pending.id === null) {
      if (pending.revealEnd) listRef.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
      inputRef.current?.focus();
      return;
    }
    const element = listRef.current?.querySelector<HTMLElement>(
      `[data-todo-id="${CSS.escape(pending.id)}"] [data-todo-focus="${pending.target}"]`);
    element?.focus();
    if (pending.target === 'editor') (element as HTMLInputElement | null)?.select();
  });

  const changeFilter = useCallback((next: Filter) => {
    filterRef.current = next;
    setFilter(next);
  }, []);
  const changeEditing = useCallback((next: Editing | null) => {
    editingRef.current = next;
    setEditing(next);
  }, []);

  /** 행이 목록에서 사라지기 전에 부릅니다. 다음 행, 없으면 이전 행, 그것도 없으면 입력란으로 갑니다. */
  const focusNeighbour = useCallback((id: string) => {
    const visible = visibleTodos(filterRef.current);
    const index = visible.findIndex(todo => todo.id === id);
    const neighbour = visible[index + 1] ?? visible[index - 1];
    pendingFocus.current = neighbour ? { id: neighbour.id, target: 'check' } : { id: null };
  }, []);

  const [handlers] = useState<RowHandlers>(() => ({
    toggle(todo) {
      if (!matches({ ...todo, completed: !todo.completed }, filterRef.current)) focusNeighbour(todo.id);
      setTodoCompleted(todo.id, !todo.completed);
    },
    startEdit(todo) {
      pendingFocus.current = { id: todo.id, target: 'editor' };
      changeEditing({ id: todo.id, draft: todo.title });
    },
    changeDraft(next) {
      if (editingRef.current) changeEditing({ id: editingRef.current.id, draft: next });
    },
    finishEdit(reason) {
      const current = editingRef.current;
      if (!current) return;
      const todo = getTodos().find(item => item.id === current.id);
      if (todo && reason !== 'cancel' && current.draft !== todo.title) {
        const title = normalizeTodoTitle(current.draft);
        if (title === '' && reason === 'enter') {
          changeEditing({ ...current, error: 'A title cannot be empty.' });
          return;
        }
        // 긴 제목은 잘라내거나 버리지 않고, 줄일 수 있게 편집을 열어 둡니다.
        if (title !== todo.title && todoTitleLength(title) > TODO_TITLE_MAX_LENGTH) {
          changeEditing({ ...current, error: tooLongMessage(title) });
          return;
        }
        renameTodo(current.id, current.draft);
      }
      if (reason !== 'blur') pendingFocus.current = { id: current.id, target: 'edit' };
      changeEditing(null);
    },
    move(id, step) {
      const visible = visibleTodos(filterRef.current);
      const neighbour = visible[visible.findIndex(todo => todo.id === id) + step];
      if (!neighbour) return;
      pendingFocus.current = { id, target: step < 0 ? 'up' : 'down' };
      moveTodo(id, neighbour.id);
    },
    remove(id) {
      focusNeighbour(id);
      removeTodo(id);
    },
  }));

  const newTitle = normalizeTodoTitle(draft);
  const tooLong = todoTitleLength(newTitle) > TODO_TITLE_MAX_LENGTH;
  const full = todos.length >= TODO_MAX_ITEMS;
  const canAdd = newTitle !== '' && !tooLong && !full;
  const message = full ? `The list is full (${TODO_MAX_ITEMS} items). Delete one to add another.`
    : tooLong ? tooLongMessage(newTitle) : null;

  const handleAdd = () => {
    if (!canAdd || !addTodo(draft)) {
      inputRef.current?.focus();
      return;
    }
    // 새 항목이 Done 필터에 가려지지 않게 합니다.
    if (filterRef.current === 'done') changeFilter('all');
    pendingFocus.current = { id: null, revealEnd: true };
    setDraft('');
  };

  const visible = todos.filter(todo => matches(todo, filter));
  const doneCount = todos.filter(todo => todo.completed).length;
  const counts: Record<Filter, number> = { all: todos.length, open: todos.length - doneCount, done: doneCount };

  return (
    <div className={styles.panel}>
      {inRoom && <div className={styles.note}>Todos are not shared with the room.</div>}
      <div className={styles.addRow}>
        <input
          ref={inputRef}
          type="text"
          className={styles.textInput}
          aria-label="New todo"
          aria-invalid={tooLong}
          placeholder="Add a todo"
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={(event) => {
            // 한글·일본어 조합을 확정하는 Enter는 추가가 아닙니다.
            if (event.key !== 'Enter' || isComposing(event)) return;
            event.preventDefault();
            handleAdd();
          }}
        />
        <button type="button" className={styles.addButton} aria-disabled={!canAdd} onClick={handleAdd}>Add</button>
      </div>
      {message && <div role="status" className={styles.message}>{message}</div>}
      <div role="group" aria-label="Filter" className={styles.filters}>
        {FILTERS.map(({ id, label }) => (
          <button key={id} type="button" className={styles.filterButton} aria-pressed={filter === id}
            onClick={() => changeFilter(id)}>
            {label} ({counts[id]})
          </button>
        ))}
      </div>
      {visible.length === 0 && (
        <div className={styles.emptyState}>
          {FILTERS.find(item => item.id === (todos.length === 0 ? 'all' : filter))?.empty}
        </div>
      )}
      <ul ref={listRef} className={styles.list} aria-label="Todos">
        {visible.map((todo, index) => (
          <TodoRow
            key={todo.id}
            todo={todo}
            isFirst={index === 0}
            isLast={index === visible.length - 1}
            editing={editing?.id === todo.id ? editing : null}
            handlers={handlers}
          />
        ))}
      </ul>
    </div>
  );
};

export default TodoPanel;
