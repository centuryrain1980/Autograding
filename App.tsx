import React, { createContext, useContext, useState, ReactNode, useCallback, useEffect, useRef } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';

import Layout from './components/Layout';
import FileUpload from './components/FileUpload';
import Dashboard from './components/Dashboard';
import RubricEditor from './components/RubricEditor';
import ResultsView from './components/ResultsView';
import SettingsView from './components/SettingsView';

import {
  AppSettings, FileStatus, GradingContextType, GradingResult,
  HomeworkFile, ModelProvider, RubricDimension, BatchConfig,
} from './types';
import {
  DEFAULT_RUBRIC, DEFAULT_SETTINGS, DEFAULT_DIMENSIONS, DEFAULT_BATCH_CONFIG,
} from './constants';
import { parseHomeworkFile } from './services/fileService';
import { gradeHomework } from './services/gradingService';
import {
  saveFile, loadAllFiles, deleteFile, clearAllFiles, setMeta, getMeta, isStorageAvailable,
} from './services/storageService';
import { getStudentInfo } from './services/gradingUtils';
import {
  chooseExportDirectory, loadDirectoryHandle, clearDirectoryHandle,
  writeResultFile, ensurePermission, supportsDirectoryPicker,
  readResultFiles, mergeRecoveredFiles,
  FileSystemDirectoryHandle,
} from './services/fileExportService';

const GradingContext = createContext<GradingContextType | undefined>(undefined);

export const useGrading = () => {
  const context = useContext(GradingContext);
  if (!context) throw new Error('useGrading must be used within a GradingProvider');
  return context;
};

/** 本地存储键 */
const STORAGE_KEY = 'autograde-pro-state-v2';

interface PersistedState {
  settings?: Partial<AppSettings>;
  rubric?: string;
  dimensions?: RubricDimension[];
  referenceAnswer?: string;
  batchConfig?: Partial<BatchConfig>;
}

/** 从本地存储读取状态（API Key 不持久化，避免泄露） */
function loadPersisted(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed ? parsed : {};
  } catch {
    return {};
  }
}

/** 保存状态到本地存储 */
function savePersisted(state: PersistedState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* 存储不可用时忽略，不影响功能 */
  }
}

const GradingProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const persisted = useRef(loadPersisted()).current;

  const [files, setFiles] = useState<HomeworkFile[]>([]);
  const [rubric, setRubric] = useState<string>(persisted.rubric ?? DEFAULT_RUBRIC);
  const [dimensions, setDimensions] = useState<RubricDimension[]>(persisted.dimensions ?? DEFAULT_DIMENSIONS);
  const [referenceAnswer, setReferenceAnswer] = useState<string>(persisted.referenceAnswer ?? '');
  const [batchConfig, setBatchConfig] = useState<BatchConfig>({ ...DEFAULT_BATCH_CONFIG, ...persisted.batchConfig });
  const [settings, setSettings] = useState<AppSettings>({ ...DEFAULT_SETTINGS, ...persisted.settings });
  const [isGrading, setIsGrading] = useState(false);
  const [currentGradingFile, setCurrentGradingFile] = useState<string | undefined>(undefined);
  const [storageAvailable, setStorageAvailable] = useState(true);
  /** 当前待导入作业的批次名称（可留空自动生成） */
  const [currentBatchName, setCurrentBatchName] = useState<string>('');
  /** 最近一次导入的批次，用于把连续导入合并为同一批次 */
  const lastBatchRef = useRef<{ id: string; name: string; at: number } | null>(null);
  /** 已授权的导出目录（用户指定的本地文件夹） */
  const [exportDir, setExportDir] = useState<FileSystemDirectoryHandle | null>(null);
  const [restoredFromStorage, setRestoredFromStorage] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | undefined>(undefined);

  // 用 ref 保存目录句柄，避免 persistFile 因依赖变化而重建
  const exportDirRef = useRef<FileSystemDirectoryHandle | null>(null);
  // 用 ref 保存当前文件列表，供异步回调读取最新值
  const filesRef = useRef<HomeworkFile[]>([]);
  filesRef.current = files;

  /**
   * 启动时恢复已授权的导出目录句柄。
   */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!supportsDirectoryPicker()) return;
      try {
        const handle = await loadDirectoryHandle();
        if (cancelled || !handle) return;

        // 句柄权限可能在浏览器重启后过期（变为 prompt）。
        // 这里只查询不弹窗：权限仍是 granted 就直接恢复；
        // 变成 prompt 也先恢复句柄，等用户下次写入时再触发授权弹窗。
        const perm = handle.queryPermission
          ? await handle.queryPermission({ mode: 'readwrite' })
          : 'granted';

        if (cancelled) return;
        exportDirRef.current = handle;
        setExportDir(handle);
        console.info(`[autograde] 已恢复导出目录「${handle.name}」，当前权限：${perm}`);
      } catch (err) {
        console.warn('[autograde] 恢复导出目录失败：', err);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /**
   * 启动时从本地恢复历史作业与批改结果。
   * 这样关掉浏览器再打开，之前的评分仍然可见、可导出。
   */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const available = await isStorageAvailable();
      if (cancelled) return;
      setStorageAvailable(available);
      if (!available) return;

      try {
        const saved = await loadAllFiles();
        if (cancelled) return;

        if (saved.length > 0) {
          // 恢复时把「处理中」的记录还原为待处理，避免出现永远转圈的僵尸任务
          const restored = saved.map(f =>
            f.status === FileStatus.PROCESSING
              ? { ...f, status: FileStatus.PENDING }
              : f,
          );
          setFiles(restored);
          setRestoredFromStorage(true);
        }
        const meta = await getMeta<string>('lastSavedAt');
        if (!cancelled && meta) setLastSavedAt(meta);
      } catch (err) {
        console.warn('[autograde] 恢复历史结果失败：', err);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /**
   * 单份作业落盘。批改状态变化时调用。
   */
  const persistFile = useCallback(async (file: HomeworkFile) => {
    const ok = await saveFile(file);
    if (ok) {
      const stamp = new Date().toISOString();
      setLastSavedAt(stamp);
      await setMeta('lastSavedAt', stamp);
    } else {
      setStorageAvailable(false);
    }

    // 若用户已授权本地文件夹，同时把结果写入该文件夹
    if (exportDirRef.current) {
      try {
        await writeResultFile(exportDirRef.current, file);
      } catch (err) {
        console.warn('[autograde] 写入本地文件失败：', err);
      }
    }
  }, []);

  // 持久化配置（不含 API Key）
  useEffect(() => {
    savePersisted({
      settings: {
        modelProvider: settings.modelProvider,
        customBaseUrl: settings.customBaseUrl,
        modelName: settings.modelName,
        temperature: settings.temperature,
        maxTokens: settings.maxTokens,
        timeoutMs: settings.timeoutMs,
      },
      rubric,
      dimensions,
      referenceAnswer,
      batchConfig,
    });
  }, [settings, rubric, dimensions, referenceAnswer, batchConfig]);

  const addFiles = useCallback(async (newFiles: File[]) => {
    const validFiles = newFiles.filter(f => !f.name.startsWith('.'));
    const processedFiles: HomeworkFile[] = [];

    // 同一次导入的作业归入同一批次，便于日后按批次查找。
    // 若短时间内连续导入（多选文件、拖入多个），视为同一批次，
    // 否则一次导入多份作业会被拆成多个批次，批改历史就乱了。
    const now = Date.now();
    const importedAt = new Date(now).toISOString();

    const recentBatch = lastBatchRef.current;
    const CONTINUE_BATCH_MS = 60_000; // 1 分钟内连续导入视为同一批次
    // 连续导入（1 分钟内）视为同一次导入：
    // - 教师又填了批次名 -> 以新名称开新批次
    // - 教师没填或填了同名 -> 沿用上一批次
    const isContinuation =
      recentBatch !== null &&
      now - recentBatch.at < CONTINUE_BATCH_MS &&
      (!currentBatchName.trim() || currentBatchName.trim() === recentBatch.name);

    const batchId = isContinuation ? recentBatch.id : `b${now.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    let batchName = currentBatchName.trim();
    if (!batchName) {
      if (isContinuation) {
        batchName = recentBatch.name;
      } else {
        // 同一天内多次批改时自动加序号，避免出现几个同名批次
        const dayKey = new Date(now).toLocaleDateString('zh-CN');
        const sameDayCount = files.filter(
          f => f.batchName && f.batchName.startsWith(`批改 ${dayKey}`),
        ).length;
        batchName = sameDayCount > 0
          ? `批改 ${dayKey} (${sameDayCount + 1})`
          : `批改 ${dayKey}`;
      }
    }

    lastBatchRef.current = { id: batchId, name: batchName, at: now };

    for (const f of validFiles) {
      const id = Math.random().toString(36).slice(2, 11);
      try {
        const parsed = await parseHomeworkFile(f);
        // 导入时即从文件名解析学号与姓名，方便教师在列表中核对与后续修改
        const info = getStudentInfo({ name: f.name } as HomeworkFile);
        processedFiles.push({
          id,
          name: f.name,
          type: f.type,
          size: f.size,
          status: FileStatus.PENDING,
          base64Data: parsed.base64Data,
          textContent: parsed.textContent,
          importedAt,
          batchId,
          batchName,
          studentId: info.studentId || undefined,
          studentName: info.studentName || undefined,
        });
      } catch (err) {
        // 单个文件解析失败不阻断整批，标记为错误并保留原因
        processedFiles.push({
          id,
          name: f.name,
          type: f.type,
          size: f.size,
          status: FileStatus.ERROR,
          errorMessage: err instanceof Error ? err.message : '文件解析失败。',
          importedAt,
          batchId,
          batchName,
        });
      }
    }

    setFiles(prev => [...prev, ...processedFiles]);
    // 立即落盘，避免刷新后丢失刚导入的作业
    processedFiles.forEach(f => { void persistFile(f); });
    // 导入完成后清空批次名，方便下一次导入时重新填写
    // （若教师正在连续导入多份作业，isContinuation 会让它们归入同一批次）
  }, [persistFile, currentBatchName, files]);

  const removeFile = useCallback((id: string) => {
    setFiles(prev => prev.filter(f => f.id !== id));
    void deleteFile(id);
  }, []);

  const updateFileStatus = useCallback((id: string, status: FileStatus, result?: GradingResult, error?: string) => {
    setFiles(prev => {
      const next = prev.map(f => {
        if (f.id !== id) return f;
        const updated = {
          ...f,
          status,
          result,
          errorMessage: error,
          // 记录批改完成时间，便于按时间查找与排序
          gradedAt: status === FileStatus.COMPLETED
            ? (f.gradedAt || new Date().toISOString())
            : f.gradedAt,
        };
        // 状态变化即落盘，保证中途关闭浏览器也不丢已批改的部分
        void persistFile(updated);
        return updated;
      });
      return next;
    });
  }, [persistFile]);

  /** 更新结果（教师人工复核编辑） */
  const updateResult = useCallback((id: string, patch: Partial<GradingResult>) => {
    setFiles(prev => prev.map(f => {
      if (f.id !== id || !f.result) return f;
      const updated = { ...f, result: { ...f.result, ...patch } };
      void persistFile(updated);
      return updated;
    }));
  }, [persistFile]);

  /** 清空全部作业与批改结果（同时清除本地存储） */
  const clearAllResults = useCallback(async () => {
    await clearAllFiles();
    setFiles([]);
    setRestoredFromStorage(false);
    setLastSavedAt(undefined);
    await setMeta('lastSavedAt', '');
  }, []);

  /** 重命名批次：改的是批次内所有作业的 batchName */
  const renameBatch = useCallback((batchId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setFiles(prev => {
      const next = prev.map(f => {
        if (f.batchId !== batchId) return f;
        const updated = { ...f, batchName: trimmed };
        void persistFile(updated);
        return updated;
      });
      return next;
    });
  }, [persistFile]);

  /** 删除批次：连同批次内全部作业一起删除 */
  const deleteBatch = useCallback(async (batchId: string) => {
    const targets = files.filter(f => f.batchId === batchId);
    setFiles(prev => prev.filter(f => f.batchId !== batchId));
    for (const t of targets) {
      await deleteFile(t.id);
    }
  }, [files]);

  /** 让用户选择导出文件夹并授权写入 */
  const chooseExportDir = useCallback(async (): Promise<boolean> => {
    if (!supportsDirectoryPicker()) return false;
    const handle = await chooseExportDirectory('readwrite');
    if (!handle) return false;
    exportDirRef.current = handle;
    setExportDir(handle);

    // 立即把已完成的记录补写到文件夹，避免用户要等下次批改才看到文件
    const done = filesRef.current.filter(f => f.status === FileStatus.COMPLETED);
    for (const f of done) {
      try {
        await writeResultFile(handle, f);
      } catch (err) {
        console.warn('[autograde] 补写历史结果失败：', err);
      }
    }
    return true;
  }, []);

  /** 取消导出文件夹，回到仅浏览器存储 */
  const disableExportDir = useCallback(async () => {
    exportDirRef.current = null;
    setExportDir(null);
    await clearDirectoryHandle();
  }, []);

  /** 设置某份作业的学号与姓名 */
  const setStudentInfo = useCallback((id: string, studentId: string, studentName: string) => {
    setFiles(prev => prev.map(f => {
      if (f.id !== id) return f;
      const updated = { ...f, studentId, studentName };
      void persistFile(updated);
      return updated;
    }));
  }, [persistFile]);

  /**
   * 从已授权的保存文件夹恢复批改结果。
   *
   * 适用于：换了电脑 / 换了浏览器 / 换了端口，IndexedDB 里的数据读不到，
   * 但保存文件夹里还留着自动写出的 JSON 文件的情况。
   */
  const recoverFromFolder = useCallback(async () => {
    const handle = exportDirRef.current;
    if (!handle) return { added: 0, updated: 0, total: 0 };

    const recovered = await readResultFiles(handle);
    if (recovered.length === 0) return { added: 0, updated: 0, total: 0 };

    const { files, added, updated } = mergeRecoveredFiles(recovered, filesRef.current);
    setFiles(files);
    // 恢复出来的记录也写回 IndexedDB，之后即可正常自动保存
    for (const f of files) {
      if (!f.id.startsWith('r')) continue;
      await saveFile(f);
    }
    const stamp = new Date().toISOString();
    setLastSavedAt(stamp);
    await setMeta('lastSavedAt', stamp);

    return { added, updated, total: recovered.length };
  }, []);

  const updateSettings = useCallback((newSettings: Partial<AppSettings>) => {
    setSettings(prev => ({ ...prev, ...newSettings }));
  }, []);

  const updateBatchConfig = useCallback((cfg: Partial<BatchConfig>) => {
    setBatchConfig(prev => ({ ...prev, ...cfg }));
  }, []);

  /** 执行单份作业的批改 */
  const runGrade = useCallback(async (file: HomeworkFile): Promise<void> => {
    updateFileStatus(file.id, FileStatus.PROCESSING);
    setCurrentGradingFile(file.name);
    try {
      const result = await gradeHomework({
        file,
        rubric,
        dimensions,
        referenceAnswer,
        settings,
        batchConfig,
      });
      updateFileStatus(file.id, FileStatus.COMPLETED, result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '未知错误';
      updateFileStatus(file.id, FileStatus.ERROR, undefined, msg);
    } finally {
      setCurrentGradingFile(undefined);
    }
  }, [rubric, dimensions, referenceAnswer, settings, batchConfig, updateFileStatus]);

  const startBatchGrading = useCallback(async () => {
    setIsGrading(true);
    try {
      const filesToGrade = files.filter(f => f.status === FileStatus.PENDING || f.status === FileStatus.ERROR);
      // 串行执行，避免触发厂商限流；单个失败不影响后续
      for (const file of filesToGrade) {
        await runGrade(file);
      }
    } finally {
      setIsGrading(false);
      setCurrentGradingFile(undefined);
    }
  }, [files, runGrade]);

  const reGradeFile = useCallback(async (id: string) => {
    const file = files.find(f => f.id === id);
    if (!file) return;
    await runGrade(file);
  }, [files, runGrade]);

  const value: GradingContextType = {
    files,
    addFiles,
    removeFile,
    updateFileStatus,
    updateResult,
    setStudentInfo,
    settings,
    updateSettings,
    rubric,
    setRubric,
    dimensions,
    setDimensions,
    referenceAnswer,
    setReferenceAnswer,
    batchConfig,
    updateBatchConfig,
    startBatchGrading,
    reGradeFile,
    isGrading,
    currentGradingFile,
    clearAllResults,
    storageAvailable,
    restoredFromStorage,
    lastSavedAt,
    currentBatchName,
    setCurrentBatchName,
    renameBatch,
    deleteBatch,
    exportDirReady: exportDir !== null,
    exportDirName: exportDir?.name,
    exportDirHandle: exportDir ?? undefined,
    chooseExportDir,
    disableExportDir,
    recoverFromFolder,
  };

  return (
    <GradingContext.Provider value={value}>
      {children}
    </GradingContext.Provider>
  );
};

const App: React.FC = () => {
  return (
    <GradingProvider>
      <HashRouter>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="upload" element={<FileUpload />} />
            <Route path="rubric" element={<RubricEditor />} />
            <Route path="results" element={<ResultsView />} />
            <Route path="settings" element={<SettingsView />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </GradingProvider>
  );
};

export default App;

