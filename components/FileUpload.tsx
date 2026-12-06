import React, { useRef, useState } from 'react';
import { useGrading } from '../App';
import { UploadCloud, FileText, Image as ImageIcon, Trash2, FolderOpen, AlertCircle } from 'lucide-react';
import { FileStatus } from '../types';

const ACCEPTED = '.docx,.pdf,.png,.jpg,.jpeg,.webp,.txt';

const FileUpload: React.FC = () => {
  const { files, addFiles, removeFile, currentBatchName, setCurrentBatchName, setStudentInfo } = useGrading();
  const [studentSheet, setStudentSheet] = useState('');
  const [parseMsg, setParseMsg] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');

  const handleFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setError('');
    const files_ = Array.from(list);
    const bad = files_.filter(f => {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
      return !['docx', 'pdf', 'png', 'jpg', 'jpeg', 'webp', 'txt'].includes(ext);
    });
    if (bad.length > 0) {
      setError(`不支持的格式：${bad.map(f => f.name).join('、')}。请使用 .docx / .pdf / .png / .jpg / .txt。`);
    }
    const valid = files_.filter(f => !bad.includes(f));
    if (valid.length === 0) return;
    try {
      await addFiles(valid);
    } catch (err) {
      setError(err instanceof Error ? err.message : '文件读取失败，请重试。');
    }
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  };

  /**
   * 解析「学号 姓名」对照表。
   * 支持制表符、空格、逗号分隔，每行一条。
   */
  const parseStudentSheet = () => {
    const lines = studentSheet.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const map = new Map<string, { id: string; name: string }>();
    for (const line of lines) {
      const parts = line.split(/[\t,，\s]+/).filter(Boolean);
      if (parts.length < 2) continue;
      const [id, name] = parts;
      if (!id || !name) continue;
      map.set(id, { id, name });
    }
    setParseMsg(map.size > 0 ? `已识别 ${map.size} 条学号姓名对照` : '未识别到有效行，格式示例：20240101 张三');
    return map;
  };

  /**
   * 按学号或姓名匹配作业文件名，套用学号姓名。
   */
  const applyStudentSheet = () => {
    const map = parseStudentSheet();
    if (map.size === 0) return;

    let matched = 0;
    files.forEach(f => {
      const base = f.name.replace(/\.[^.]+$/, '');
      for (const [id, info] of map) {
        if (base.includes(id) || base.includes(info.name)) {
          setStudentInfo(f.id, info.id, info.name);
          matched++;
          break;
        }
      }
    });
    setParseMsg(`已为 ${matched} 份作业匹配学号姓名`);
  };

  const getIcon = (type: string, name: string) => {
    const ext = name.split('.').pop()?.toLowerCase();
    if (type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp'].includes(ext ?? '')) {
      return <ImageIcon size={18} className="text-blue-500" />;
    }
    return <FileText size={18} className="text-red-500" />;
  };

  return (
    <div className="p-8 max-w-5xl mx-auto space-y-6 animate-fade-in">
      <div>
        <h2 className="text-2xl font-bold text-fluent-text">导入作业</h2>
        <p className="text-sm text-gray-500 mt-1">
          支持批量上传。图片作业需要选择支持视觉的模型（如 Qwen3-VL、GLM-4.6V-Flash、DeepSeek-Flash）。
        </p>
      </div>

      {/* 批次名称 */}
      <div className="bg-white rounded-xl border border-fluent-border p-5">
        <label className="block text-sm font-semibold text-gray-700 mb-2">
          批改批次名称
          <span className="text-xs font-normal text-gray-400 ml-2">（选填，便于日后按批次查找记录）</span>
        </label>
        <div className="flex gap-3 flex-wrap items-center">
          <input
            type="text"
            value={currentBatchName}
            onChange={e => setCurrentBatchName(e.target.value)}
            placeholder={`例如：高一(3)班 期中数学 ｜ 留空则自动命名为「批改 ${new Date().toLocaleDateString('zh-CN')}」`}
            className="flex-1 min-w-[280px] px-3 py-2 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary focus:ring-2 focus:ring-fluent-primary/20 text-sm"
          />
        </div>
        <p className="text-xs text-gray-500 mt-2">
          同一次导入的作业会自动归入这一批次。之后可以在「批改记录」页按批次筛选、重命名或删除。
        </p>
      </div>

      {/* 学号姓名对照 */}
      <div className="bg-white rounded-xl border border-fluent-border p-5">
        <label className="block text-sm font-semibold text-gray-700 mb-2">
          学号姓名对照表
          <span className="text-xs font-normal text-gray-400 ml-2">（选填，用于成绩单的学号、姓名列）</span>
        </label>
        <p className="text-sm text-gray-500 mb-3">
          每行一条，用空格或制表符分隔学号和姓名，例如 <code className="bg-gray-100 px-1 rounded">20240101 张三</code>。
          若不填写，系统会尝试从作业文件名自动解析（如 <code className="bg-gray-100 px-1 rounded">20240101_张三_数学.docx</code>）。
        </p>
        <textarea
          value={studentSheet}
          onChange={e => { setStudentSheet(e.target.value); setParseMsg(''); }}
          placeholder={'20240101 张三\n20240102 李四'}
          className="w-full h-28 p-3 border border-gray-300 rounded-lg font-mono text-sm outline-none focus:border-fluent-primary resize-y"
        />
        <div className="flex items-center gap-3 mt-3 flex-wrap">
          <button
            onClick={applyStudentSheet}
            disabled={!studentSheet.trim() || files.length === 0}
            className="px-4 py-2 bg-fluent-primary text-white rounded-lg hover:bg-fluent-primaryHover transition-colors text-sm font-medium disabled:opacity-40"
          >
            匹配到已导入作业
          </button>
          {parseMsg && <span className="text-sm text-gray-600">{parseMsg}</span>}
        </div>
      </div>

      {/* 上传区 */}
      <div
        onDragOver={e => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
          dragging ? 'border-fluent-primary bg-fluent-primary/5' : 'border-gray-300 bg-white hover:border-fluent-primary/50'
        }`}
      >
        <UploadCloud size={40} className="mx-auto text-fluent-primary mb-3" />
        <p className="text-gray-700 font-medium mb-1">拖拽作业文件到此处</p>
        <p className="text-sm text-gray-400 mb-5">支持 .docx / .pdf / .png / .jpg / .txt</p>
        <div className="flex gap-3 justify-center">
          <button
            onClick={() => inputRef.current?.click()}
            className="bg-fluent-primary text-white px-5 py-2.5 rounded-md font-medium hover:bg-fluent-primaryHover transition-colors flex items-center gap-2"
          >
            <FileText size={16} /> 选择文件
          </button>
          <button
            onClick={() => folderInputRef.current?.click()}
            className="bg-white border border-gray-300 text-gray-700 px-5 py-2.5 rounded-md font-medium hover:bg-gray-50 transition-colors flex items-center gap-2"
          >
            <FolderOpen size={16} /> 导入文件夹
          </button>
        </div>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPTED}
          className="hidden"
          onChange={e => { handleFiles(e.target.files); e.target.value = ''; }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          // @ts-ignore 非标准属性，用于递归读取文件夹
          webkitdirectory=""
          directory=""
          className="hidden"
          onChange={e => { handleFiles(e.target.files); e.target.value = ''; }}
        />
      </div>

      {error && (
        <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 文件列表 */}
      {files.length > 0 && (
        <div className="bg-white rounded-xl border border-fluent-border overflow-hidden">
          <div className="px-5 py-3 border-b border-fluent-border flex items-center justify-between">
            <span className="font-semibold text-gray-700 text-sm">已上传 {files.length} 个文件</span>
            <span className="text-xs text-gray-400">共 {formatSize(files.reduce((s, f) => s + f.size, 0))}</span>
          </div>
          <ul className="divide-y divide-gray-100">
            {files.map(file => (
              <li key={file.id} className="px-5 py-3 flex items-center gap-3 hover:bg-gray-50 transition-colors">
                {getIcon(file.type, file.name)}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">{file.name}</p>
                  <p className="text-xs text-gray-400">
                    {formatSize(file.size)}
                    {file.textContent ? ` · 已提取 ${file.textContent.length} 字` : ''}
                    {file.type.startsWith('image/') ? ' · 图片（需视觉模型）' : ''}
                  </p>
                  {file.batchName && (
                    <p className="text-[11px] text-fluent-primary mt-0.5">
                      {file.batchName}
                      {file.gradedAt && ` · 已批改 ${new Date(file.gradedAt).toLocaleString('zh-CN')}`}
                    </p>
                  )}
                  {(file.studentId || file.studentName) && (
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      {file.studentId && <span className="mr-2">学号 {file.studentId}</span>}
                      {file.studentName && <span>姓名 {file.studentName}</span>}
                    </p>
                  )}
                </div>
                <span className={`text-xs px-2 py-1 rounded-full shrink-0 ${
                  file.status === FileStatus.COMPLETED ? 'bg-green-50 text-green-600' :
                  file.status === FileStatus.ERROR ? 'bg-red-50 text-red-600' :
                  file.status === FileStatus.PROCESSING ? 'bg-blue-50 text-blue-600' :
                  'bg-gray-100 text-gray-500'
                }`}>
                  {file.status === FileStatus.COMPLETED ? '已批改' :
                   file.status === FileStatus.ERROR ? '失败' :
                   file.status === FileStatus.PROCESSING ? '批改中' : '待处理'}
                </span>
                <button
                  onClick={() => removeFile(file.id)}
                  title="移除"
                  className="text-gray-400 hover:text-red-500 p-1.5 rounded transition-colors"
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default FileUpload;
