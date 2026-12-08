/** 模型服务商类型 */
export enum ModelProvider {
  GEMINI = 'Gemini',
  DASHSCOPE = 'DashScope (阿里云百炼)',
  DEEPSEEK = 'DeepSeek (深度求索)',
  SILICONFLOW = 'SiliconFlow (硅基流动)',
  ZHIPU = '智谱 GLM',
  MOONSHOT = '月之暗面 Kimi',
  VOLCENGINE = '火山方舟 (豆包)',
  TENCENT = '腾讯混元',
  MINIMAX = 'MiniMax',
  CUSTOM = 'Custom / OpenAI Compatible',
}

/** 模型能力标记 */
export interface ModelOption {
  value: string;
  label: string;
  provider: ModelProvider;
  /** 是否支持图片输入（视觉批改） */
  supportsVision?: boolean;
  /** 是否为推理模型（输出较慢但更严谨） */
  isReasoning?: boolean;
  /** 该模型对应的默认 Base URL */
  defaultBaseUrl?: string;
  /** 备注说明 */
  note?: string;
}

export enum FileStatus {
  PENDING = 'Pending',
  PROCESSING = 'Processing',
  COMPLETED = 'Graded',
  ERROR = 'Error'
}

/** 评分维度：教师可自定义多个维度，每个维度有名称、权重和满分 */
export interface RubricDimension {
  id: string;
  name: string;
  /** 权重百分比，所有维度之和应为 100 */
  weight: number;
  /** 该维度满分 */
  maxScore: number;
  /** 该维度的评判说明/要点 */
  criteria?: string;
}

export interface GradingDetailItem {
  name: string;
  score?: string;
  maxScore?: string;
  feedback?: string;
  /** 该得分对应的权重占比（%） */
  weight?: number;
  /** 扣分原因 / 失分点说明 */
  deductionReason?: string;
  /** 判定依据（引用学生作答中的具体内容） */
  evidence?: string;
}

/** 单个知识点的掌握情况 */
export interface KnowledgePoint {
  name: string;
  /** 掌握程度 0-100 */
  mastery: number;
  /** 是否为薄弱点 */
  isWeak: boolean;
  comment?: string;
}

export interface GradingResult {
  score: string;
  maxScore: string;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  suggestions: string;
  details?: GradingDetailItem[];

  /** ===== 升级新增字段 ===== */

  /** 总体评语结论：等级评价 + 针对性总评 */
  verdict?: string;
  /** 等级：优秀 / 良好 / 中等 / 及格 / 不及格 */
  gradeLevel?: string;
  /** 数值化总分，便于统计（百分制） */
  numericScore?: number;
  /** 评分置信度 0-100，低分提示人工复核 */
  confidence?: number;
  /** 知识点掌握情况 */
  knowledgePoints?: KnowledgePoint[];
  /** 逐题/逐点扣分明细 */
  deductions?: GradingDetailItem[];
  /** 复核阶段提出的修改意见（第二阶段产生） */
  reviewComments?: string[];
  /** 是否已完成复核 */
  reviewed?: boolean;
  /** 教师是否已人工确认 */
  teacherConfirmed?: boolean;
  /** 教师手写的评语 */
  teacherComment?: string;
  /** 使用该模型产出的结果（用于复核阶段区分来源） */
  modelUsed?: string;

  /** ===== 教师修正 ===== */

  /** 教师修正后的总分（数值）。未修正时为空，统计与导出回落到 numericScore */
  teacherScore?: number;
  /** 教师修正后的满分（数值），留空表示沿用模型给出的满分 */
  teacherMaxScore?: number;
  /** 教师对各维度的修正得分，键为维度名 */
  teacherDimensionScores?: Record<string, number>;
  /** 教师对各维度修正后的评价 */
  teacherDimensionFeedback?: Record<string, string>;
  /** 教师修正后的总体评价 */
  teacherVerdict?: string;
  /** 教师修正后的完善建议 */
  teacherSuggestions?: string;
  /** 修正记录：每条说明改了什么、为什么改 */
  revisionLog?: RevisionEntry[];
}

/** 一条教师修正记录 */
export interface RevisionEntry {
  /** 修正时间 */
  time: string;
  /** 修正的字段名 */
  field: string;
  /** 原值 */
  from: string;
  /** 新值 */
  to: string;
  /** 修正原因（教师填写） */
  reason?: string;
}

