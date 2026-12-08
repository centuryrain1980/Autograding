import path from 'path';
import fs from 'fs';
import { execSync } from 'child_process';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * 读取当前 Git 版本信息，注入到前端用于「检查更新」。
 * 不是 git 仓库时返回空字符串，前端会降级为「无法自动检测版本」。
 */
function readGitInfo(): { commit: string; date: string } {
  try {
    const commit = execSync('git rev-parse --short HEAD', {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim();
    const date = execSync('git log -1 --format=%cI', {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim();
    return { commit, date };
  } catch {
    // 非 git 仓库或未安装 git
    return { commit: '', date: '' };
  }
}

/** 读取 package.json 中的版本号 */
function readAppVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '';
  } catch {
    return '';
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const gitInfo = readGitInfo();
  const appVersion = readAppVersion();

  return {
    server: {
      port: 3000,
      host: '0.0.0.0',
    },
    plugins: [react(), tailwindcss()],
    define: {
      // 密钥一律来自环境变量，禁止硬编码在源码中。
      'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY || ''),
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY || ''),
      // 版本信息，供应用内「检查更新」使用
      __APP_VERSION__: JSON.stringify(appVersion),
      __APP_COMMIT__: JSON.stringify(gitInfo.commit),
      __APP_BUILD_DATE__: JSON.stringify(gitInfo.date),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          // exceljs 体积较大（约 1MB），单独分包，避免拖慢首屏
          manualChunks: {
            exceljs: ['exceljs'],
          },
        },
      },
    },
  };
});
