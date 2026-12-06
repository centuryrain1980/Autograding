import { AppSettings, GradingResult, RubricDimension, HomeworkFile, BatchConfig } from '../types';
import { callModelWithRetry, extractJson, ChatMessage, ModelCallError } from './modelService';
import { modelSupportsVision } from '../constants';

/** 批改所需的输入 */
export interface GradingInput {
  file: HomeworkFile;
  rubric: string;
  dimensions: RubricDimension[];
  referenceAnswer: string;
  settings: AppSettings;
  batchConfig: BatchConfig;
}

/** 判断该文件是否为图片（需要视觉模型） */
function isImageFile(file: HomeworkFile): boolean {
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name);
}

/** 判断文件是否有可提取的文本 */
function hasText(file: HomeworkFile): boolean {
  return !!file.textContent && file.textContent.trim().length > 0;
}

/** 构造作业内容描述块 */
function buildWorkDescription(file: HomeworkFile): string {
  const parts: string[] = [];
  if (hasText(file)) {
    parts.push(`【学生作答原文】\n${file.textContent!.trim()}`);
  }
  if (file.base64Data && isImageFile(file)) {
    parts.push('【学生作答图片】\n（已随本消息附上图片，请直接观察图片内容）');
  }
  return parts.join('\n\n') || '（未提取到任何可识别内容）';
}

/** 评分维度说明文本 */
function buildDimensionSpec(dimensions: RubricDimension[]): string {
  if (!dimensions.length) return '（未配置结构化评分维度，请依据下方文字评分标准自由评分）';
  const total = dimensions.reduce((s, d) => s + (Number(d.weight) || 0), 0);
  const header = total === 100
    ? '各维度权重合计为 100%。'
    : `注意：各维度权重合计为 ${total}%，请按比例换算后再给出总分。`;
  const lines = dimensions.map((d, i) => {
    const c = `   · 评判要点：${d.criteria?.trim() || '按常规标准判断'}`;
    return `${i + 1}. ${d.name}（权重 ${d.weight}%，满分 ${d.maxScore} 分）\n${c}`;
  });
  return `${header}\n${lines.join('\n')}`;
}

/**
 * 主评分提示词。
 * 重点强化三点：
 * 1) 逐维度打分并给出依据，避免"拍脑袋"总分；
 * 2) 输出结论等级与可执行的改进建议；
 * 3) 对不确定的内容主动标注，降低幻觉。
 */
function buildGradingMessages(input: GradingInput): ChatMessage[] {
  const { file, rubric, dimensions, referenceAnswer, settings } = input;

  const systemPrompt = `你是一位严谨、有经验的中学教师，正在为学生批改作业。你的评判必须：
1. 客观对照学生的实际作答内容打分，不得凭想象补充学生没有写的内容；
2. 每个得分或扣分都必须给出学生作答中的具体依据（引用原话片段）；
3. 严格按给定的评分维度与权重打分，总分由各维度分数推导，不要凭空给分；
4. 对看不清、无法判断的作答，明确说明"无法辨认"并降低置信度，而不是猜测；
5. 评语要具体、可执行，像老师当面给学生提意见，避免"再接再厉"这类空话。

只输出 JSON，不要输出任何解释性文字或 markdown 代码块标记。`;

  const dimensionSpec = buildDimensionSpec(dimensions);

  const userPrompt = `以下是本次批改所需的全部信息。

【作业文件】${file.name}

【题目与作答要求】
${rubric.trim() || '（未提供题目要求，请根据作答内容推断）'}

【评分维度与权重】
${dimensionSpec}

${referenceAnswer.trim() ? `【参考答案 / 评分细则补充】（这是教师提供的正确答案或要点，请据此判断学生作答的对错，这是评判对错的主要依据）\n${referenceAnswer.trim()}\n\n` : ''}【学生作答内容】
${buildWorkDescription(file)}

请按以下 JSON 结构输出（字段名必须完全一致，不要增删顶层字段）：

{
  "details": [
    {
      "name": "评分维度名称（与上面列出的维度名保持一致）",
      "score": 8,
      "maxScore": 10,
      "weight": 40,
      "feedback": "该维度的具体评价，指出做对什么、错在哪里",
      "deductionReason": "若未得满分，写明具体扣分点；若满分则留空字符串",
      "evidence": "学生作答中支持该判断的原话片段（尽量原文引用）"
    }
  ],
  "numericScore": 85,
  "score": "85/100",
  "maxScore": "100",
  "gradeLevel": "良好",
  "verdict": "一两句话的评价结论：整体表现如何、主要差距在哪、当前处于什么水平",
  "summary": "综合评语，面向学生，3-5句，既要肯定优点也要点明问题",
  "strengths": ["具体优点1", "具体优点2"],
  "weaknesses": ["具体不足1", "具体不足2"],
  "suggestions": "改进建议，分条列出（每条以换行分隔，可用 1. 2. 3. 编号），要具体到可执行的动作，例如'重做第3题第2问并写出中间步骤'",
  "deductions": [
    {
      "name": "失分点名称（题号或知识点）",
      "score": "0/5",
      "feedback": "该失分点错在哪里、正确思路是什么",
      "evidence": "学生作答中的错误原话"
    }
  ],
  "knowledgePoints": [
    {
      "name": "知识点名称",
      "mastery": 85,
      "isWeak": false,
      "comment": "该知识点的掌握情况说明"
    }
  ],
  "confidence": 90
}

说明：
- details 必须覆盖上面列出的每一个评分维度，顺序保持一致。
- numericScore 为百分制总分（0-100），score/maxScore 为展示用字符串。
- gradeLevel 从"优秀"(90以上)、"良好"(80-89)、"中等"(70-79)、"及格"(60-69)、"不及格"(60以下)中选择。
- confidence 为本次评分的确信程度（0-100），若作答模糊或信息不足请调低。
- knowledgePoints 列出 3-6 个本次作业涉及的核心知识点及其掌握度。
- deductions 列出具体失分点，若无失分点则给空数组。`;

  const content: ChatMessage['content'] = buildWorkDescription(file) && file.base64Data && isImageFile(file)
    ? [
        { type: 'text', text: userPrompt },
        { type: 'image', base64: file.base64Data, mimeType: file.type || 'image/png' },
      ]
    : userPrompt;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content },
  ];
}

