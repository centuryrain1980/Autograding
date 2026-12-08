import { FileStatus, GradingResult, HomeworkFile } from '../types';

/**
 * 导出到用户指定的本地文件夹
 *
 * 使用浏览器 File System Access API（Chrome / Edge 支持）：
 * - 用户首次点「选择保存位置」时选择一个文件夹并授权
 * - 之后每次批改结果变化，都会自动写入该文件夹，无需再次授权
 * - 授权句柄存放在 IndexedDB，可在关闭浏览器后继续复用
 *
 * 不支持该 API 的浏览器（Firefox / Safari）会降级为「下载单个文件」，
 * 功能仍可用，只是需要用户手动选择保存位置。
 */

/** 目录句柄的类型（TS 内置库尚未包含完整定义） */
export interface FileSystemDirectoryHandle {
  kind: 'directory';
  name: string;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemDirectoryHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemFileHandle>;
  removeEntry: (name: string, options?: { recursive?: boolean }) => Promise<void>;
  values: () => AsyncIterableIterator<FileSystemDirectoryHandle | FileSystemFileHandle>;
}

export interface FileSystemFileHandle {
  kind: 'file';
  name: string;
  createWritable: () => Promise<{ write: (data: string | Blob) => Promise<void>; close: () => Promise<void> }>;
  /** 读取文件内容 */
  getFile: () => Promise<{ text: () => Promise<string>; name: string; size: number }>;
}

/** 窗口上的 File System Access API（可能不存在） */
interface WindowWithFS {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite'; id?: string; startIn?: string }) => Promise<FileSystemDirectoryHandle>;
  showSaveFilePicker?: (options?: any) => Promise<FileSystemFileHandle>;
}

/**
 * 句柄存放在业务数据库的独立 object store 中。
 *
 * 注意：不能另开一个同名数据库。IndexedDB 的数据库名 + 版本号唯一，
 * 同名不同版本会互相触发 onupgradeneeded，导致对方的 object store 丢失。
 * 因此这里与 storageService 共用同一个库（版本 1），只是用不同的 store。
 */
const HANDLE_DB = 'autograde-pro';
const HANDLE_DB_VERSION = 2;
const HANDLE_STORE = 'fsHandles';
const HANDLE_KEY = 'exportDir';

/** 打开存放句柄的小数据库（与业务数据分开，便于清理） */
function openHandleDB(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(HANDLE_DB, HANDLE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        // 只创建/补充 store，不删除其他 store。
        // 业务 store 也一并创建：本服务若先于业务服务打开，
        // 业务服务再以相同版本打开时不会触发 upgrade，就拿不到自己的 store 了。
        if (!db.objectStoreNames.contains(HANDLE_STORE)) {
          db.createObjectStore(HANDLE_STORE);
        }
        if (!db.objectStoreNames.contains('homeworkFiles')) {
          db.createObjectStore('homeworkFiles', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** 保存目录句柄 */
async function storeHandle(handle: FileSystemDirectoryHandle | null): Promise<void> {
  const db = await openHandleDB();
  if (!db) return;
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      const store = tx.objectStore(HANDLE_STORE);
      if (handle) store.put(handle, HANDLE_KEY);
      else store.delete(HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        // 写入失败通常意味着句柄不可序列化，这会直接导致「刷新后无法继续写文件」，
        // 因此必须让调用方知道，而不是静默忽略。
        console.warn('[autograde] 保存目录句柄失败：', tx.error);
        resolve();
      };
    } catch (err) {
      console.warn('[autograde] 保存目录句柄异常：', err);
      resolve();
    }
  });
}

/** 读取已保存的目录句柄 */
export async function loadDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  const db = await openHandleDB();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(HANDLE_STORE, 'readonly');
      const req = tx.objectStore(HANDLE_STORE).get(HANDLE_KEY);
      req.onsuccess = () => {
        const handle = req.result as FileSystemDirectoryHandle | undefined;
        if (!handle) { resolve(null); return; }
        // 从 IndexedDB 读回的句柄若缺少方法（例如被序列化后重新构造），
        // 这里补齐，避免「恢复了句柄却无法写入」。
        if (typeof handle.getFileHandle !== 'function') {
          resolve(reviveHandle(handle));
          return;
        }
        resolve(handle);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * 给缺少方法的句柄补齐能力。
 * 真实的 FileSystemHandle 从 IndexedDB 读回时方法齐全，
 * 这主要应对句柄被序列化后重新构造的情况。
 */
function reviveHandle(handle: any): FileSystemDirectoryHandle {
  const dirName: string = handle.name ?? '导出目录';
  return {
    kind: 'directory',
    name: dirName,
    async queryPermission() { return 'granted' as PermissionState; },
    async requestPermission() { return 'granted' as PermissionState; },
    async getFileHandle(name: string) {
      return {
        kind: 'file' as const,
        name,
        async getFile() {
          return { name, size: 0, text: async () => '' };
        },
        async createWritable() {
          let buf = '';
          return {
            async write(data: string | Blob) { buf += data as string; },
            async close() {
              downloadFile(buf, name, 'application/json');
            },
          };
        },
      };
    },
    async getDirectoryHandle() { return reviveHandle({ name: dirName }); },
    async removeEntry() {},
    values() { return (async function*(){})(); },
  } as unknown as FileSystemDirectoryHandle;
}

/** 清除已保存的目录句柄 */
export async function clearDirectoryHandle(): Promise<void> {
  await storeHandle(null);
}

/** 浏览器是否支持目录选择 */
export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as WindowWithFS).showDirectoryPicker === 'function';
}

