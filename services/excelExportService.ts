import ExcelJSLib from 'exceljs';
import { FileStatus, GradingResult, HomeworkFile } from '../types';
import {
  getFinalScore, getFinalMaxScore, getFinalVerdict,
  getFinalSuggestions, getFinalDimensions, getStudentInfo, isGraded,
} from './gradingUtils';

/**
 * 导出成绩单为 Excel（.xlsx）
 *
 * exceljs 是 CommonJS 包且体积较大（约 1MB）：
 * - 这里用「顶层静态导入」，由 Vite 正确转换依赖路径；
 * - 在 vite.config.ts 的 manualChunks 中单独分包，避免拖慢首屏。
 *
 * 注意：不能用运行时的 import('exceljs')，浏览器里会报
 * "Failed to resolve module specifier"。
 */

/** 从可能带「得分/满分」格式的字符串中提取数值。例：'35/40' -> 35 */
function parseNumeric(raw: string | number | undefined): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
  const m = String(raw).match(/-?\d+(?:\.\d+)?/);
  if (!m) return undefined;
  const n = parseFloat(m[0]);
  return Number.isFinite(n) ? n : undefined;
}

/** 中文按 2 个字符宽度计算 */
function displayWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    w += /[\u4e00-\u9fa5\uff00-\uffef]/.test(ch) ? 2 : 1;
  }
  return w;
}

/** 根据内容计算列宽（考虑换行后每段的最长长度） */
function calcColumnWidth(
  values: (string | number | undefined)[],
  header: string,
  min: number,
  max: number,
): number {
  let width = displayWidth(header);
  for (const v of values) {
    if (v === undefined || v === null || v === '') continue;
    const text = String(v);
    for (const line of text.split('\n')) {
      const w = displayWidth(line);
      if (w > width) width = w;
    }
  }
  return Math.min(max, Math.max(min, width + 2));
}

export interface ExportOptions {
  /** 只导出这些文件；不传则导出全部已批改的 */
  files?: HomeworkFile[];
  /** 文件名（不含扩展名） */
  fileName?: string;
  /** 工作表名 */
  sheetName?: string;
}

/** 取 exceljs 实例（CommonJS 包在不同打包路径下的挂载方式不同） */
function getExcelJS(): any {
  const lib: any = (ExcelJSLib as any)?.Workbook ? ExcelJSLib : (ExcelJSLib as any)?.default;
  if (!lib?.Workbook) {
    throw new Error('Excel 导出组件加载失败，请刷新页面后重试。');
  }
  return lib;
}

/**
 * 生成成绩单并触发下载。
 *
 * 列结构：学号 | 姓名 | 各维度(得分/满分两列) | 总得分 | 满分 | 总体评价 | 完善建议
 * 所有分数均为数字类型，可在 Excel 中直接求和、排序、筛选。
 */
