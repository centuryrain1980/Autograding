import { GoogleGenAI } from '@google/genai';
import { AppSettings, ModelProvider, GradingResult, RubricDimension, BatchConfig } from '../types';
import { modelSupportsVision } from '../constants';

/** 单条消息 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

export interface ChatContentPart {
  type: 'text' | 'image';
  text?: string;
  /** base64 数据（不含 data: 前缀） */
  base64?: string;
  mimeType?: string;
}

/** 统一的模型调用错误 */
export class ModelCallError extends Error {
  constructor(message: string, public status?: number, public raw?: string) {
    super(message);
    this.name = 'ModelCallError';
  }
}

/** 判断服务商是否走 OpenAI 兼容协议 */
function isOpenAICompatible(provider: ModelProvider): boolean {
  return provider !== ModelProvider.GEMINI;
}

/** 拼接 Base URL，避免双斜杠 */
function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  return `${base}${path}`;
}

/** 延时 */
const sleep = (ms: number) => new Promise(res => setTimeout(res, ms));

/**
 * 构造多模态消息内容。
 * 若模型不支持视觉，则自动降级为纯文本，避免整批作业因格式报错而失败。
 */
function buildContent(
  text: string,
  image?: { base64: string; mimeType: string },
): ChatMessage['content'] {
  if (!image) return text;
  return [
    { type: 'text', text },
    { type: 'image', base64: image.base64, mimeType: image.mimeType },
  ];
}

/**
 * 解析厂商返回的错误，给出中文可读信息。
 */
function parseError(response: Response, bodyText: string): ModelCallError {
  const status = response.status;
  let detail = bodyText.slice(0, 500);
  try {
    const json = JSON.parse(bodyText);
    detail =
      json?.error?.message ||
      json?.message ||
      json?.error?.msg ||
      json?.detail ||
      detail;
  } catch {
    /* 非 JSON 响应，使用原始文本 */
  }

  if (status === 401 || status === 403) {
    return new ModelCallError(
      `鉴权失败（${status}）：API Key 无效、已过期或无该模型权限。请在"系统设置"中检查密钥与模型名。`,
      status,
      detail,
    );
  }
  if (status === 404) {
    return new ModelCallError(
      `接口或模型不存在（404）：请检查 Base URL 与模型 ID 是否正确。该厂商近期可能下线了旧模型，建议在设置中改选列表内的模型或手动填写最新模型 ID。`,
      status,
      detail,
    );
  }
  if (status === 429) {
    return new ModelCallError(
      `请求过于频繁或余额不足（429）：请降低并发、稍后重试，或检查账户余额与速率限制。`,
      status,
      detail,
    );
  }
  if (status >= 500) {
    return new ModelCallError(
      `服务端异常（${status}）：模型服务暂时不可用，请稍后重试。`,
      status,
      detail,
    );
  }
  return new ModelCallError(`调用失败（${status}）：${detail}`, status, detail);
}

/** 带超时的 fetch */
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ModelCallError(`请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒）。可尝试更强的模型、缩短文本，或调大超时时间。`);
    }
    throw new ModelCallError(
      `网络请求失败：${err instanceof Error ? err.message : String(err)}。请检查网络连通性与 Base URL 是否可访问。`,
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 调用 OpenAI 兼容的 chat/completions 接口。
 * 适用于：阿里云百炼、DeepSeek、智谱、Kimi、火山方舟、腾讯混元、MiniMax、硅基流动。
 */
async function callOpenAICompatible(
  settings: AppSettings,
  modelName: string,
  messages: ChatMessage[],
): Promise<string> {
  const apiKey = settings.apiKey?.trim();
  if (!apiKey) {
    throw new ModelCallError('未配置 API Key，请前往"系统设置"填写。');
  }
  const baseUrl = settings.customBaseUrl?.trim();
  if (!baseUrl) {
    throw new ModelCallError('未配置 API Base URL，请前往"系统设置"填写。');
  }

  const payloadMessages = messages.map(m => {
    if (typeof m.content === 'string') {
      return { role: m.role, content: m.content };
    }
    return {
      role: m.role,
      content: m.content.map(part =>
        part.type === 'text'
          ? { type: 'text', text: part.text ?? '' }
          : {
              type: 'image_url',
              image_url: {
                url: `data:${part.mimeType || 'image/png'};base64,${part.base64}`,
              },
            },
      ),
    };
  });

  const body: Record<string, unknown> = {
    model: modelName,
    messages: payloadMessages,
    stream: false,
  };
  if (typeof settings.temperature === 'number') body.temperature = settings.temperature;
  if (typeof settings.maxTokens === 'number') body.max_tokens = settings.maxTokens;

  const response = await fetchWithTimeout(
    joinUrl(baseUrl, '/chat/completions'),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    },
    settings.timeoutMs ?? 120000,
  );

  const text = await response.text();
  if (!response.ok) {
    throw parseError(response, text);
  }

  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ModelCallError(`模型返回内容无法解析为 JSON：${text.slice(0, 300)}`);
  }

  const content = json?.choices?.[0]?.message?.content;
  if (typeof content === 'string' && content.trim()) {
    return content;
  }
  // 兼容部分厂商返回 reasoning_content 之外的情况
  const reasoning = json?.choices?.[0]?.message?.reasoning_content;
  if (typeof reasoning === 'string' && reasoning.trim()) {
    return reasoning;
  }
  throw new ModelCallError(`模型返回了空内容。原始响应：${text.slice(0, 300)}`);
}