/**
 * 复核阶段的提示词。
 * 让模型以"严格的复核者"身份回头检查上一轮打分是否准确，修正漏判与误判。
 */
function buildReviewMessages(input: GradingInput, firstResult: GradingResult): ChatMessage[] {
  const { file, rubric, dimensions, referenceAnswer } = input;

  const systemPrompt = `你是一位极其严谨的复核教师。你的职责是检查另一位教师给出的批改结果，找出其中的错误并给出更准确的结果。

复核时重点关注：
1. 漏判：学生明显做错、但原批改没有扣分的地方；
2. 误判：学生实际做对、但原批改却扣了分的地方；
3. 依据不足：评分理由与学生作答对不上，或存在凭空猜测；
4. 权重错误：总分与各维度分数、权重不匹配；
5. 评价失当：评语空泛、笼统，或与实际作答情况不符。

要求：
- 先逐条说明你发现的问题，再给出修正后的完整结果；
- 若原批改没有问题，直接说明"原批改准确，无需修改"，并原样返回其结果；
- 修正后的分数必须与各维度分数、权重相互自洽；
- 评语要具体到能让学生知道下一步做什么。

只输出 JSON，不要输出 markdown 代码块标记。`;

  const userPrompt = `请复核下面这份批改结果。

【作业文件】${file.name}

【题目与作答要求】
${rubric.trim() || '（未提供）'}

【评分维度与权重】
${buildDimensionSpec(dimensions)}

${referenceAnswer.trim() ? `【参考答案 / 评分细则补充】\n${referenceAnswer.trim()}\n\n` : ''}【学生作答内容】
${buildWorkDescription(file)}

【待复核的批改结果】
${JSON.stringify(firstResult, null, 2)}

请按以下 JSON 结构输出：

{
  "hasIssue": true,
  "issues": [
    {
      "type": "漏判 | 误判 | 依据不足 | 权重错误 | 评价失当",
      "location": "涉及哪个维度或哪道题",
      "problem": "具体问题是什么",
      "correction": "应当如何修正"
    }
  ],
  "correctedDetails": [
    {
      "name": "维度名称",
      "score": 8,
      "maxScore": 10,
      "weight": 40,
      "feedback": "修正后的评价",
      "deductionReason": "扣分点说明",
      "evidence": "学生作答原话依据"
    }
  ],
  "correctedNumericScore": 85,
  "correctedScore": "85/100",
  "correctedMaxScore": "100",
  "correctedGradeLevel": "良好",
  "correctedVerdict": "修正后的评价结论",
  "correctedSummary": "修正后的综合评语",
  "correctedSuggestions": "修正后的改进建议"
}

注意：
- 若原批改无误，hasIssue 填 false，issues 填空数组，各 corrected* 字段原样沿用原结果的值。
- correctedDetails 必须覆盖所有评分维度。`;

  const content: ChatMessage['content'] = file.base64Data && isImageFile(file)
    ? [
        { type: 'text', text: userPrompt },
        { type: 'image', base64: file.base64Data, mimeType: file.type || 'image/png' },
      ]
    : userPrompt;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content },
  ];
}

