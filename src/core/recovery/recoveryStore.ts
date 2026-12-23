/**
 * 복구 사본을 담는 IndexedDB 저장소입니다.
 *
 * 키는 [copyId, sequence, index]입니다. 새 사본은 새 sequence로 쓰고 같은 트랜잭션에서 오래된 것을 지우므로,
 * 쓰기가 실패하거나 중간에 끊겨도 직전 사본이 그대로 남습니다.
 */
import type { RecoveryRecord } from './recoveryRecords';

export const RECOVERY_DB_NAME = 'online-sequencer-recovery';
export const RECOVERY_STORE_NAME = 'records';
const OPEN_TIMEOUT_MS = 5000;

export interface RecoveryKey {
  copyId: string;
  sequence: number;
}

export interface RecoveryWrite {
  done: Promise<void>;
  abort(): void;
}

export interface RecoveryBackend {
  /**
   * 사본을 원자적으로 씁니다. keepFrom보다 오래된 sequence는 함께 지웁니다.
   * immediate면 페이지가 사라지기 전에 끝내도록 모든 요청을 한 번에 보냅니다.
   */
  write(key: RecoveryKey, records: RecoveryRecord[], keepFrom: number, immediate?: boolean): RecoveryWrite;
  list(): Promise<RecoveryKey[]>;
  readHeader(key: RecoveryKey): Promise<unknown>;
  read(key: RecoveryKey): Promise<unknown[]>;
  remove(copyIds: string[]): Promise<void>;
}

export function createRecoveryBackend(
  factory: IDBFactory | undefined = globalThis.indexedDB,
  keyRange: typeof IDBKeyRange = globalThis.IDBKeyRange,
): RecoveryBackend {
  let database: IDBDatabase | null = null;
  let opening: Promise<IDBDatabase> | null = null;

  const open = (): Promise<IDBDatabase> => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (!factory) {
        reject(new Error('IndexedDB is not available'));
        return;
      }
      const request = factory.open(RECOVERY_DB_NAME, 1);
      let settled = false;
      // 다른 연결이 막고 있으면 open이 끝나지 않으므로 실패로 처리하고 다음 저장에서 다시 시도합니다.
      const timer = setTimeout(() => fail(new Error('IndexedDB did not open')), OPEN_TIMEOUT_MS);
      const fail = (error: unknown) => {
        settled = true;
        clearTimeout(timer);
        reject(error);
      };
      request.onupgradeneeded = () => request.result.createObjectStore(RECOVERY_STORE_NAME);
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        clearTimeout(timer);
        const db = request.result;
        if (settled) {
          db.close();
          return;
        }
        const forget = () => {
          database = null;
          opening = null;
        };
        db.onclose = forget;
        db.onversionchange = () => {
          db.close();
          forget();
        };
        database = db;
        resolve(db);
      };
    }).catch((error) => {
      opening = null;
      throw error;
    });
    return opening;
  };

  const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = database ?? await open();
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(RECOVERY_STORE_NAME, mode);
      const request = work(transaction.objectStore(RECOVERY_STORE_NAME));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  };

  // 배열 키는 숫자보다 뒤에 정렬되므로 []가 그 접두사의 상한이 됩니다.
  const within = (...prefix: Array<string | number>) => keyRange.bound(prefix, [...prefix, []]);

  return {
    write({ copyId, sequence }, records, keepFrom, immediate = false) {
      let transaction: IDBTransaction | null = null;
      let aborted = false;
      const start = (db: IDBDatabase) => new Promise<void>((resolve, reject) => {
        if (aborted) {
          reject(new Error('Recovery write was aborted'));
          return;
        }
        const current = db.transaction(RECOVERY_STORE_NAME, 'readwrite', { durability: 'strict' });
        transaction = current;
        let failure: unknown = null;
        current.oncomplete = () => resolve();
        current.onabort = () => reject(failure ?? current.error ?? new Error('Recovery write was aborted'));
        const store = current.objectStore(RECOVERY_STORE_NAME);
        const put = (index: number) => store.put(records[index], [copyId, sequence, index]);
        const prune = () => {
          if (keepFrom > 0) store.delete(keyRange.bound([copyId], [copyId, keepFrom], false, true));
        };
        // 요청 하나가 끝난 뒤에 다음 put을 보내면 clone이 작업 여러 개로 나뉘고 트랜잭션은 하나로 남습니다.
        const step = (index: number) => {
          try {
            if (index === records.length) {
              prune();
              return;
            }
            put(index).onsuccess = () => step(index + 1);
          } catch (error) {
            failure = error;
            current.abort();
          }
        };
        if (!immediate) {
          step(0);
          return;
        }
        try {
          records.forEach((_record, index) => put(index));
          prune();
          current.commit?.();
        } catch (error) {
          failure = error;
          current.abort();
        }
      });
      return {
        done: database ? start(database) : open().then(start),
        abort() {
          aborted = true;
          try {
            transaction?.abort();
          } catch {
            // 이미 끝난 트랜잭션입니다.
          }
        },
      };
    },
    async list() {
      const keys = await run('readonly', store => store.getAllKeys());
      const found = new Map<string, RecoveryKey>();
      for (const key of keys as Array<[string, number, number]>) {
        found.set(`${key[0]}/${key[1]}`, { copyId: key[0], sequence: key[1] });
      }
      return [...found.values()];
    },
    readHeader: ({ copyId, sequence }) => run('readonly', store => store.get([copyId, sequence, 0])),
    read: ({ copyId, sequence }) => run('readonly', store => store.getAll(within(copyId, sequence))),
    async remove(copyIds) {
      if (copyIds.length === 0) return;
      const db = database ?? await open();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(RECOVERY_STORE_NAME, 'readwrite');
        const store = transaction.objectStore(RECOVERY_STORE_NAME);
        for (const copyId of copyIds) store.delete(within(copyId));
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
    },
  };
}
