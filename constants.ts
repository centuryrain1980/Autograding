import { ModelProvider, ModelOption, AppSettings, BatchConfig } from './types';

/**
 * 统一模型注册表
 *
 * 说明：
 * - 国产厂商绝大多数同时提供「OpenAI 兼容模式」，因此统一走 OpenAI 兼容协议调用，
 *   仅 Google Gemini 走其原生 SDK。
 * - 模型 ID 会随厂商迭代下线，界面同时提供「自定义模型 ID」输入框，
 *   便于用户在厂商发布新模型后立即使用，无需等待应用更新。
 */

export interface ProviderConfig {
  provider: ModelProvider;
  /** 厂商显示名 */
  label: string;
  /** 官网 / 文档地址 */
  docUrl: string;
  /** 是否为国产厂商（界面分组用） */
  domestic: boolean;
  /** 该厂商的模型列表 */
  models: ModelOption[];
  /** 提示信息 */
  tips?: string;
}

/** 阿里云百炼（通义千问） */
const DASHSCOPE: ProviderConfig = {
  provider: ModelProvider.DASHSCOPE,
  label: '阿里云百炼（通义千问）',
  docUrl: 'https://help.aliyun.com/zh/model-studio/models',
  domestic: true,
  tips: '通义千问系列中文理解能力强，qwen3-vl-* 支持图片批改。百炼平台已下架 DeepSeek / GLM 等第三方模型，请直接使用对应厂商官方 API。',
  models: [
    { value: 'qwen3.7-max', label: 'Qwen3.7-Max (千问-max 旗舰 · 支持视觉)', provider: ModelProvider.DASHSCOPE, supportsVision: true, defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
    { value: 'qwen3.7-plus', label: 'Qwen3.7-Plus (均衡型 · 支持视觉)', provider: ModelProvider.DASHSCOPE, supportsVision: true, defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
    { value: 'qwen3.7-flash', label: 'Qwen3.7-Flash (高速型 · 支持视觉)', provider: ModelProvider.DASHSCOPE, supportsVision: true, defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
    { value: 'qwen3-vl-plus', label: 'Qwen3-VL-Plus (视觉专用 · 图片批改推荐)', provider: ModelProvider.DASHSCOPE, supportsVision: true, defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
    { value: 'qwen3-vl-flash', label: 'Qwen3-VL-Flash (视觉高速型)', provider: ModelProvider.DASHSCOPE, supportsVision: true, defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  ],
};

/** DeepSeek 官方 */
const DEEPSEEK: ProviderConfig = {
  provider: ModelProvider.DEEPSEEK,
  label: 'DeepSeek（深度求索）',
  docUrl: 'https://api-docs.deepseek.com/zh-cn/',
  domestic: true,
  tips: '推理与数学评分表现优秀。deepseek-chat / deepseek-reasoner 已于 2026-07 下线，请使用 deepseek-v4 系列；deepseek-flash 原生支持图片理解。',
  models: [
    { value: 'deepseek-v4-pro', label: 'DeepSeek-V4-Pro (旗舰推理 · 严谨评分)', provider: ModelProvider.DEEPSEEK, isReasoning: true, supportsVision: false, defaultBaseUrl: 'https://api.deepseek.com/v1' },
    { value: 'deepseek-flash', label: 'DeepSeek-Flash (V4.1 · 快速 · 支持图片)', provider: ModelProvider.DEEPSEEK, supportsVision: true, defaultBaseUrl: 'https://api.deepseek.com/v1' },
    { value: 'deepseek-v4-flash', label: 'DeepSeek-V4-Flash (高速推理)', provider: ModelProvider.DEEPSEEK, isReasoning: true, supportsVision: false, defaultBaseUrl: 'https://api.deepseek.com/v1' },
  ],
};

/** 智谱 GLM */
const ZHIPU: ProviderConfig = {
  provider: ModelProvider.ZHIPU,
  label: '智谱 GLM',
  docUrl: 'https://open.bigmodel.cn/dev/api',
  domestic: true,
  tips: 'GLM-4.6V-Flash 与 GLM-4.7-Flash 支持图片输入，适合作业拍照批改。',
  models: [
    { value: 'glm-5.1', label: 'GLM-5.1 (新一代旗舰 · 通用)', provider: ModelProvider.ZHIPU, supportsVision: false, defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
    { value: 'glm-5', label: 'GLM-5 (上一代旗舰)', provider: ModelProvider.ZHIPU, supportsVision: false, defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
    { value: 'glm-4.7-flash', label: 'GLM-4.7-Flash (高速 · 支持视觉)', provider: ModelProvider.ZHIPU, supportsVision: true, defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
    { value: 'glm-4.6v-flash', label: 'GLM-4.6V-Flash (视觉专用 · 图片批改)', provider: ModelProvider.ZHIPU, supportsVision: true, defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
  ],
};

/** 月之暗面 Kimi */
const MOONSHOT: ProviderConfig = {
  provider: ModelProvider.MOONSHOT,
  label: '月之暗面 Kimi',
  docUrl: 'https://platform.moonshot.cn/docs',
  domestic: true,
  tips: '长文本与多模态能力强，适合长篇作文、读书报告类作业。',
  models: [
    { value: 'kimi-k3.1-pro', label: 'Kimi-K3.1-Pro (旗舰 · 支持视觉)', provider: ModelProvider.MOONSHOT, supportsVision: true, defaultBaseUrl: 'https://api.moonshot.cn/v1' },
    { value: 'kimi-k3', label: 'Kimi-K3 (前代旗舰)', provider: ModelProvider.MOONSHOT, supportsVision: false, defaultBaseUrl: 'https://api.moonshot.cn/v1' },
    { value: 'kimi-k2.5', label: 'Kimi-K2.5 (均衡 · 支持视觉)', provider: ModelProvider.MOONSHOT, supportsVision: true, defaultBaseUrl: 'https://api.moonshot.cn/v1' },
  ],
};

/** 火山方舟（豆包） */
const VOLCENGINE: ProviderConfig = {
  provider: ModelProvider.VOLCENGINE,
  label: '火山方舟（豆包）',
  docUrl: 'https://www.volcengine.com/docs/82379',
  domestic: true,
  tips: '字节跳动出品，中文语料与作文类主观题评价质量高，需在控制台开通服务后使用。',
  models: [
    { value: 'doubao-seed-2.1-pro', label: 'Doubao-Seed-2.1-Pro (旗舰 · 支持视觉)', provider: ModelProvider.VOLCENGINE, supportsVision: true, defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
    { value: 'doubao-seed-2.1-lite', label: 'Doubao-Seed-2.1-Lite (轻量 · 支持视觉)', provider: ModelProvider.VOLCENGINE, supportsVision: true, defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
    { value: 'doubao-seed-2.1-turbo', label: 'Doubao-Seed-2.1-Turbo (快速)', provider: ModelProvider.VOLCENGINE, supportsVision: false, defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
  ],
};

/** 腾讯混元 */
const TENCENT: ProviderConfig = {
  provider: ModelProvider.TENCENT,
  label: '腾讯混元',
  docUrl: 'https://cloud.tencent.com/document/product/1729',
  domestic: true,
  tips: '腾讯云 TokenHub 接入点，模型名可能为自定义接入点 ID，可在控制台确认。',
  models: [
    { value: 'hunyuan-t1-latest', label: '混元 T1 最新版 (旗舰推理)', provider: ModelProvider.TENCENT, isReasoning: true, supportsVision: false, defaultBaseUrl: 'https://api.hunyuan.cloud.tencent.com/v1' },
    { value: 'hunyuan-turbos-latest', label: '混元 Turbo 最新版 (高速)', provider: ModelProvider.TENCENT, supportsVision: false, defaultBaseUrl: 'https://api.hunyuan.cloud.tencent.com/v1' },
  ],
};

/** MiniMax */
const MINIMAX: ProviderConfig = {
  provider: ModelProvider.MINIMAX,
  label: 'MiniMax',
  docUrl: 'https://platform.minimaxi.com/document',
  domestic: true,
  tips: 'M3 系列推理与长文本能力均衡。',
  models: [
    { value: 'minimax-M3', label: 'MiniMax-M3 (旗舰推理)', provider: ModelProvider.MINIMAX, isReasoning: true, supportsVision: false, defaultBaseUrl: 'https://api.minimax.cn/v1' },
    { value: 'minimax-M2.7', label: 'MiniMax-M2.7 (上一代旗舰)', provider: ModelProvider.MINIMAX, isReasoning: true, supportsVision: false, defaultBaseUrl: 'https://api.minimax.cn/v1' },
  ],
};

/** 硅基流动（聚合平台，一站接入多个开源模型） */
const SILICONFLOW: ProviderConfig = {
  provider: ModelProvider.SILICONFLOW,
  label: 'SiliconFlow（硅基流动 · 多模型聚合）',
  docUrl: 'https://docs.siliconflow.cn/cn/userguide/quickstart',
  domestic: true,
  tips: '一个 Key 即可调用多个开源模型，适合希望对比不同模型评分效果、或需要免费额度做试用的教师。',
  models: [
    { value: 'deepseek-ai/DeepSeek-V4-Pro', label: 'DeepSeek-V4-Pro (硅基流动代理)', provider: ModelProvider.SILICONFLOW, isReasoning: true, supportsVision: false, defaultBaseUrl: 'https://api.siliconflow.cn/v1' },
    { value: 'deepseek-ai/DeepSeek-V4-Flash', label: 'DeepSeek-V4-Flash (硅基流动代理)', provider: ModelProvider.SILICONFLOW, supportsVision: false, defaultBaseUrl: 'https://api.siliconflow.cn/v1' },
    { value: 'moonshotai/Kimi-K3', label: 'Kimi-K3 (硅基流动代理)', provider: ModelProvider.SILICONFLOW, supportsVision: false, defaultBaseUrl: 'https://api.siliconflow.cn/v1' },
    { value: 'zai-org/GLM-5.1', label: 'GLM-5.1 (硅基流动代理)', provider: ModelProvider.SILICONFLOW, supportsVision: false, defaultBaseUrl: 'https://api.siliconflow.cn/v1' },
    { value: 'Qwen/Qwen3-VL-235B-A22B-Instruct', label: 'Qwen3-VL-235B (视觉 · 大参数)', provider: ModelProvider.SILICONFLOW, supportsVision: true, defaultBaseUrl: 'https://api.siliconflow.cn/v1' },
  ],
};

/** Google Gemini（原生 SDK 调用） */
const GEMINI: ProviderConfig = {
  provider: ModelProvider.GEMINI,
  label: 'Google Gemini',
  docUrl: 'https://ai.google.dev/gemini-api/docs/models',
  domestic: false,
  tips: '多模态与长文本能力优秀。gemini-2.5-flash 已于 2026-12 停止服务，请使用 gemini-3.x 系列。',
  models: [
    { value: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (速度与质量均衡 · 支持视觉)', provider: ModelProvider.GEMINI, supportsVision: true },
    { value: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (更新一代 · 支持视觉)', provider: ModelProvider.GEMINI, supportsVision: true },
    { value: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview (最强推理)', provider: ModelProvider.GEMINI, isReasoning: true, supportsVision: false },
  ],
};

export const PROVIDERS: ProviderConfig[] = [
  DASHSCOPE, DEEPSEEK, ZHIPU, MOONSHOT, VOLCENGINE, TENCENT, MINIMAX, SILICONFLOW, GEMINI,
];

/** 国产厂商分组 */
export const DOMESTIC_PROVIDERS = PROVIDERS.filter(p => p.domestic);
/** 海外厂商分组 */
export const GLOBAL_PROVIDERS = PROVIDERS.filter(p => !p.domestic);

/**
 * 扁平化的全部模型列表（供兼容旧代码使用）
 * 注意：与原仓库 AVAILABLE_MODELS 不同，此处已剔除已下线模型。
 */
export const AVAILABLE_MODELS: ModelOption[] = PROVIDERS.flatMap(p => p.models);

/**
 * 根据服务商 + 模型名找到模型元信息。
 * 若为用户手工输入的自定义模型 ID，返回 undefined（按未知模型处理）。
 */
export function findModel(provider: ModelProvider, modelName: string): ModelOption | undefined {
  const cfg = PROVIDERS.find(p => p.provider === provider);
  if (!cfg) return undefined;
  return cfg.models.find(m => m.value === modelName);
}

/**
 * 判断某个模型是否支持图片输入。
 * 无法识别（用户自填模型 ID）时返回 undefined，表示"未知"，
 * 由调用方决定是放行还是提示用户确认。
 */
export function modelSupportsVision(provider: ModelProvider, modelName: string): boolean | undefined {
  return findModel(provider, modelName)?.supportsVision;
}

/**
 * 默认评分标准（教师可直接修改）
 */
export const DEFAULT_RUBRIC = `请依据以下标准评分：
1. 准确性 (40分)：答案是否依据标准知识正确无误？计算、推理是否有误？
2. 逻辑思维 (30分)：学生是否展示了清晰、可追溯的解题思路？
3. 完整规范 (20分)：是否回答了问题的所有部分？书写与表达是否规范？
4. 书写与卷面 (10分)：字迹是否清晰，结构是否条理分明？
`;

/**
 * 默认结构化评分维度。
 * 教师可在「评分标准」页增删改维度与权重。
 */
export const DEFAULT_DIMENSIONS = [
  { id: 'd1', name: '准确性', weight: 40, maxScore: 40, criteria: '答案是否依据标准知识正确无误；计算与推理有无错误。' },
  { id: 'd2', name: '逻辑思维', weight: 30, maxScore: 30, criteria: '是否有清晰、可追溯的解题思路与依据。' },
  { id: 'd3', name: '完整规范', weight: 20, maxScore: 20, criteria: '是否回答了问题所有部分，书写与表述是否规范。' },
  { id: 'd4', name: '书写与卷面', weight: 10, maxScore: 10, criteria: '字迹是否清晰，结构是否条理分明。' },
];

/**
 * 默认应用设置。
 * 注意：API Key 一律来自环境变量或用户在界面中输入，禁止硬编码在源码中。
 */
/**
 * 从环境变量读取密钥，并过滤掉占位符。
 *
 * 仓库自带的 .env.local 中写的是 PLACEHOLDER_API_KEY 之类的占位内容，
 * 若直接当作真实密钥使用，界面会误判为"已配置"，导致批改时才报鉴权错误。
 * 这里统一识别并忽略占位符。
 */
function readEnvKey(): string {
  const raw =
    (typeof process !== 'undefined' && process.env && process.env.API_KEY) ||
    (typeof process !== 'undefined' && process.env && process.env.GEMINI_API_KEY) ||
    '';
  const key = String(raw).trim();
  if (!key) return '';
  // 占位符特征：包含 PLACEHOLDER / YOUR_ / XXX / REPLACE 等字样
  if (/placeholder|your[_-]?key|replace[_-]?me|xxx{2,}|example/i.test(key)) {
    return '';
  }
  return key;
}

export const DEFAULT_SETTINGS: AppSettings = {
  apiKey: readEnvKey(),
  modelProvider: ModelProvider.DASHSCOPE,
  customBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  modelName: 'qwen3.7-plus',
  temperature: 0.2,
  maxTokens: 8192,
  timeoutMs: 180000,
};

/**
 * 默认批量批改配置
 */
export const DEFAULT_BATCH_CONFIG: BatchConfig = {
  enableReview: true,
  reviewModel: '',
  reviewStrictness: 'standard',
};

