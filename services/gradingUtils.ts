import { GradingResult, GradingDetailItem, HomeworkFile } from '../types';

/**
 * 计算「最终有效评分」。
 *
 * 规则（全局唯一实现，导出 / 统计 / 界面展示都必须走这里，避免口径不一致）：
 * - 教师修正过的值优先；
 * - 教师未修改时，回落到模型复核后的最终结果；
 * - 模型也未给分时留空，而不是填 0，避免误导。
 */

/** 取最终总分（数值） */
export function getFinalScore(result?: GradingResult): number | undefined {
  if (!result) return undefined;
  if (typeof result.teacherScore === 'number') return result.teacherScore;
  if (typeof result.numericScore === 'number') return result.numericScore;
  return undefined;
}

/** 取最终满分（数值） */
export function getFinalMaxScore(result?: GradingResult): number | undefined {
  if (!result) return undefined;
  if (typeof result.teacherMaxScore === 'number') return result.teacherMaxScore;
  // 从模型的总分展示串里解析，如 "85/100"
  if (result.maxScore) {
    const m = result.maxScore.match(/(\d+(?:\.\d+)?)/);
    if (m) return parseFloat(m[1]);
  }
  return 100;
}

/** 取最终展示的总分字符串 */
export function getFinalScoreText(result?: GradingResult): string {
  if (!result) return '';
  if (typeof result.teacherScore === 'number') {
    const max = getFinalMaxScore(result) ?? 100;
    return `${formatNumber(result.teacherScore)}/${formatNumber(max)}`;
  }
  return result.score ?? '';
}

/** 数字格式化：整数不带小数，小数保留一位 */
export function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** 取最终总体评价 */
export function getFinalVerdict(result?: GradingResult): string {
  if (!result) return '';
  const t = result.teacherVerdict?.trim();
  if (t) return t;
  const v = result.verdict?.trim();
  if (v) return v;
  return result.summary ?? '';
}

/** 取最终完善建议 */
export function getFinalSuggestions(result?: GradingResult): string {
  if (!result) return '';
  const t = result.teacherSuggestions?.trim();
  if (t) return t;
  return result.suggestions ?? '';
}

/**
 * 取最终各维度评分。
 * 返回的每一项都带上 score（最终分）、feedback（最终评语）、
 * 以及原始模型分，便于界面显示「模型给了 X，教师改为 Y」。
 */
export function getFinalDimensions(result?: GradingResult): GradingDetailItem[] {
  if (!result?.details?.length) return [];

  return result.details.map(d => {
    const teacherScore = result.teacherDimensionScores?.[d.name];
    const teacherFeedback = result.teacherDimensionFeedback?.[d.name]?.trim();

    return {
      name: d.name,
      score:
        typeof teacherScore === 'number'
          ? formatNumber(teacherScore)
          : d.score ?? '',
      maxScore: d.maxScore,
      weight: d.weight,
      feedback: teacherFeedback || d.feedback || '',
      // 保留原始值，供界面做「原分 / 改后」对照
      deductionReason: d.deductionReason,
      evidence: d.evidence,
    };
  });
}

/** 某个维度是否被教师修改过 */
export function isDimensionModified(result: GradingResult | undefined, name: string): boolean {
  if (!result) return false;
  const teacherScore = result.teacherDimensionScores?.[name];
  if (typeof teacherScore !== 'number') return false;
  const orig = result.details?.find(d => d.name === name);
  if (!orig) return true;
  const origNum = parseFloat(String(orig.score ?? '').match(/(\d+(\.\d+)?)/)?.[1] ?? '');
  return !Number.isFinite(origNum) || origNum !== teacherScore;
}

/** 整体是否被教师修改过 */
export function hasTeacherRevision(result?: GradingResult): boolean {
  if (!result) return false;
  if (typeof result.teacherScore === 'number') return true;
  if (result.teacherVerdict?.trim() || result.teacherSuggestions?.trim()) return true;
  if (result.teacherDimensionScores && Object.keys(result.teacherDimensionScores).length > 0) return true;
  return false;
}

/**
 * 学生信息：学号与姓名。
 *
 * 来源优先级：
 * 1. 教师手动填写的（studentId / studentName）
 * 2. 从文件名解析（常见格式：学号_姓名_xxx.pdf 或 姓名-学号.docx）
 */
export function getStudentInfo(file: HomeworkFile): { studentId: string; studentName: string } {
  const manualId = file.studentId?.trim();
  const manualName = file.studentName?.trim();
  if (manualId || manualName) {
    return { studentId: manualId || '', studentName: manualName || '' };
  }

  // 从文件名解析（去掉扩展名）
  const base = file.name.replace(/\.[^.]+$/, '');
  const parts = base.split(/[_\-—－\s]+/).filter(Boolean);

  let studentId = '';
  let studentName = '';

  for (const part of parts) {
    if (!studentId && /^\d{4,}$/.test(part)) {
      studentId = part;
      continue;
    }
    if (!studentName && /^[\u4e00-\u9fa5]{2,4}$/.test(part)) {
      studentName = part;
    }
  }

  // 整个文件名就是姓名的情况
  if (!studentId && !studentName && /^[\u4e00-\u9fa5]{2,4}$/.test(base)) {
    studentName = base;
  }

  return { studentId, studentName };
}

/** 判断该文件是否为已批改完成 */
export function isGraded(file: HomeworkFile): boolean {
  return file.status === 'Graded' && !!file.result;
}