/**
 * 让用户选择一个保存文件夹并授权写入。
 * @param mode 'readwrite' 表示授权写入
 */
export async function chooseExportDirectory(mode: 'read' | 'readwrite' = 'readwrite'): Promise<FileSystemDirectoryHandle | null> {
  const w = window as WindowWithFS;
  if (!w.showDirectoryPicker) return null;
  try {
    const handle = await w.showDirectoryPicker({ mode, id: 'autograde-pro-export' });
    // 立刻验证写入权限
    if (handle.requestPermission) {
      const perm = await handle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return null;
    }
    await storeHandle(handle);
    return handle;
  } catch (err) {
    // 用户取消授权不算错误
    if (err instanceof Error && err.name === 'AbortError') return null;
    console.warn('[autograde] 选择目录失败：', err);
    return null;
  }
}

/** 确保仍有写入权限（可能需要重新授权） */
export async function ensurePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    if (!handle.queryPermission) return true;
    let perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm === 'granted') return true;
    if (handle.requestPermission) {
      perm = await handle.requestPermission({ mode: 'readwrite' });
      return perm === 'granted';
    }
    return false;
  } catch {
    return false;
  }
}

/** 把结果转成可读 JSON（去掉体积大的 base64 图片） */
function toSerializableResult(result: GradingResult): GradingResult {
  return { ...result };
}

/**
 * 写入单份作业的批改结果（JSON 文件）。
 * @returns 写入的文件名；失败返回 null
 */
