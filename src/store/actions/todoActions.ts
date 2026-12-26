/**
 * プロジェクトTodoの操作。
 * Todo는 undo/redo 히스토리에 넣지 않고, 실제로 바뀐 때에만 'todos' 이벤트 하나를 보냅니다.
 */
import { getProject } from '../projectState';
import { notifyProjectChange } from '../projectEvents';
import { normalizeTodoTitle, todoTitleLength, TODO_MAX_ITEMS, TODO_TITLE_MAX_LENGTH } from '../../domain/todos';
import { generateUUID } from '../../core/sync/utils/uuid';
import type { ProjectTodo } from '../../types/project';

const NONE: readonly ProjectTodo[] = [];

export const getTodos = (): readonly ProjectTodo[] => getProject().todos ?? NONE;

function commit(todos: ProjectTodo[]): void {
  getProject().todos = todos;
  notifyProjectChange({ type: 'todos' });
}

const acceptTitle = (title: string): string | null => {
  const normalized = normalizeTodoTitle(title);
  const length = todoTitleLength(normalized);
  return length > 0 && length <= TODO_TITLE_MAX_LENGTH ? normalized : null;
};

function change(id: string, apply: (todo: ProjectTodo) => Partial<ProjectTodo> | null): boolean {
  const todos = getTodos();
  const index = todos.findIndex(todo => todo.id === id);
  const changes = index < 0 ? null : apply(todos[index]);
  if (!changes) return false;
  const next = todos.slice();
  next[index] = { ...todos[index], ...changes, updatedAt: new Date().toISOString() };
  commit(next);
  return true;
}

/** 제목이 규칙에 맞지 않거나 목록이 가득 차면 null을 돌려줍니다. */
export function addTodo(title: string): ProjectTodo | null {
  const accepted = acceptTitle(title);
  const todos = getTodos();
  if (accepted === null || todos.length >= TODO_MAX_ITEMS) return null;
  const now = new Date().toISOString();
  const todo: ProjectTodo = { id: generateUUID(), title: accepted, completed: false, createdAt: now, updatedAt: now };
  commit([...todos, todo]);
  return todo;
}

export function renameTodo(id: string, title: string): boolean {
  return change(id, todo => {
    // 상한보다 긴 제목을 불러온 경우에도 그대로 둔 것은 편집이 아닙니다.
    if (title === todo.title) return null;
    const accepted = acceptTitle(title);
    return accepted === null || accepted === todo.title ? null : { title: accepted };
  });
}

export function setTodoCompleted(id: string, completed: boolean): boolean {
  return change(id, todo => (todo.completed === completed ? null : { completed }));
}

/**
 * id 항목을 neighbourId 항목의 자리로 옮깁니다. 필터로 숨은 항목을 건너뛰면
 * 숨은 항목끼리의 순서는 그대로입니다. updatedAt은 바꾸지 않습니다.
 */
export function moveTodo(id: string, neighbourId: string): boolean {
  const todos = getTodos();
  const from = todos.findIndex(todo => todo.id === id);
  const to = todos.findIndex(todo => todo.id === neighbourId);
  if (from < 0 || to < 0 || from === to) return false;
  const next = todos.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  commit(next);
  return true;
}

export function removeTodo(id: string): boolean {
  const todos = getTodos();
  const next = todos.filter(todo => todo.id !== id);
  if (next.length === todos.length) return false;
  commit(next);
  return true;
}