/** 把任意值安全转为字符串 */
function safeString(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(x => safeString(x)).join('\n');
  return fallback;
}

/** 把任意值安全转为字符串数组 */
function safeStringArray(v: unknown): string[] {
  if (Array.isArray(v)) {
    return v.map(x => safeString(x)).filter(s => s.trim().length > 0);
  }
  if (typeof v === 'string' && v.trim()) {
    return v.split(/\n+/).map(s => s.replace(/^\s*[-*\d.、)]+\s*/, '').trim()).filter(Boolean);
  }
  return [];
}

/** 数值安全转换 */
function safeNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : fallback;
}

/** 解析模型返回的评分结果 */
function parseGradingResult(json: any, modelUsed: string): GradingResult {
  const details = Array.isArray(json?.details)
    ? json.details.map((d: any) => ({
        name: safeString(d?.name, '未命名维度'),
        score: safeString(d?.score, ''),
        maxScore: safeString(d?.maxScore, ''),
        weight: typeof d?.weight === 'number' ? d.weight : undefined,
        feedback: safeString(d?.feedback),
        deductionReason: safeString(d?.deductionReason),
        evidence: safeString(d?.evidence),
      }))
    : [];

  const deductions = Array.isArray(json?.deductions)
    ? json.deductions.map((d: any) => ({
        name: safeString(d?.name, '失分点'),
        score: safeString(d?.score),
        feedback: safeString(d?.feedback),
        evidence: safeString(d?.evidence),
      }))
    : [];

  const knowledgePoints = Array.isArray(json?.knowledgePoints)
    ? json.knowledgePoints.map((k: any) => {
        const mastery = Math.max(0, Math.min(100, safeNumber(k?.mastery, 0)));
        return {
          name: safeString(k?.name, '知识点'),
          mastery,
          isWeak: typeof k?.isWeak === 'boolean' ? k.isWeak : mastery < 60,
          comment: safeString(k?.comment),
        };
      })
    : [];

  const numericScore = Math.max(0, Math.min(100, safeNumber(json?.numericScore, 0)));

  return {
    score: safeString(json?.score, `${numericScore}/100`),
    maxScore: safeString(json?.maxScore, '100'),
    numericScore,
    gradeLevel: safeString(json?.gradeLevel),
    verdict: safeString(json?.verdict),
    summary: safeString(json?.summary),
    strengths: safeStringArray(json?.strengths),
    weaknesses: safeStringArray(json?.weaknesses),
    suggestions: safeString(json?.suggestions),
    details,
    deductions,
    knowledgePoints,
    confidence: Math.max(0, Math.min(100, safeNumber(json?.confidence, 80))),
    reviewComments: [],
    reviewed: false,
    modelUsed,
  };
}

/** 应用复核结果到原始结果上 */
function applyReview(first: GradingResult, reviewJson: any): GradingResult {
  const issues = Array.isArray(reviewJson?.issues)
    ? reviewJson.issues.map((i: any) => {
        const type = safeString(i?.type);
        const location = safeString(i?.location);
        const problem = safeString(i?.problem);
        const correction = safeString(i?.correction);
        return [type, location ? `（${location}）` : '', problem, correction ? `修正：${correction}` : '']
          .filter(Boolean)
          .join(' ');
      })
      .filter(Boolean)
    : [];

  const result: GradingResult = { ...first };

  // 有修正才覆盖
  const hasIssue = reviewJson?.hasIssue === true || issues.length > 0;
  if (hasIssue) {
    if (Array.isArray(reviewJson?.correctedDetails) && reviewJson.correctedDetails.length) {
      result.details = reviewJson.correctedDetails.map((d: any) => ({
        name: safeString(d?.name, '未命名维度'),
        score: safeString(d?.score, ''),
        maxScore: safeString(d?.maxScore, ''),
        weight: typeof d?.weight === 'number' ? d.weight : undefined,
        feedback: safeString(d?.feedback),
        deductionReason: safeString(d?.deductionReason),
        evidence: safeString(d?.evidence),
      }));
    }
    if (reviewJson?.correctedNumericScore !== undefined) {
      result.numericScore = Math.max(0, Math.min(100, safeNumber(reviewJson.correctedNumericScore, result.numericScore ?? 0)));
    }
    if (reviewJson?.correctedScore) result.score = safeString(reviewJson.correctedScore);
    if (reviewJson?.correctedMaxScore) result.maxScore = safeString(reviewJson.correctedMaxScore);
    if (reviewJson?.correctedGradeLevel) result.gradeLevel = safeString(reviewJson.correctedGradeLevel);
    if (reviewJson?.correctedVerdict) result.verdict = safeString(reviewJson.correctedVerdict);
    if (reviewJson?.correctedSummary) result.summary = safeString(reviewJson.correctedSummary);
    if (reviewJson?.correctedSuggestions) result.suggestions = safeString(reviewJson.correctedSuggestions);
  }

  result.reviewComments = issues.length ? issues : ['复核未发现明显问题，原批改结果予以保留。'];
  result.reviewed = true;
  return result;
}

