/**
 * プロジェクトTodoの規則。
 * 仕様: docs/specs/app/80-project-todo.md
 */
import type { ProjectTodo } from '../types/project';

/** 두 상한은 측정한 값이 아니라 관례로 정한 값입니다. */
export const TODO_TITLE_MAX_LENGTH = 200;
export const TODO_MAX_ITEMS = 500;

/** 사용자가 입력한 제목을 한 줄로 만들고 앞뒤 공백을 없앱니다. */
export const normalizeTodoTitle = (title: string): string => title.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();

/** 글자 수는 UTF-16 단위가 아니라 코드 포인트로 셉니다. */
export const todoTitleLength = (title: string): number => Array.from(title).length;

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
const isUtcDate = (value: unknown): value is string =>
  typeof value === 'string' && ISO_UTC.test(value) && !Number.isNaN(Date.parse(value));

export interface RepairedTodos {
  todos: ProjectTodo[];
  /** 버린 항목 수. 목록 자체가 배열이 아니면 항목을 셀 수 없어 null입니다. */
  dropped: number | null;
}

/**
 * 파일에서 읽은 목록을 고칩니다. 던지지 않고, 사용자가 쓴 제목은 자르지 않습니다.
 * 항목 수가 상한을 넘어도 버리지 않습니다.
 */
export function repairTodos(value: unknown, createId: () => string, now: string): RepairedTodos {
  if (!Array.isArray(value)) return { todos: [], dropped: null };
  const ids = new Set<string>();
  const todos: ProjectTodo[] = [];
  let dropped = 0;
  for (const item of value as unknown[]) {
    const todo = item as Partial<ProjectTodo> | null;
    if (!todo || typeof todo !== 'object' || typeof todo.title !== 'string' || todo.title.trim() === ''
      || typeof todo.completed !== 'boolean') {
      dropped++;
      continue;
    }
    // 잘못되었거나 겹친 ID는 새로 만들어 제목을 지킵니다.
    const id = typeof todo.id === 'string' && todo.id !== '' && !ids.has(todo.id) ? todo.id : createId();
    ids.add(id);
    const createdAt = isUtcDate(todo.createdAt) ? todo.createdAt : isUtcDate(todo.updatedAt) ? todo.updatedAt : now;
    const updatedAt = isUtcDate(todo.updatedAt) ? todo.updatedAt : createdAt;
    todos.push({ ...todo, id, title: todo.title, completed: todo.completed, createdAt, updatedAt });
  }
  return { todos, dropped };
}