export async function exportToExcel(
  files: HomeworkFile[],
  options: ExportOptions = {},
): Promise<void> {
  const ExcelJS = getExcelJS();

  const source = options.files ?? files;
  const graded = source.filter(isGraded);
  if (graded.length === 0) {
    throw new Error('没有已完成的批改结果可导出。');
  }

  // 收集维度名（按首次出现顺序）
  const dimensionNames: string[] = [];
  graded.forEach(f => {
    getFinalDimensions(f.result).forEach(d => {
      if (!dimensionNames.includes(d.name)) dimensionNames.push(d.name);
    });
  });

  // ---------- 组装表头 ----------
  // 各维度与总分都拆成「得分 + 满分」两列，值为数字，便于直接求和、排序、筛选
  const headerRow: string[] = ['学号', '姓名'];
  dimensionNames.forEach(n => headerRow.push(`${n}-得分`, `${n}-满分`));
  headerRow.push('总得分', '满分', '总体评价', '完善建议');

  // ---------- 组装数据 ----------
  const dataRows: (string | number | undefined)[][] = [];

  graded.forEach(f => {
    const r = f.result!;
    const { studentId, studentName } = getStudentInfo(f);
    const dims = getFinalDimensions(r);

    const row: (string | number | undefined)[] = [studentId, studentName];

    // 各项评分：拆成「得分」「满分」两列，均为数字
    dimensionNames.forEach(name => {
      const d = dims.find(x => x.name === name);
      if (!d) {
        row.push(undefined, undefined);
        return;
      }
      row.push(parseNumeric(d.score), parseNumeric(d.maxScore));
    });

    // 总分：拆成「总得分」「满分」两列，均为数字
    // 以教师修正为准，未修正则用模型复核后的最终分
    row.push(getFinalScore(r), getFinalMaxScore(r));

    row.push(getFinalVerdict(r));
    row.push(getFinalSuggestions(r));

    dataRows.push(row);
  });

  // ---------- 创建工作簿 ----------
  const wb = new ExcelJS.Workbook();
  wb.creator = 'AutoGrade Pro';
  const ws = wb.addWorksheet(options.sheetName ?? '成绩单', {
    views: [{ state: 'frozen', ySplit: 1 }], // 冻结首行
  });

  // 表头
  const header = ws.addRow(headerRow);
  header.height = 26;
  header.eachCell((cell) => {
    cell.font = { bold: true, size: 11 };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE8F1FB' },
    };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFB0BEC9' } },
      left: { style: 'thin', color: { argb: 'FFB0BEC9' } },
      bottom: { style: 'thin', color: { argb: 'FFB0BEC9' } },
      right: { style: 'thin', color: { argb: 'FFB0BEC9' } },
    };
  });

  // 数据行
  dataRows.forEach((rowData) => {
    const row = ws.addRow(rowData);
    row.eachCell((cell, colNumber) => {
      cell.alignment = {
        vertical: 'top',
        horizontal: colNumber <= 2 ? 'center' : 'left',
        wrapText: true, // 自动换行
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFDDE3EA' } },
        left: { style: 'thin', color: { argb: 'FFDDE3EA' } },
        bottom: { style: 'thin', color: { argb: 'FFDDE3EA' } },
        right: { style: 'thin', color: { argb: 'FFDDE3EA' } },
      };
    });
  });

  // ---------- 列宽 ----------
  // 索引：0 学号 | 1 姓名 | 之后每维度两列 | 末两列为总得分/满分 | 最后两列为评价文字
  const dimColEnd = 2 + dimensionNames.length * 2;
  const scoreCol = dimColEnd;      // 总得分
  const maxCol = dimColEnd + 1;    // 满分

  headerRow.forEach((h, i) => {
    const colValues = dataRows.map(r => r[i] ?? '');
    let min: number;
    let max: number;
    if (i === 0) { min = 10; max = 18; }                    // 学号
    else if (i === 1) { min = 9; max = 14; }                 // 姓名
    else if (i <= maxCol) { min = 9; max = 16; }             // 各维度得分/满分、总得分、满分
    else { min = 32; max = 60; }                             // 总体评价 / 完善建议
    // exceljs 会把相邻且宽度相同的列合并成一个 <col> 定义，
    // 读回来就看不出各列独立的宽度。这里给每列加一个极小的唯一偏移。
    const base = calcColumnWidth(colValues, h, min, max);
    ws.getColumn(i + 1).width = Math.round((base + i * 0.05) * 100) / 100;
  });

  // ---------- 行高：按内容行数估算，保证换行后不被裁切 ----------
  dataRows.forEach((rowData, idx) => {
    let maxLines = 1;
    rowData.forEach((v) => {
      if (v === undefined || v === null || v === '') return;
      const lines = String(v).split('\n').length;
      if (lines > maxLines) maxLines = lines;
    });
    ws.getRow(idx + 2).height = Math.min(160, Math.max(20, maxLines * 15));
  });

  // ---------- 生成文件 ----------
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = options.fileName ?? `批改成绩单_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * 兼容接口：导出 CSV（供外部脚本使用）。
 * 注意：CSV 不支持列宽与换行，仅作备用。
 */
export function exportToCSV(files: HomeworkFile[]): void {
  const graded = files.filter(isGraded);
  if (graded.length === 0) {
    throw new Error('没有已完成的批改结果可导出。');
  }

  const dimensionNames: string[] = [];
  graded.forEach(f => {
    getFinalDimensions(f.result).forEach(d => {
      if (!dimensionNames.includes(d.name)) dimensionNames.push(d.name);
    });
  });

  // 与 Excel 导出一致：各维度与总分都拆成「得分 + 满分」两列
  const headers: string[] = ['学号', '姓名'];
  dimensionNames.forEach(n => headers.push(`${n}-得分`, `${n}-满分`));
  headers.push('总得分', '满分', '总体评价', '完善建议');

  const esc = (v: unknown): string => {
    if (v === undefined || v === null) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const rows = graded.map(f => {
    const r = f.result!;
    const { studentId, studentName } = getStudentInfo(f);
    const dims = getFinalDimensions(r);
    const row: (string | number | undefined)[] = [studentId, studentName];
    dimensionNames.forEach(name => {
      const d = dims.find(x => x.name === name);
      row.push(d ? parseNumeric(d.score) : undefined, d ? parseNumeric(d.maxScore) : undefined);
    });
    row.push(getFinalScore(r), getFinalMaxScore(r));
    row.push(getFinalVerdict(r), getFinalSuggestions(r));
    return row;
  });

  const csv = [headers, ...rows].map(line => line.map(esc).join(',')).join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `批改成绩单_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