export interface HomeworkFile {
  id: string;
  name: string;
  type: string;
  size: number;
  base64Data?: string;
  textContent?: string;
  status: FileStatus;
  result?: GradingResult;
  errorMessage?: string;

  /** 批改完成时间（ISO 字符串），用于按时间查找与排序 */
  gradedAt?: string;
  /** 导入时间（ISO 字符串） */
  importedAt?: string;
  /** 所属批次 id：同一次导入的作业归为一个批次 */
  batchId?: string;
  /** 批次名称，教师可在导入时自定义，如「高一(3)班 期中」 */
  batchName?: string;
  /** 学号（教师可填写，留空则从文件名解析） */
  studentId?: string;
  /** 姓名（教师可填写，留空则从文件名解析） */
  studentName?: string;
}

/** 批改历史的一个批次 */
export interface GradingBatch {
  id: string;
  name: string;
  /** 批次内作业数量 */
  count: number;
  /** 已完成数量 */
  completed: number;
  /** 该批次中已批改作业的平均分 */
  averageScore?: number;
  /** 批次内最早的导入时间 */
  importedAt?: string;
}

/** 批量批改配置 */
export interface BatchConfig {
  /** 是否启用第二阶段复核（由模型自查打分是否准确） */
  enableReview: boolean;
  /** 复核时使用的模型，留空表示沿用主模型 */
  reviewModel?: string;
  /** 复核强度 */
  reviewStrictness: 'standard' | 'strict';
}

export interface AppSettings {
  apiKey: string;
  modelProvider: ModelProvider;
  customBaseUrl?: string;
  modelName: string;
  /** 温度参数，0-2 */
  temperature?: number;
  /** 最大输出 token */
  maxTokens?: number;
  /** 请求超时（毫秒） */
  timeoutMs?: number;
}

export interface GradingContextType {
  files: HomeworkFile[];
  addFiles: (newFiles: File[]) => Promise<void>;
  removeFile: (id: string) => void;
  updateFileStatus: (id: string, status: FileStatus, result?: GradingResult, error?: string) => void;
  /** 更新某个文件的结果（用于教师人工复核编辑） */
  updateResult: (id: string, patch: Partial<GradingResult>) => void;
  /** 设置某份作业的学号与姓名 */
  setStudentInfo: (id: string, studentId: string, studentName: string) => void;
  settings: AppSettings;
  updateSettings: (newSettings: Partial<AppSettings>) => void;
  rubric: string;
  setRubric: (rubric: string) => void;
  /** 结构化评分维度 */
  dimensions: RubricDimension[];
  setDimensions: (dims: RubricDimension[]) => void;
  /** 参考答案 / 评分细则补充说明 */
  referenceAnswer: string;
  setReferenceAnswer: (v: string) => void;
  /** 批量配置 */
  batchConfig: BatchConfig;
  updateBatchConfig: (cfg: Partial<BatchConfig>) => void;
  startBatchGrading: () => Promise<void>;
  reGradeFile: (id: string) => Promise<void>;
  isGrading: boolean;
  /** 当前正在批改的文件名 */
  currentGradingFile?: string;
  /** 清空全部作业与批改结果 */
  clearAllResults: () => Promise<void>;
  /** 本地持久化是否可用 */
  storageAvailable: boolean;
  /** 是否已从本地恢复过历史结果 */
  restoredFromStorage: boolean;
  /** 最近一次保存时间 */
  lastSavedAt?: string;
  /** 当前待导入作业的批次名称 */
  currentBatchName: string;
  setCurrentBatchName: (name: string) => void;
  /** 重命名某个批次 */
  renameBatch: (batchId: string, name: string) => void;
  /** 删除某个批次（含批次内全部作业） */
  deleteBatch: (batchId: string) => Promise<void>;

  /** 是否已授权本地文件夹（结果同时写入该文件夹） */
  exportDirReady: boolean;
  /** 已授权的文件夹名称 */
  exportDirName?: string;
  /** 已授权的文件夹句柄（供写入文件使用） */
  exportDirHandle?: unknown;
  /** 选择导出文件夹 */
  chooseExportDir: () => Promise<boolean>;
  /** 取消导出文件夹，回到仅浏览器存储 */
  disableExportDir: () => Promise<void>;
  /** 从已授权的保存文件夹恢复批改结果 */
  recoverFromFolder: () => Promise<{ added: number; updated: number; total: number }>;
}