/**
 * 执行一次完整的批改（可选带复核阶段）。
 */
export async function gradeHomework(input: GradingInput): Promise<GradingResult> {
  const { file, settings, batchConfig, dimensions } = input;

  // 视觉能力检查
  // 已知不支持视觉 -> 直接拦截（避免模型返回无意义结果）
  // 未知（用户手填的自定义模型 ID）-> 放行，但事后由用户从结果判断
  const isImage = isImageFile(file);
  const visionSupport = modelSupportsVision(settings.modelProvider, settings.modelName);
  if (isImage && visionSupport === false) {
    throw new ModelCallError(
      `所选模型「${settings.modelName}」不支持图片识别，无法批改图片作业。请在"系统设置"中改选支持视觉的模型（如 Qwen3-VL 系列、GLM-4.6V-Flash、DeepSeek-Flash）。`,
    );
  }
  if (isImage && !file.base64Data) {
    throw new ModelCallError('图片数据读取失败，无法提交给模型。');
  }
  if (!isImage && !hasText(file)) {
    throw new ModelCallError('未能从该文件中提取到任何文本内容，请确认文件格式是否受支持（.docx / .pdf / 图片）。');
  }

  // 第一阶段：评分
  const messages = buildGradingMessages(input);
  const rawFirst = await callModelWithRetry(settings, settings.modelName, messages);
  const firstJson = extractJson(rawFirst);
  let result = parseGradingResult(firstJson, settings.modelName);

  // 用配置的维度补齐缺失项
  // 分数留空而非填 0，避免让教师误以为该维度确实是 0 分。
  if (dimensions.length && (!result.details || result.details.length === 0)) {
    result.details = dimensions.map(d => ({
      name: d.name,
      score: '',
      maxScore: String(d.maxScore),
      weight: d.weight,
      feedback: '模型未返回该维度评分，请人工复核。',
    }));
    // 维度分缺失时整体结论不可靠，标记出来
    if (typeof result.confidence === 'number' && result.confidence > 60) {
      result.confidence = 60;
    }
  } else if (dimensions.length && result.details) {
    // 补齐模型漏掉的维度（部分返回的情况）
    const returned = new Set(result.details.map(d => d.name));
    const missing = dimensions.filter(d => !returned.has(d.name));
    if (missing.length > 0) {
      result.details = [
        ...result.details,
        ...missing.map(d => ({
          name: d.name,
          score: '',
          maxScore: String(d.maxScore),
          weight: d.weight,
          feedback: '模型未返回该维度评分，请人工复核。',
        })),
      ];
      // 部分维度缺失：按缺失比例温和下调，且不低于 75
      // （70 是"建议人工复核"的阈值，不能因为少几个维度就全部触发复核）
      const missingRatio = missing.length / dimensions.length;
      if (typeof result.confidence === 'number') {
        const adjusted = result.confidence * (1 - missingRatio * 0.5);
        result.confidence = Math.max(75, Math.round(adjusted));
      }
    }
  }

  // 第二阶段：复核
  if (batchConfig.enableReview) {
    const reviewModel = batchConfig.reviewModel?.trim() || settings.modelName;
    const reviewSettings: AppSettings = { ...settings };
    const reviewMessages = buildReviewMessages(input, result);
    try {
      const rawReview = await callModelWithRetry(reviewSettings, reviewModel, reviewMessages);
      const reviewJson = extractJson(rawReview);
      result = applyReview(result, reviewJson);
      result.modelUsed = `${settings.modelName} + 复核:${reviewModel}`;
    } catch (reviewErr) {
      // 复核失败不应导致整体批改失败，保留第一阶段结果并记录原因
      const msg = reviewErr instanceof Error ? reviewErr.message : String(reviewErr);
      result.reviewed = false;
      result.reviewComments = [`复核阶段未能完成（${msg}），当前展示为第一阶段评分结果，建议人工核对。`];
      result.modelUsed = `${settings.modelName}（复核失败）`;
    }
  }

  return result;
}
