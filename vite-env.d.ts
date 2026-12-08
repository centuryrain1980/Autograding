/// <reference types="vite/client" />

declare module 'mammoth/mammoth.browser.js' {
  const mammoth: {
    extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string; messages: unknown[] }>;
  };
  export default mammoth;
}

/** 构建时注入的版本号（见 vite.config.ts） */
declare const __APP_VERSION__: string;
/** 构建时注入的 Git 提交短哈希 */
declare const __APP_COMMIT__: string;
/** 构建时注入的提交时间（ISO） */
declare const __APP_BUILD_DATE__: string;
