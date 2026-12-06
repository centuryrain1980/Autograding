import React, { useMemo, useState } from 'react';
import { useGrading } from '../App';
import ResultDetailModal from './ResultDetailModal';
import {
  Download, RotateCcw, Eye, AlertCircle, CheckCircle2, Filter, Pencil,
  HardDrive, Trash2, Search, ArrowUpDown, FolderOpen, X, ChevronRight,
} from 'lucide-react';
import { FileStatus, HomeworkFile } from '../types';
import { exportToExcel } from '../services/excelExportService';
import { buildCsvContent, writeCsvFile, FileSystemDirectoryHandle } from '../services/fileExportService';
import { getFinalScore, getFinalScoreText, getFinalDimensions, hasTeacherRevision } from '../services/gradingUtils';

type FilterKey = 'all' | 'completed' | 'pending' | 'error' | 'needsReview';
type SortKey = 'time-desc' | 'time-asc' | 'score-desc' | 'score-asc' | 'name';

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'time-desc', label: '批改时间（新→旧）' },
  { key: 'time-asc', label: '批改时间（旧→新）' },
  { key: 'score-desc', label: '分数（高→低）' },
  { key: 'score-asc', label: '分数（低→高）' },
  { key: 'name', label: '文件名（A→Z）' },
];

/** 从 "85/100" 中解析数值 */
const parseScore = (scoreStr: string | undefined): number | null => {
  if (!scoreStr) return null;
  const match = scoreStr.match(/(\d+(\.\d+)?)/);
  return match ? parseFloat(match[0]) : null;
};

