import { HomeworkFile, GradingResult } from '../types';

/** 文件读取结果 */
export interface ParsedFile {
  base64Data?: string;
  textContent?: string;
}

/**
 * 读取文件为 base64（不含 data: 前缀）。
 */
export async function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('文件读取失败。'));
        return;
      }
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error('文件读取出错，请重试或更换文件。'));
    reader.readAsDataURL(file);
  });
}

/** 动态加载 mammoth（浏览器版），避免打包体积与构建问题 */
let mammothPromise: Promise<any> | null = null;
function loadMammoth(): Promise<any> {
  if (!mammothPromise) {
    mammothPromise = (async () => {
      const mod: any = await import('mammoth/mammoth.browser.js');
      return mod.default ?? mod;
    })();
  }
  return mammothPromise;
}

/** 动态加载 pdf.js 并配置 worker */
let pdfjsPromise: Promise<any> | null = null;
function loadPdfJs(): Promise<any> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pdfjsLib: any = await import('pdfjs-dist');
      const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
      return pdfjsLib;
    })();
  }
  return pdfjsPromise;
}

/**
 * 从文件中提取纯文本。
 * - 图片：不提取文本（交由视觉模型处理）
 * - .docx：使用 mammoth 提取段落与表格
 * - .pdf：使用 pdf.js 逐页提取文本
 */
export async function extractTextFromFile(file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

  if (file.type.startsWith('image/')) {
    return '';
  }

  if (ext === 'docx') {
    try {
      const mammoth = await loadMammoth();
      const arrayBuffer = await file.arrayBuffer();
      const result = await mammoth.extractRawText({ arrayBuffer });
      const text = (result?.value ?? '').trim();
      return text.length > 0 ? text : '（文档内容为空，或仅包含图片）';
    } catch (err) {
      throw new Error(`Word 文档解析失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (ext === 'pdf') {
    try {
      const pdfjsLib = await loadPdfJs();
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const pages: string[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const line = content.items
          .map((item: any) => (typeof item.str === 'string' ? item.str : ''))
          .join(' ')
          .trim();
        if (line) pages.push(line);
      }
      const text = pages.join('\n\n').trim();
      return text.length > 0 ? text : '（该 PDF 未包含可提取的文字，可能是扫描件；建议改为上传图片并使用视觉模型）';
    } catch (err) {
      throw new Error(`PDF 解析失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (ext === 'doc') {
    throw new Error('暂不支持旧版 .doc 格式，请在 Word 中「另存为」.docx 后再上传。');
  }

  if (ext === 'txt' || ext === 'md') {
    return (await file.text()).trim();
  }

  // 未知类型：尝试按纯文本读取
  try {
    return (await file.text()).trim();
  } catch {
    return '';
  }
}

/**
 * 批量读取文件（base64 + 文本）。
 */
export async function parseHomeworkFile(file: File): Promise<ParsedFile> {
  const base64Data = await readFileAsBase64(file);
  const textContent = await extractTextFromFile(file);
  return { base64Data, textContent };
}

/** CSV 单元格转义 */
function escapeCsv(value: unknown): string {
  const s = value === undefined || value === null ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** 清洗分数：把 "85/100" 变成 "85"，便于 Excel 计算 */
export function cleanScore(score?: string): string {
  if (!score) return '';
  const match = String(score).match(/(\d+(?:\.\d+)?)/);
  return match ? match[1] : String(score);
}

/**
 * 导出为 CSV（Excel 可直接打开，含 BOM）。
 * 列包含：文件名、总分、等级、结论、各维度得分与评语、失分明细、知识点掌握度、建议、置信度等。
 */
export function exportToCSV(files: HomeworkFile[]): void {
  const graded = files.filter(f => f.status === 'Graded' && f.result);
  if (graded.length === 0) {
    throw new Error('没有已完成的批改结果可导出。');
  }

  // 收集所有维度名，保持列顺序稳定
  const dimensionNames: string[] = [];
  graded.forEach(f => {
    f.result?.details?.forEach(d => {
      if (!dimensionNames.includes(d.name)) dimensionNames.push(d.name);
    });
  });

  // 收集所有知识点
  const knowledgeNames: string[] = [];
  graded.forEach(f => {
    f.result?.knowledgePoints?.forEach(k => {
      if (!knowledgeNames.includes(k.name)) knowledgeNames.push(k.name);
    });
  });

  const headers: string[] = [
    '文件名',
    '总分',
    '满分',
    '百分制',
    '等级',
    '评价结论',
    '综合评语',
    ...dimensionNames.flatMap(name => [`${name}-得分`, `${name}-满分`, `${name}-权重%`, `${name}-评价`]),
    '失分点',
    '优点',
    '不足',
    '改进建议',
    ...knowledgeNames.map(name => `${name}-掌握度`),
    '置信度',
    '是否已复核',
    '教师已确认',
    '教师批注',
    '使用模型',
  ];

  const rows: string[][] = graded.map(f => {
    const r: GradingResult = f.result!;
    const row: string[] = [
      f.name,
      cleanScore(r.score),
      cleanScore(r.maxScore),
      r.numericScore !== undefined ? String(r.numericScore) : '',
      r.gradeLevel ?? '',
      r.verdict ?? '',
      r.summary ?? '',
    ];

    dimensionNames.forEach(name => {
      const d = r.details?.find(x => x.name === name);
      row.push(cleanScore(d?.score), cleanScore(d?.maxScore), d?.weight !== undefined ? String(d.weight) : '', d?.feedback ?? '');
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

  const csv = [headers, ...rows]
    .map(line => line.map(escapeCsv).join(','))
    .join('\r\n');

  // 加 BOM，保证 Excel 正确识别 UTF-8
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  link.href = url;
  link.download = `批改结果_${stamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