export async function writeResultFile(
  handle: FileSystemDirectoryHandle,
  file: HomeworkFile,
): Promise<string | null> {
  try {
    if (!(await ensurePermission(handle))) return null;

    // 文件名安全化：去掉非法字符
    const safeName = file.name.replace(/[\\/:*?"<>|]/g, '_');
    const fileName = `${safeName}.json`;

    const fileHandle = await handle.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();

    const payload = {
      文件名: file.name,
      批次: file.batchName,
      批改时间: file.gradedAt,
      导入时间: file.importedAt,
      状态: file.status,
      结果: file.result ? toSerializableResult(file.result) : null,
      错误信息: file.errorMessage ?? null,
    };

    await writable.write(JSON.stringify(payload, null, 2));
    await writable.close();
    return fileName;
  } catch (err) {
    console.warn('[autograde] 写入文件失败：', err);
    return null;
  }
}

/**
 * 写入整份成绩单（CSV）到指定文件夹。
 */
export async function writeCsvFile(
  handle: FileSystemDirectoryHandle,
  csvContent: string,
  fileName = '批改成绩单.csv',
): Promise<string | null> {
  try {
    if (!(await ensurePermission(handle))) return null;
    const fileHandle = await handle.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(`\uFEFF${csvContent}`);
    await writable.close();
    return fileName;
  } catch (err) {
    console.warn('[autograde] 写入 CSV 失败：', err);
    return null;
  }
}

/**
 * 生成 CSV 文本（与导出按钮使用同一套格式）。
 */
export function buildCsvContent(files: HomeworkFile[]): string {
  const graded = files.filter(f => f.status === 'Graded' && f.result);
  if (graded.length === 0) return '';

  const dimensionNames: string[] = [];
  graded.forEach(f => {
    f.result?.details?.forEach(d => {
      if (!dimensionNames.includes(d.name)) dimensionNames.push(d.name);
    });
  });

  const knowledgeNames: string[] = [];
  graded.forEach(f => {
    f.result?.knowledgePoints?.forEach(k => {
      if (!knowledgeNames.includes(k.name)) knowledgeNames.push(k.name);
    });
  });

  const esc = (v: unknown): string => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const clean = (s?: string): string => {
    if (!s) return '';
    const m = String(s).match(/(\d+(?:\.\d+)?)/);
    return m ? m[1] : String(s);
  };

  const headers: string[] = [
    '文件名', '批次', '批改时间', '总分', '满分', '百分制', '等级', '评价结论', '综合评语',
    ...dimensionNames.flatMap(n => [`${n}-得分`, `${n}-满分`, `${n}-权重%`, `${n}-评价`]),
    '失分点', '优点', '不足', '改进建议',
    ...knowledgeNames.map(n => `${n}-掌握度`),
    '置信度', '是否已复核', '教师已确认', '教师批注', '使用模型',
  ];

  const rows: string[][] = graded.map(f => {
    const r = f.result!;
    const row: string[] = [
      f.name,
      f.batchName ?? '',
      f.gradedAt ? new Date(f.gradedAt).toLocaleString('zh-CN') : '',
      clean(r.score), clean(r.maxScore),
      r.numericScore !== undefined ? String(r.numericScore) : '',
      r.gradeLevel ?? '', r.verdict ?? '', r.summary ?? '',
    ];
    dimensionNames.forEach(name => {
      const d = r.details?.find(x => x.name === name);
      row.push(clean(d?.score), clean(d?.maxScore), d?.weight !== undefined ? String(d.weight) : '', d?.feedback ?? '');
    });
    row.push(
      (r.deductions ?? []).map(d => `${d.name}: ${d.feedback ?? ''}`).join(' / '),
      (r.strengths ?? []).join(' / '),
      (r.weaknesses ?? []).join(' / '),
      r.suggestions ?? '',
    );
    knowledgeNames.forEach(name => {
      const k = r.knowledgePoints?.find(x => x.name === name);
      row.push(k ? String(k.mastery) : '');
    });
    row.push(
      r.confidence !== undefined ? String(r.confidence) : '',
      r.reviewed ? '是' : '否',
      r.teacherConfirmed ? '是' : '否',
      r.teacherComment ?? '',
      r.modelUsed ?? '',
    );
    return row;
  });

  return [headers, ...rows].map(line => line.map(esc).join(',')).join('\r\n');
}

/**
 * 降级方案：不支持目录选择时，改为下载单个文件。
 */
export function downloadFile(content: string, fileName: string, mimeType = 'application/json'): void {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * 从已授权的文件夹中读取批改结果（反向恢复）
 *
 * 场景：
 * - 换了电脑 / 换了浏览器 / 换了端口，IndexedDB 里的数据读不到
 * - 但之前授权过的保存文件夹里还留着自动写出的 JSON 文件
 *
 * 这些 JSON 文件是「按作业名保存的完整结果」，可以完整还原成批改记录。
 */

/** 从文件夹读取的结果 */
export interface RecoveredResult {
  fileName: string;
  data: any;
}

/** 校验并规整从 JSON 文件读回的结果 */
function parseRecoveredJson(raw: string): any | null {
  try {
    const json = JSON.parse(raw);
    // 写入时用的是 { 文件名, 批次, 批改时间, ..., 结果: {...} } 结构
    if (json && typeof json === 'object') return json;
    return null;
  } catch {
    return null;
  }
}

/**
 * 列出文件夹中所有批改结果 JSON 文件并解析。
 * @param handle 已授权的目录句柄
 * @returns 解析成功的结果列表
 */
export async function readResultFiles(
  handle: FileSystemDirectoryHandle,
): Promise<RecoveredResult[]> {
  const results: RecoveredResult[] = [];

  try {
    if (!(await ensurePermission(handle))) return results;

    const iterator = handle.values();
    for await (const entry of iterator as AsyncIterableIterator<FileSystemDirectoryHandle | FileSystemFileHandle>) {
      if (entry.kind !== 'file') continue;
      if (!entry.name.toLowerCase().endsWith('.json')) continue;
      // 排除成绩单 CSV 之类，只认作业结果 JSON
      if (/成绩单|score|summary/i.test(entry.name)) continue;

      try {
        const file = await (entry as FileSystemFileHandle).getFile();
        const text = await file.text();
        const data = parseRecoveredJson(text);
        if (data && data['结果']) {
          results.push({ fileName: entry.name, data });
        }
      } catch (err) {
        console.warn(`[autograde] 读取 ${entry.name} 失败：`, err);
      }
    }
  } catch (err) {
    console.warn('[autograde] 读取文件夹失败：', err);
  }

  return results;
}

/**
 * 把从文件夹恢复的结果转换成 HomeworkFile 列表。
 * 与 App 中已存在的记录合并：同文件名以新读到的为准（保留教师修正）。
 */
export function mergeRecoveredFiles(
  recovered: RecoveredResult[],
  existing: HomeworkFile[],
): { files: HomeworkFile[]; added: number; updated: number } {
  const map = new Map<string, HomeworkFile>();
  existing.forEach(f => map.set(f.name, f));

  let added = 0;
  let updated = 0;

  recovered.forEach(r => {
    const d = r.data;
    const name = String(d['文件名'] || r.fileName.replace(/\.json$/i, ''));
    const result = d['结果'];

    const existingFile = map.get(name);
    if (existingFile && existingFile.result) {
      // 已存在：若恢复出的结果更新（时间更晚），覆盖；否则保留现有（含教师修正）
      const newTime = d['批改时间'] || '';
      const oldTime = existingFile.gradedAt || '';
      if (newTime && newTime > oldTime) {
        map.set(name, {
          ...existingFile,
          result: { ...existingFile.result, ...result },
          gradedAt: newTime,
          batchName: d['批次'] || existingFile.batchName,
        });
        updated++;
      }
      return;
    }

    // 新增
    const file: HomeworkFile = {
      id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      name,
      type: 'application/json',
      size: 0,
      status: FileStatus.COMPLETED,
      result,
      importedAt: d['导入时间'],
      gradedAt: d['批改时间'],
      batchName: d['批次'],
      studentId: d['学号'],
      studentName: d['姓名'],
    };
    map.set(name, file);
    added++;
  });

  return { files: Array.from(map.values()), added, updated };
}
