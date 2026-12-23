/**
 * 복구 저장소 테스트용의 작은 IndexedDB 대역입니다.
 * 트랜잭션은 순서대로 하나씩 실행되고, 커밋할 때만 결과가 남습니다. put 호출 수를 세어 그 자리에서 실패시킬 수 있습니다.
 */
type Key = Array<string | number | unknown[]>;

function compare(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const result = compare(a[i], b[i]);
      if (result) return result;
    }
    return a.length - b.length;
  }
  const rank = (value: unknown) => Array.isArray(value) ? 2 : typeof value === 'string' ? 1 : 0;
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0;
}

class Range {
  lower: Key;
  upper: Key;
  lowerOpen: boolean;
  upperOpen: boolean;
  constructor(lower: Key, upper: Key, lowerOpen: boolean, upperOpen: boolean) {
    Object.assign(this, { lower, upper, lowerOpen, upperOpen });
  }
  static bound(lower: Key, upper: Key, lowerOpen = false, upperOpen = false) {
    return new Range(lower, upper, lowerOpen, upperOpen);
  }
  includes(key: Key) {
    const low = compare(key, this.lower);
    const high = compare(key, this.upper);
    return (this.lowerOpen ? low > 0 : low >= 0) && (this.upperOpen ? high < 0 : high <= 0);
  }
}
export const FakeKeyRange = Range as unknown as typeof IDBKeyRange;

export function createFakeIndexedDB() {
  let rows = new Map<string, { key: Key; value: unknown }>();
  let queue = Promise.resolve();
  const control = {
    /** 이 번호의 put(1부터)부터 용량 초과로 실패합니다. */
    failPutAt: Infinity,
    failOpen: false,
    puts: 0,
    keys: () => [...rows.values()].map(row => row.key).sort(compare),
    /** 저장된 값을 직접 망가뜨립니다. */
    overwrite(key: Key, value: unknown) { rows.set(JSON.stringify(key), { key, value }); },
  };

  function transaction() {
    const requests: Array<() => void> = [];
    let aborted = false;
    let staged: typeof rows;
    const current: {
      oncomplete?: () => void; onabort?: () => void; error: unknown;
      abort(): void; commit(): void; objectStore(): unknown;
    } = {
      error: null,
      abort() { aborted = true; },
      commit() {},
      objectStore: () => store,
    };
    const request = <T>(work: () => T) => {
      const result: { result?: T; onsuccess?: () => void; error: unknown } = { error: null };
      requests.push(() => {
        result.result = work();
        result.onsuccess?.();
      });
      return result;
    };
    const matching = (query: Range | Key) => [...staged.values()]
      .filter(row => query instanceof Range ? query.includes(row.key) : compare(row.key, query) === 0)
      .sort((a, b) => compare(a.key, b.key));
    const store = {
      put(value: unknown, key: Key) {
        const clone = structuredClone(value);
        if (++control.puts >= control.failPutAt) throw new DOMException('full', 'QuotaExceededError');
        return request(() => { staged.set(JSON.stringify(key), { key, value: clone }); });
      },
      get: (key: Key) => request(() => structuredClone(matching(key)[0]?.value)),
      getAll: (range: Range) => request(() => matching(range).map(row => structuredClone(row.value))),
      getAllKeys: () => request(() => [...staged.values()].map(row => row.key).sort(compare)),
      delete: (range: Range) => request(() => {
        for (const row of matching(range)) staged.delete(JSON.stringify(row.key));
      }),
    };
    queue = queue.then(async () => {
      staged = new Map(rows);
      for (;;) {
        await new Promise(resolve => setImmediate(resolve));
        if (aborted) {
          current.onabort?.();
          return;
        }
        const next = requests.shift();
        if (!next) break;
        next();
      }
      rows = staged;
      current.oncomplete?.();
    });
    return current;
  }

  const factory = {
    open() {
      const open: { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void } = {};
      setImmediate(() => {
        if (control.failOpen) {
          open.error = new DOMException('denied', 'SecurityError');
          open.onerror?.();
          return;
        }
        open.result = { transaction, createObjectStore() {}, close() {} };
        open.onsuccess?.();
      });
      return open;
    },
  };
  return { factory: factory as unknown as IDBFactory, control };
}
