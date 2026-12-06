import type { HomeworkFile } from '../types';
import {
  getFinalScore, getFinalMaxScore, getFinalVerdict,
  getFinalSuggestions, getFinalDimensions, getStudentInfo, formatNumber, isGraded,
} from './gradingUtils';

/**
 * 导出成绩单为 Excel（.xlsx）
 *
 * 使用 exceljs 而不是 CSV / SheetJS 的原因：
 * - CSV 不支持列宽与自动换行
 * - SheetJS 社区版不写入单元格样式（wrapText 会被丢弃）
 * - exceljs 原生支持列宽、自动换行、冻结表头、加粗、边框
 *
 * 列结构（按教师要求精简）：
 * 学号 | 姓名 | 各项评分 | 总分 | 总体评价 | 完善建议
 */

/** 中文按 2 个字符宽度计算 */
function displayWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    w += /[\u4e00-\u9fa5\uff00-\uffef]/.test(ch) ? 2 : 1;
  }
  return w;
}

/** 根据内容计算列宽（考虑换行后每段的最长长度） */
function calcColumnWidth(values: string[], header: string, min: number, max: number): number {
  let width = displayWidth(header);
  for (const v of values) {
    if (!v) continue;
    for (const line of v.split('\n')) {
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

/**
 * 生成 Excel 工作簿并触发下载。
 */
export async function exportToExcel(files: HomeworkFile[], options: ExportOptions = {}): Promise<void> {
  // exceljs 体积较大（约 1MB），按需动态加载，不影响首屏
  const ExcelJS = (await import('exceljs')).default;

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

  // ---------- 组装数据 ----------
  const headerRow: string[] = ['学号', '姓名', ...dimensionNames, '总分', '总体评价', '完善建议'];
  const dataRows: string[][] = [];

  graded.forEach(f => {
    const r = f.result!;
    const { studentId, studentName } = getStudentInfo(f);
    const dims = getFinalDimensions(r);

    const row: string[] = [studentId, studentName];

    // 各项评分：显示「得分/满分」
    dimensionNames.forEach(name => {
      const d = dims.find(x => x.name === name);
      if (!d) {
        row.push('');
        return;
      }
      let cell = d.score ?? '';
      if (d.maxScore) cell = `${cell}/${d.maxScore}`;
      row.push(cell);
    });

    // 总分：以教师修正为准，未修正则用模型复核后的最终分
    const score = getFinalScore(r);
    const max = getFinalMaxScore(r);
    row.push(score !== undefined ? `${formatNumber(score)}${max ? `/${formatNumber(max)}` : ''}` : (r.score ?? ''));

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
        horizontal: colNumber <= 2 || colNumber === headerRow.length - 3 ? 'center' : 'left',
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
  headerRow.forEach((h, i) => {
    const colValues = dataRows.map(r => r[i] ?? '');
    let min: number;
    let max: number;
    if (i === 0) { min = 10; max = 18; }              // 学号
    else if (i === 1) { min = 9; max = 14; }          // 姓名
    else if (i < 2 + dimensionNames.length) { min = 12; max = 24; } // 各项评分
    else if (i === 2 + dimensionNames.length) { min = 12; max = 16; } // 总分
    else { min = 32; max = 60; }                      // 总体评价 / 完善建议
    // exceljs 会把相邻且宽度相同的列合并成一个 <col> 定义，
    // 读回来就看不出各列独立的宽度。这里给每列加一个极小的唯一偏移，
    // 既保证列宽按内容计算，又不会被合并。
    const base = calcColumnWidth(colValues, h, min, max);
    ws.getColumn(i + 1).width = Math.round((base + i * 0.05) * 100) / 100;
  });

  // ---------- 行高：按内容行数估算，保证换行后不被裁切 ----------
  dataRows.forEach((rowData, idx) => {
    let maxLines = 1;
    rowData.forEach((v) => {
      if (!v) return;
      const lines = v.split('\n').length;
      if (lines > maxLines) maxLines = lines;
    });
    // 每一行约 15 磅，按行数给高度（设上限避免过高）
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

  const esc = (v: unknown): string => {
    const s = v === undefined || v === null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const headers = ['学号', '姓名', ...dimensionNames, '总分', '总体评价', '完善建议'];
  const rows = graded.map(f => {
    const r = f.result!;
    const { studentId, studentName } = getStudentInfo(f);
    const dims = getFinalDimensions(r);
    const row: string[] = [studentId, studentName];
    dimensionNames.forEach(name => {
      const d = dims.find(x => x.name === name);
      row.push(d ? `${d.score ?? ''}${d.maxScore ? `/${d.maxScore}` : ''}` : '');
    });
    const score = getFinalScore(r);
    const max = getFinalMaxScore(r);
    row.push(score !== undefined ? `${formatNumber(score)}${max ? `/${formatNumber(max)}` : ''}` : '');
    row.push(getFinalVerdict(r));
    row.push(getFinalSuggestions(r));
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