/**
 * 调用 Google Gemini 原生接口。
 */
async function callGemini(
  settings: AppSettings,
  modelName: string,
  messages: ChatMessage[],
): Promise<string> {
  const apiKey = settings.apiKey?.trim();
  if (!apiKey) {
    throw new ModelCallError('未配置 Gemini API Key，请前往"系统设置"填写。');
  }

  const systemParts = messages.filter(m => m.role === 'system');
  const restMessages = messages.filter(m => m.role !== 'system');

  const genAI = new GoogleGenAI({ apiKey });
  const contents = restMessages.map(m => {
    const parts = typeof m.content === 'string'
      ? [{ text: m.content }]
      : m.content.map(part =>
          part.type === 'text'
            ? { text: part.text ?? '' }
            : {
                inlineData: {
                  mimeType: part.mimeType || 'image/png',
                  data: part.base64 ?? '',
                },
              },
        );
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });

  const config: Record<string, unknown> = {};
  const systemText = systemParts.map(m => (typeof m.content === 'string' ? m.content : '')).join('\n');
  if (systemText) config.systemInstruction = systemText;
  if (typeof settings.temperature === 'number') config.temperature = settings.temperature;
  if (typeof settings.maxTokens === 'number') config.maxOutputTokens = settings.maxTokens;

  try {
    const response = await genAI.models.generateContent({
      model: modelName,
      contents: contents as any,
      config: config as any,
    });
    const text = response?.text;
    if (typeof text === 'string' && text.trim()) {
      return text;
    }
    throw new ModelCallError('Gemini 返回了空内容。');
  } catch (err) {
    if (err instanceof ModelCallError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (/API key|401|403/i.test(msg)) {
      throw new ModelCallError(`Gemini 鉴权失败：${msg}`, 401, msg);
    }
    if (/429|quota|rate/i.test(msg)) {
      throw new ModelCallError(`Gemini 速率限制或额度不足：${msg}`, 429, msg);
    }
    if (/not found|404/i.test(msg)) {
      throw new ModelCallError(`Gemini 模型不存在（${modelName}）：${msg}`, 404, msg);
    }
    throw new ModelCallError(`Gemini 调用失败：${msg}`);
  }
}

/**
 * 统一的模型调用入口。
 */
export async function callModel(
  settings: AppSettings,
  modelName: string,
  messages: ChatMessage[],
): Promise<string> {
  if (isOpenAICompatible(settings.modelProvider)) {
    return callOpenAICompatible(settings, modelName, messages);
  }
  return callGemini(settings, modelName, messages);
}

/**
 * 带重试的模型调用。
 * 仅对网络错误、429、5xx 重试；鉴权与参数错误不重试。
 */
export async function callModelWithRetry(
  settings: AppSettings,
  modelName: string,
  messages: ChatMessage[],
  retries = 2,
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await callModel(settings, modelName, messages);
    } catch (err) {
      lastError = err;
      const status = err instanceof ModelCallError ? err.status : undefined;
      const retryable = status === undefined || status === 429 || status >= 500;
      if (!retryable || attempt === retries) break;
      // 指数退避 + 抖动
      const delay = 1000 * Math.pow(2, attempt) + Math.random() * 500;
      await sleep(delay);
    }
  }
  if (lastError instanceof ModelCallError) throw lastError;
  throw new ModelCallError(`模型调用失败：${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

/**
 * 从模型输出中提取 JSON。
 * 兼容模型返回 ```json 代码块、前后夹杂说明文字的情况。
 */
export function extractJson(raw: string): any {
  if (!raw) throw new ModelCallError('模型返回内容为空。');

  let text = raw.trim();
  // 去掉 markdown 代码块包裹
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }

  const attempts = [text];

  // 截取第一个 { 到最后一个 } 之间的内容
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) {
    attempts.push(text.slice(first, last + 1));
  }

  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt);
    } catch {
      /* 尝试下一种解析方式 */
    }
  }

  throw new ModelCallError(`模型未返回合法的 JSON，无法解析批改结果。原始内容：${raw.slice(0, 400)}`);
}