const ResultsView: React.FC = () => {
  const {
    files, reGradeFile, updateResult, clearAllResults,
    storageAvailable, lastSavedAt, renameBatch, deleteBatch,
    exportDirReady, exportDirName, exportDirHandle,
  } = useGrading();

  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sortKey, setSortKey] = useState<SortKey>('time-desc');
  const [keyword, setKeyword] = useState('');
  const [batchFilter, setBatchFilter] = useState<string>('all');
  const [exportError, setExportError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [renamingBatch, setRenamingBatch] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteBatch, setConfirmDeleteBatch] = useState<string | null>(null);
  const [writeMsg, setWriteMsg] = useState('');

  // 只存 id，渲染时从 files 实时取，避免持有过期快照导致编辑后不刷新
  const selectedFile = useMemo(
    () => files.find(f => f.id === selectedFileId) ?? null,
    [files, selectedFileId],
  );

  /** 汇总批次信息 */
  const batches = useMemo(() => {
    const map = new Map<string, { id: string; name: string; files: HomeworkFile[]; importedAt?: string }>();
    files.forEach(f => {
      if (!f.batchId) return;
      const cur = map.get(f.batchId) ?? { id: f.batchId, name: f.batchName || '未命名批次', files: [], importedAt: f.importedAt };
      cur.files.push(f);
      if (!cur.importedAt || (f.importedAt && f.importedAt < cur.importedAt)) cur.importedAt = f.importedAt;
      map.set(f.batchId, cur);
    });
    return Array.from(map.values())
      .map(b => {
        const scores = b.files
          .map(f => f.result?.numericScore)
          .filter((s): s is number => typeof s === 'number');
        return {
          ...b,
          completed: b.files.filter(f => f.status === FileStatus.COMPLETED).length,
          averageScore: scores.length ? scores.reduce((s, v) => s + v, 0) / scores.length : undefined,
        };
      })
      .sort((a, b) => (b.importedAt || '').localeCompare(a.importedAt || ''));
  }, [files]);

  // 动态列：所有出现过的评分维度名
  const uniqueDetailKeys = useMemo(() => {
    const keys = new Set<string>();
    files.forEach(f => f.result?.details?.forEach(d => keys.add(d.name)));
    return Array.from(keys);
  }, [files]);

  const needsReviewCount = files.filter(
    f => f.status === FileStatus.COMPLETED && (f.result?.confidence ?? 100) < 70,
  ).length;

  /** 核心：按 批次 + 状态 + 关键词 过滤，再排序 */
  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const list = files.filter(f => {
      if (batchFilter !== 'all' && f.batchId !== batchFilter) return false;

      if (filter === 'completed' && f.status !== FileStatus.COMPLETED) return false;
      if (filter === 'pending' && f.status !== FileStatus.PENDING && f.status !== FileStatus.PROCESSING) return false;
      if (filter === 'error' && f.status !== FileStatus.ERROR) return false;
      if (filter === 'needsReview' && !(f.status === FileStatus.COMPLETED && (f.result?.confidence ?? 100) < 70)) return false;

      if (kw) {
        // 关键词命中：文件名、结论、评语、维度反馈、知识点
        const haystack = [
          f.name,
          f.result?.verdict,
          f.result?.summary,
          f.result?.suggestions,
          f.result?.gradeLevel,
          ...(f.result?.details?.map(d => `${d.name} ${d.feedback ?? ''}`) ?? []),
          ...(f.result?.knowledgePoints?.map(k => k.name) ?? []),
        ].filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(kw)) return false;
      }
      return true;
    });

    const scoreOf = (f: HomeworkFile) =>
      f.result?.numericScore ?? (parseScore(f.result?.score) ?? -1);

    const sorted = [...list];
    switch (sortKey) {
      case 'time-desc':
        sorted.sort((a, b) => (b.gradedAt || b.importedAt || '').localeCompare(a.gradedAt || a.importedAt || ''));
        break;
      case 'time-asc':
        sorted.sort((a, b) => (a.gradedAt || a.importedAt || '').localeCompare(b.gradedAt || b.importedAt || ''));
        break;
      case 'score-desc':
        sorted.sort((a, b) => scoreOf(b) - scoreOf(a));
        break;
      case 'score-asc':
        sorted.sort((a, b) => scoreOf(a) - scoreOf(b));
        break;
      case 'name':
        sorted.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
        break;
    }
    return sorted;
  }, [files, batchFilter, filter, keyword, sortKey]);

  const handleExport = async () => {
    setExportError('');
    try {
      // 导出当前筛选结果，而不只是全部
      // 分数与评价一律以教师修正后的值为准（未修正则用模型最终结果）
      await exportToExcel(filtered.length ? filtered : files);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : '导出失败，请重试。');
    }
  };

  const FILTER_OPTIONS: { key: FilterKey; label: string; count: number }[] = [
    { key: 'all', label: '全部', count: files.length },
    { key: 'completed', label: '已完成', count: files.filter(f => f.status === FileStatus.COMPLETED).length },
    { key: 'pending', label: '待处理', count: files.filter(f => f.status === FileStatus.PENDING || f.status === FileStatus.PROCESSING).length },
    { key: 'needsReview', label: '待复核', count: needsReviewCount },
    { key: 'error', label: '失败', count: files.filter(f => f.status === FileStatus.ERROR).length },
  ];

  const formatTime = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  return (
    <div className="p-8 max-w-[1600px] mx-auto space-y-4 animate-fade-in">
      <div className="flex justify-between items-center flex-wrap gap-3">
        <div>
          <h2 className="text-2xl font-bold text-fluent-text">批改记录</h2>
          <p className="text-sm text-gray-500 mt-1">
            {needsReviewCount > 0 && (
              <span className="text-amber-600 font-medium">有 {needsReviewCount} 份作业置信度较低，建议人工复核</span>
            )}
            {needsReviewCount === 0 && '所有历史批改记录都在这里，可搜索、筛选与导出。'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {exportDirReady && (
            <button
              onClick={async () => {
                setWriteMsg('');
                const csv = buildCsvContent(filtered.length ? filtered : files);
                if (!csv) { setWriteMsg('没有可保存的成绩单'); return; }
                const name = await writeCsvFile(
                  exportDirHandle as FileSystemDirectoryHandle,
                  csv,
                  `批改成绩单_${new Date().toISOString().slice(0, 10)}.csv`,
                );
                setWriteMsg(name ? `已保存：${name}` : '保存失败，请检查文件夹权限');
              }}
              disabled={files.filter(f => f.status === FileStatus.COMPLETED).length === 0}
              className="px-4 py-2 border border-fluent-primary text-fluent-primary rounded-md flex items-center gap-2 text-sm font-medium transition-colors hover:bg-fluent-primary/5 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FolderOpen size={16} /> 保存成绩单到文件夹
            </button>
          )}
          <button
            onClick={handleExport}
            disabled={files.filter(f => f.status === FileStatus.COMPLETED).length === 0}
            className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-md flex items-center gap-2 text-sm font-medium shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Download size={16} /> 导出 Excel (.xlsx)
          </button>
        </div>
      </div>

      {exportError && (
        <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-2.5 rounded-lg text-sm">
          <AlertCircle size={15} /> {exportError}
        </div>
      )}
      {writeMsg && (
        <div className="flex items-center gap-2 bg-green-50 border border-green-200 text-green-800 px-4 py-2.5 rounded-lg text-sm">
          <CheckCircle2 size={15} /> {writeMsg}
        </div>
      )}

      {/* 自动保存状态 */}
      <div className="flex items-center justify-between gap-3 flex-wrap px-4 py-2.5 bg-white border border-fluent-border rounded-lg">
        <div className="flex items-center gap-2 text-sm text-gray-600 min-w-0">
          <HardDrive size={15} className={storageAvailable ? 'text-green-600 shrink-0' : 'text-amber-600 shrink-0'} />
          {storageAvailable ? (
            <span className="truncate">
              结果已自动保存到本机浏览器
              {lastSavedAt && <span className="text-gray-400"> · 最近保存 {new Date(lastSavedAt).toLocaleString('zh-CN')}</span>}
              {exportDirReady && (
                <span className="text-green-700"> · 同时写入文件夹「{exportDirName}」</span>
              )}
            </span>
          ) : (
            <span className="text-amber-700">本地存储不可用，结果仅保存在当前页面</span>
          )}
        </div>
        {files.length > 0 && (
          confirmClear ? (
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-red-600">确认清空全部 {files.length} 条？不可恢复</span>
              <button
                onClick={async () => { await clearAllResults(); setConfirmClear(false); }}
                className="text-xs px-3 py-1.5 bg-red-600 text-white rounded hover:bg-red-700"
              >
                确认清空
              </button>
              <button onClick={() => setConfirmClear(false)} className="text-xs px-3 py-1.5 border border-gray-300 rounded hover:bg-gray-50">
                取消
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmClear(true)}
              className="text-xs px-3 py-1.5 border border-gray-300 rounded hover:bg-red-50 hover:text-red-600 transition-colors flex items-center gap-1 shrink-0"
            >
              <Trash2 size={13} /> 清空记录
            </button>
          )
        )}
      </div>

      {/* 搜索栏 */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[260px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
          <input
            type="text"
            value={keyword}
            onChange={e => setKeyword(e.target.value)}
            placeholder="搜索文件名、学生姓名、评语内容、知识点…"
            className="w-full pl-9 pr-9 py-2.5 border border-gray-300 rounded-lg bg-white outline-none focus:border-fluent-primary focus:ring-2 focus:ring-fluent-primary/20 text-sm"
          />
          {keyword && (
            <button
              onClick={() => setKeyword('')}
              title="清除搜索"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* 排序 */}
        <div className="flex items-center gap-2">
          <ArrowUpDown size={15} className="text-gray-400" />
          <select
            value={sortKey}
            onChange={e => setSortKey(e.target.value as SortKey)}
            className="px-3 py-2 border border-gray-300 rounded-lg bg-white outline-none focus:border-fluent-primary text-sm"
          >
            {SORT_OPTIONS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </div>
      </div>

      {/* 状态筛选 */}
      <div className="flex items-center gap-2 flex-wrap">
        <Filter size={15} className="text-gray-400" />
        {FILTER_OPTIONS.map(opt => (
          <button
            key={opt.key}
            onClick={() => setFilter(opt.key)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
              filter === opt.key ? 'bg-fluent-primary text-white' : 'bg-white border border-gray-200 text-gray-600 hover:border-gray-300'
            }`}
          >
            {opt.label} {opt.count}
          </button>
        ))}
      </div>

      {/* 批次历史 */}
      {batches.length > 0 && (
        <section className="bg-white border border-fluent-border rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-fluent-border flex items-center gap-2 bg-gray-50">
            <FolderOpen size={15} className="text-fluent-primary" />
            <span className="font-medium text-gray-700 text-sm">批改批次</span>
            <span className="text-xs text-gray-400">{batches.length} 个批次，共 {files.length} 份作业</span>
          </div>
          <div className="flex flex-wrap gap-2 p-3">
            <button
              onClick={() => setBatchFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                batchFilter === 'all'
                  ? 'bg-fluent-primary text-white border-fluent-primary'
                  : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
              }`}
            >
              全部批次 ({files.length})
            </button>
            {batches.map(b => (
              <div key={b.id} className="flex items-center gap-1">
                <button
                  data-batch-filter={b.id}
                  onClick={() => setBatchFilter(batchFilter === b.id ? 'all' : b.id)}
                  title={`${b.name} · 共 ${b.files.length} 份 · 已完成 ${b.completed}${b.averageScore !== undefined ? ` · 均分 ${b.averageScore.toFixed(0)}` : ''}`}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    batchFilter === b.id
                      ? 'bg-fluent-primary text-white border-fluent-primary'
                      : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
                  }`}
                >
                  <span className="font-medium">{b.name}</span>
                  <span className={batchFilter === b.id ? 'text-white/70' : 'text-gray-400'}>
                    {' '}({b.count})
                  </span>
                  {b.averageScore !== undefined && (
                    <span className={batchFilter === b.id ? 'text-white/70' : 'text-gray-400'}>
                      {' '}均分 {b.averageScore.toFixed(0)}
                    </span>
                  )}
                </button>
                {/* 重命名 */}
                {renamingBatch === b.id ? (
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={e => setRenameDraft(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { renameBatch(b.id, renameDraft); setRenamingBatch(null); }
                      if (e.key === 'Escape') setRenamingBatch(null);
                    }}
                    onBlur={() => { renameBatch(b.id, renameDraft); setRenamingBatch(null); }}
                    className="px-2 py-1 border border-fluent-primary rounded text-xs w-32 outline-none"
                  />
                ) : (
                  <button
                    data-batch-rename={b.id}
                    onClick={() => { setRenamingBatch(b.id); setRenameDraft(b.name); }}
                    title="重命名批次"
                    className="p-1 text-gray-400 hover:text-fluent-primary"
                  >
                    <Pencil size={12} />
                  </button>
                )}
                {/* 删除批次 */}
                {confirmDeleteBatch === b.id ? (
                  <span className="flex items-center gap-1">
                    <button
                      onClick={async () => { await deleteBatch(b.id); setConfirmDeleteBatch(null); }}
                      className="text-[11px] px-2 py-1 bg-red-600 text-white rounded"
                    >
                      确认删除
                    </button>
                    <button
                      onClick={() => setConfirmDeleteBatch(null)}
                      className="text-[11px] px-2 py-1 border border-gray-300 rounded"
                    >
                      取消
                    </button>
                  </span>
                ) : (
                  <button
                    data-batch-delete={b.id}
                    onClick={() => setConfirmDeleteBatch(b.id)}
                    title="删除该批次"
                    className="p-1 text-gray-400 hover:text-red-500"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 表格 */}
      <div className="bg-white rounded-xl border border-fluent-border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-max">
            <thead className="bg-gray-50 sticky top-0 z-10 shadow-sm">
              <tr>
                <th className="p-4 font-semibold text-gray-600 border-b min-w-[160px] sticky left-0 bg-gray-50 z-20">文件名</th>
                <th className="p-4 font-semibold text-gray-600 border-b w-[110px]">得分/等级</th>
                <th className="p-4 font-semibold text-gray-600 border-b w-[140px]">批改时间</th>
                {uniqueDetailKeys.map(key => (
                  <React.Fragment key={key}>
                    <th className="p-4 font-semibold text-gray-600 border-b min-w-[90px] border-l border-gray-100 bg-blue-50/30">{key}(分)</th>
                    <th className="p-4 font-semibold text-gray-600 border-b min-w-[220px] max-w-[320px] bg-blue-50/10">{key}(评)</th>
                  </React.Fragment>
                ))}
                <th className="p-4 font-semibold text-gray-600 border-b w-[280px]">评价结论 / 评语</th>
                <th className="p-4 font-semibold text-gray-600 border-b w-[110px]">状态</th>
                <th className="p-4 font-semibold text-gray-600 border-b w-[100px] sticky right-0 bg-gray-50 z-20">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.map(file => (
                <tr key={file.id} className="hover:bg-gray-50/50 align-top group">
                  <td className="p-4 font-medium text-gray-800 break-words sticky left-0 bg-white group-hover:bg-gray-50 z-10">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {file.name}
                      {file.result?.teacherConfirmed && (
                        <span className="text-[10px] px-1.5 py-0.5 bg-green-50 text-green-600 rounded">已确认</span>
                      )}
                    </div>
                    {file.batchName && (
                      <span className="text-[10px] text-gray-400 mt-0.5 inline-block">{file.batchName}</span>
                    )}
                  </td>
                  <td className="p-4">
                    <div className="font-bold text-fluent-primary">
                      {getFinalScoreText(file.result) || '-'}
                    </div>
                    {hasTeacherRevision(file.result) && (
                      <div className="text-[10px] text-amber-600 mt-0.5 font-medium">教师已修正</div>
                    )}
                    {file.result?.gradeLevel && !hasTeacherRevision(file.result) && (
                      <div className="text-xs text-gray-500 mt-0.5">{file.result.gradeLevel}</div>
                    )}
                  </td>

                  <td className="p-4 text-xs text-gray-500 whitespace-nowrap">
                    {formatTime(file.gradedAt) || formatTime(file.importedAt) || '-'}
                    {file.gradedAt && file.importedAt && file.gradedAt !== file.importedAt && (
                      <span className="block text-gray-400 text-[10px]">
                        导入 {formatTime(file.importedAt).slice(5)}
                      </span>
                    )}
                  </td>

                  {uniqueDetailKeys.map(key => {
                    const detail = getFinalDimensions(file.result).find(d => d.name === key);
                    const original = file.result?.details?.find(d => d.name === key);
                    const changed = detail && original && detail.score !== original.score;
                    return (
                      <React.Fragment key={key}>
                        <td className="p-4 border-l border-gray-50 text-sm font-semibold text-gray-700 bg-blue-50/10 group-hover:bg-blue-50/20">
                          {detail ? detail.score : '-'}
                          {changed && <span className="ml-1 text-[10px] text-amber-600">改</span>}
                        </td>
                        <td className="p-4 text-xs text-gray-500 max-w-[320px] truncate bg-blue-50/5 group-hover:bg-blue-50/10" title={detail?.feedback}>
                          {detail ? detail.feedback : '-'}
                        </td>
                      </React.Fragment>
                    );
                  })}

                  <td className="p-4 text-sm text-gray-600 max-w-[280px]">
                    <p className="truncate" title={file.result?.verdict || file.result?.summary}>
                      {file.result?.verdict || file.result?.summary || file.errorMessage || '-'}
                    </p>
                    {file.result && (file.result.confidence ?? 100) < 70 && (
                      <span className="text-[10px] text-amber-600 mt-1 inline-block">置信度低，建议复核</span>
                    )}
                  </td>

                  <td className="p-4">
                    {file.status === FileStatus.COMPLETED && (
                      <span className="inline-flex items-center gap-1 text-green-600 text-xs font-bold px-2 py-1 bg-green-50 rounded-full whitespace-nowrap">
                        <CheckCircle2 size={12} /> 完成
                      </span>
                    )}
                    {file.status === FileStatus.PENDING && <span className="text-gray-400 text-xs">待处理</span>}
                    {file.status === FileStatus.PROCESSING && <span className="text-fluent-primary text-xs animate-pulse">处理中...</span>}
                    {file.status === FileStatus.ERROR && (
                      <span className="inline-flex items-center gap-1 text-red-600 text-xs font-bold px-2 py-1 bg-red-50 rounded-full whitespace-nowrap">
                        <AlertCircle size={12} /> 错误
                      </span>
                    )}
                  </td>

                  <td className="p-4 sticky right-0 bg-white group-hover:bg-gray-50 z-10">
                    <div className="flex items-center gap-1">
                      {file.status === FileStatus.COMPLETED && (
                        <button onClick={() => setSelectedFileId(file.id)} title="查看详情" className="text-gray-400 hover:text-fluent-primary hover:bg-blue-50 p-2 rounded-full transition-all">
                          <Eye size={18} />
                        </button>
                      )}
                      {file.status === FileStatus.COMPLETED && (
                        <button
                          onClick={() => updateResult(file.id, { teacherConfirmed: true })}
                          title="标记为教师已确认"
                          className={`p-2 rounded-full transition-all ${file.result?.teacherConfirmed ? 'text-green-600' : 'text-gray-400 hover:text-green-600'}`}
                        >
                          <Pencil size={18} />
                        </button>
                      )}
                      <button
                        onClick={() => reGradeFile(file.id)}
                        title="重新批改"
                        disabled={file.status === FileStatus.PROCESSING}
                        className="text-gray-400 hover:text-fluent-primary hover:bg-blue-50 p-2 rounded-full transition-all disabled:opacity-30"
                      >
                        <RotateCcw size={18} className={file.status === FileStatus.PROCESSING ? 'animate-spin' : ''} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6 + uniqueDetailKeys.length * 2} className="p-8 text-center text-gray-400">
                    {files.length === 0
                      ? '暂无数据，请先导入作业。'
                      : `没有符合条件的记录${keyword ? `（搜索「${keyword}」）` : ''}。`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedFile && <ResultDetailModal file={selectedFile} onClose={() => setSelectedFileId(null)} />}
    </div>
  );
};

export default ResultsView;
