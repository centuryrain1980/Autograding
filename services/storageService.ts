import { HomeworkFile } from '../types';

/**
 * 作业与批改结果的本地持久化（IndexedDB）
 *
 * 为什么用 IndexedDB 而不是 localStorage：
 * - localStorage 只有约 5MB，而一张手机拍照的作业图片转 base64 后约 2-4MB，
 *   批量批改几十份就会写满。
 * - IndexedDB 容量大得多，且原生支持二进制/大对象，适合保存 base64 图片。
 *
 * 设计要点：
 * - 每份作业一个记录，批改状态变化时增量更新，避免整份数组反复重写。
 * - 保存失败（隐私模式、配额不足）不阻断批改流程，仅提示用户。
 */

const DB_NAME = 'autograde-pro';
/**
 * 数据库版本号。
 * 改动 object store 结构时必须同步提升版本号，
 * 且升级过程只能新增 store，不能删除其他模块正在使用的 store。
 */
const DB_VERSION = 2;
const STORE_FILES = 'homeworkFiles';
const STORE_META = 'meta';

let dbPromise: Promise<IDBDatabase | null> | null = null;

/** 打开数据库；不可用时返回 null（调用方需降级处理） */
function openDB(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise(resolve => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        // 只创建/补充自己需要的 store，不删除其他模块的 store
        if (!db.objectStoreNames.contains(STORE_FILES)) {
          db.createObjectStore(STORE_FILES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
        // 文件导出服务可能后打开，这里一并创建，避免它先创建时缺少业务 store
        if (!db.objectStoreNames.contains('fsHandles')) {
          db.createObjectStore('fsHandles');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        console.warn('[autograde] 无法打开本地数据库，本次结果将不会被保存。', req.error);
        resolve(null);
      };
      req.onblocked = () => resolve(null);
    } catch (err) {
      console.warn('[autograde] 本地数据库不可用：', err);
      resolve(null);
    }
  });

  return dbPromise;
}

/** 执行一个事务 */
async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest,
): Promise<T | null> {
  const db = await openDB();
  if (!db) return null;
  return new Promise<T | null>(resolve => {
    try {
      const tx = db.transaction(storeName, mode);
      const req = fn(tx.objectStore(storeName));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => {
        console.warn('[autograde] 本地存储操作失败：', req.error);
        resolve(null);
      };
    } catch (err) {
      console.warn('[autograde] 本地存储操作异常：', err);
      resolve(null);
    }
  });
}

/**
 * 保存（或更新）一份作业。
 * 只保存该条记录，不影响其他作业。
 */
export async function saveFile(file: HomeworkFile): Promise<boolean> {
  const db = await openDB();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_FILES, 'readwrite');
      tx.objectStore(STORE_FILES).put(file);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => {
        // 多半是配额超限
        console.warn('[autograde] 保存失败（可能存储空间不足）：', tx.error);
        resolve(false);
      };
      tx.onabort = () => resolve(false);
    } catch (err) {
      console.warn('[autograde] 保存异常：', err);
      resolve(false);
    }
  });
}

/** 读取全部已保存的作业 */
export async function loadAllFiles(): Promise<HomeworkFile[]> {
  const result = await withStore<HomeworkFile[]>(STORE_FILES, 'readonly', store => store.getAll());
  if (!result) return [];
  // 按加入顺序稳定排序（用 id 兜底，id 递增近似时间序）
  return result.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** 删除一份作业 */
export async function deleteFile(id: string): Promise<void> {
  await withStore(STORE_FILES, 'readwrite', store => store.delete(id));
}

/** 清空全部作业与结果 */
export async function clearAllFiles(): Promise<void> {
  await withStore(STORE_FILES, 'readwrite', store => store.clear());
}

/** 保存一条元信息（例如最后保存时间） */
export async function setMeta(key: string, value: unknown): Promise<void> {
  await withStore(STORE_META, 'readwrite', store => store.put({ key, value }));
}

/** 读取一条元信息 */
export async function getMeta<T>(key: string): Promise<T | null> {
  const rec = await withStore<{ key: string; value: T } | undefined>(
    STORE_META,
    'readonly',
    store => store.get(key),
  );
  return rec ? rec.value : null;
}

/**
 * 估算已占用的存储空间（字节）。
 */
export async function estimateUsage(): Promise<{ usage: number; quota: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.estimate) {
    return null;
  }
  try {
    const est = await navigator.storage.estimate();
    return { usage: est.usage ?? 0, quota: est.quota ?? 0 };
  } catch {
    return null;
  }
}

/**
 * 判断本地存储是否可用。
 */
export async function isStorageAvailable(): Promise<boolean> {
  const db = await openDB();
  return db !== null;
}
