/**
 * 应用内更新检查
 *
 * 浏览器无法执行本地命令（沙箱限制），所以这里做的是：
 *   1. 调用 GitHub 公开 API 获取仓库最新提交，与当前构建版本对比
 *   2. 有新版本时提供「下载新版 ZIP」与「查看更新内容」
 *
 * 实际覆盖安装由用户完成：
 *   - 方式一：双击项目目录下的「更新 AutoGrade Pro.bat」（推荐，会自动装依赖）
 *   - 方式二：下载 ZIP 后解压覆盖
 */

/** 构建时注入的版本信息 */
export const LOCAL_VERSION = {
  version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '',
  commit: typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : '',
  buildDate: typeof __APP_BUILD_DATE__ !== 'undefined' ? __APP_BUILD_DATE__ : '',
};

const REPO = 'centuryrain1980/Autograding';
const API_BASE = `https://api.github.com/repos/${REPO}`;
const ZIP_URL = `https://codeload.github.com/${REPO}/zip/refs/heads/main`;
const REPO_URL = `https://github.com/${REPO}`;

export interface UpdateInfo {
  /** 是否有新版本 */
  hasUpdate: boolean;
  /** 本地版本 */
  localVersion: string;
  localCommit: string;
  /** 远端最新版本 */
  latestCommit: string;
  /** 最新提交标题 */
  latestTitle: string;
  /** 最新提交时间 */
  latestDate: string;
  /** 更新内容（最多 8 条） */
  changes: { sha: string; title: string; date: string }[];
  /** 错误信息 */
  error?: string;
  /** 是否因为 API 限流而无法检查 */
  rateLimited?: boolean;
}

/** 读取最近提交列表 */
async function fetchCommits(limit = 8): Promise<any[]> {
  const res = await fetch(`${API_BASE}/commits?sha=main&per_page=${limit}`, {
    headers: {
      Accept: 'application/vnd.github+json',
    },
  });

  if (res.status === 403) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    if (remaining === '0') {
      const err = new Error('GitHub 接口访问频率受限，请稍后再试（通常 1 小时内自动恢复）。');
      (err as any).rateLimited = true;
      throw err;
    }
  }
  if (!res.ok) {
    throw new Error(`GitHub 接口返回 ${res.status}`);
  }
  const json = await res.json();
  return Array.isArray(json) ? json : [];
}

/**
 * 检查是否有新版本。
 */
export async function checkForUpdate(): Promise<UpdateInfo> {
  const base: UpdateInfo = {
    hasUpdate: false,
    localVersion: LOCAL_VERSION.version,
    localCommit: LOCAL_VERSION.commit,
    latestCommit: '',
    latestTitle: '',
    latestDate: '',
    changes: [],
  };

  if (!LOCAL_VERSION.commit) {
    return {
      ...base,
      error: '当前程序不是通过 Git 安装的，无法自动检测版本。请使用「下载新版 ZIP」手动更新。',
    };
  }

  try {
    const commits = await fetchCommits();
    if (commits.length === 0) {
      return { ...base, error: '未能获取到版本信息。' };
    }

    const latest = commits[0];
    const latestCommit = String(latest.sha || '').slice(0, 7);

    // 本地 commit 是短哈希，匹配时按前缀比较
    const isUpToDate =
      latestCommit === LOCAL_VERSION.commit ||
      String(latest.sha || '').startsWith(LOCAL_VERSION.commit);

    return {
      ...base,
      hasUpdate: !isUpToDate,
      latestCommit,
      latestTitle: String(latest.commit?.message || '').split('\n')[0],
      latestDate: String(latest.commit?.author?.date || ''),
      changes: commits.map(c => ({
        sha: String(c.sha || '').slice(0, 7),
        title: String(c.commit?.message || '').split('\n')[0],
        date: String(c.commit?.author?.date || ''),
      })),
    };
  } catch (err) {
    const e = err as any;
    return {
      ...base,
      error: e?.message || '检查更新失败，请检查网络连接。',
      rateLimited: !!e?.rateLimited,
    };
  }
}

/**
 * 下载最新版 ZIP。
 * 浏览器会自动弹出下载，文件名为 Autograding-main.zip。
 */
export function downloadLatestZip(): void {
  const link = document.createElement('a');
  link.href = ZIP_URL;
  link.download = 'AutoGradePro-最新版.zip';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/** 打开项目主页 */
export function openRepoPage(): void {
  window.open(REPO_URL, '_blank', 'noopener');
}

/** 格式化提交时间 */
export function formatCommitDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
