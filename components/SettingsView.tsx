import React, { useState } from 'react';
import { useGrading } from '../App';
import { DOMESTIC_PROVIDERS, GLOBAL_PROVIDERS, ProviderConfig } from '../constants';
import {
  checkForUpdate, downloadLatestZip, openRepoPage,
  formatCommitDate, LOCAL_VERSION, UpdateInfo,
} from '../services/updateService';
import { ModelProvider } from '../types';
import { Eye, EyeOff, Check, X, Globe, MapPin, ExternalLink, Loader2, Search, FolderOpen, FolderCheck, HardDrive, History, Download, RefreshCw, Sparkles } from 'lucide-react';

const SettingsView: React.FC = () => {
  const { settings, updateSettings, exportDirReady, exportDirName, chooseExportDir, disableExportDir, recoverFromFolder } = useGrading();
  const [dirBusy, setDirBusy] = useState(false);
  const [dirMsg, setDirMsg] = useState('');
  const [recoverBusy, setRecoverBusy] = useState(false);
  const [recoverMsg, setRecoverMsg] = useState('');
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [customModel, setCustomModel] = useState('');
  const [showManualModel, setShowManualModel] = useState(false);
  const [manualModel, setManualModel] = useState('');
  const [testStatus, setTestStatus] = useState<{ state: 'idle' | 'testing' | 'ok' | 'fail'; msg: string }>({
    state: 'idle',
    msg: '',
  });


  const providerConfigs: ProviderConfig[] = [...DOMESTIC_PROVIDERS, ...GLOBAL_PROVIDERS];
  const currentProvider = providerConfigs.find(p => p.provider === settings.modelProvider);
  const isCustom = settings.modelProvider === ModelProvider.CUSTOM;

  /** 当前模型是否不在该厂商的预置列表中（即教师手动输入的） */
  const isCustomModelSelected =
    !isCustom && !!settings.modelName && !currentProvider?.models.some(m => m.value === settings.modelName);

  const handleProviderChange = (cfg: ProviderConfig) => {
    const first = cfg.models[0];
    updateSettings({
      modelProvider: cfg.provider,
      modelName: first.value,
      customBaseUrl: first.defaultBaseUrl ?? settings.customBaseUrl,
    });
    setTestStatus({ state: 'idle', msg: '' });
    setCustomModel('');
    setShowManualModel(false);
    setManualModel('');
  };

  const handleModelChange = (value: string) => {
    const model = currentProvider?.models.find(m => m.value === value);
    updateSettings({
      modelName: value,
      customBaseUrl: model?.defaultBaseUrl ?? settings.customBaseUrl,
    });
    setTestStatus({ state: 'idle', msg: '' });
  };

  /** 连通性测试：发一个极短的请求 */
  const testConnection = async () => {
    setTestStatus({ state: 'testing', msg: '正在测试…' });
    try {
      const base = settings.customBaseUrl?.trim();
      const key = settings.apiKey?.trim();
      if (!key) {
        setTestStatus({ state: 'fail', msg: '请先填写 API Key' });
        return;
      }
      if (!base) {
        setTestStatus({ state: 'fail', msg: '请先填写 API Base URL' });
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);

      let url: string;
      let headers: Record<string, string>;
      let body: string;

      if (settings.modelProvider === ModelProvider.GEMINI) {
        url = `https://generativelanguage.googleapis.com/v1beta/models/${settings.modelName}:generateContent?key=${encodeURIComponent(key)}`;
        headers = { 'Content-Type': 'application/json' };
        body = JSON.stringify({
          contents: [{ parts: [{ text: 'hi' }] }],
          generationConfig: { maxOutputTokens: 8 },
        });
      } else {
        url = `${base.replace(/\/+$/, '')}/chat/completions`;
        headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
        body = JSON.stringify({
          model: settings.modelName,
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 8,
          stream: false,
        });
      }

      const res = await fetch(url, { method: 'POST', headers, body, signal: controller.signal });
      clearTimeout(timer);

      if (res.ok) {
        setTestStatus({ state: 'ok', msg: '连接成功，模型可正常调用' });
      } else {
        const text = await res.text();
        let detail = text.slice(0, 200);
        try {
          const j = JSON.parse(text);
          detail = j?.error?.message || j?.message || detail;
        } catch { /* 非 JSON */ }
        setTestStatus({ state: 'fail', msg: `失败（${res.status}）：${detail}` });
      }
    } catch (err) {
      setTestStatus({
        state: 'fail',
        msg: err instanceof Error ? err.message : '测试失败，请检查网络与配置',
      });
    }
  };

  const ProviderCard = ({ cfg }: { cfg: ProviderConfig; key?: string }) => {
    const active = settings.modelProvider === cfg.provider;
    return (
      <button
        onClick={() => handleProviderChange(cfg)}
        className={`text-left p-4 rounded-lg border-2 transition-all ${
          active
            ? 'border-fluent-primary bg-fluent-primary/5 shadow-fluent'
            : 'border-gray-200 bg-white hover:border-gray-300 hover:shadow-sm'
        }`}
      >
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <p className="font-medium text-gray-800 text-sm leading-tight">{cfg.label}</p>
            <p className="text-xs text-gray-400 mt-1 flex items-center gap-1">
              {cfg.domestic ? <MapPin size={11} /> : <Globe size={11} />}
              {cfg.domestic ? '国内厂商' : '海外厂商'} · {cfg.models.length} 个模型
            </p>
          </div>
          {active && <Check size={16} className="text-fluent-primary shrink-0" />}
        </div>
      </button>
    );
  };

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-6 animate-fade-in">
      <div>
        <h2 className="text-2xl font-bold text-fluent-text">系统设置</h2>
        <p className="text-sm text-gray-500 mt-1">
          选择模型服务商。国内厂商多数支持 OpenAI 兼容协议，配置方式完全一致。
        </p>
      </div>

      {/* 厂商选择 */}
      <section className="bg-white rounded-xl border border-fluent-border p-6">
        <h3 className="font-semibold text-gray-800 mb-4">① 选择模型服务商</h3>

        <p className="text-xs font-semibold text-gray-500 mb-2 flex items-center gap-1.5">
          <MapPin size={13} className="text-fluent-primary" /> 国内厂商
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
          {DOMESTIC_PROVIDERS.map(cfg => <ProviderCard key={cfg.provider} cfg={cfg} />)}
        </div>

        <p className="text-xs font-semibold text-gray-500 mb-2 flex items-center gap-1.5">
          <Globe size={13} className="text-gray-400" /> 海外厂商
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {GLOBAL_PROVIDERS.map(cfg => <ProviderCard key={cfg.provider} cfg={cfg} />)}
        </div>

        {/* 自定义 */}
        <button
          onClick={() => {
            updateSettings({ modelProvider: ModelProvider.CUSTOM, customBaseUrl: settings.customBaseUrl ?? '' });
            setTestStatus({ state: 'idle', msg: '' });
          }}
          className={`mt-3 w-full text-left p-4 rounded-lg border-2 transition-all ${
            isCustom ? 'border-fluent-primary bg-fluent-primary/5 shadow-fluent' : 'border-gray-200 bg-white hover:border-gray-300'
          }`}
        >
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <p className="font-medium text-gray-800 text-sm">自定义 OpenAI 兼容接口</p>
              <p className="text-xs text-gray-400 mt-1">适用于本地部署模型（Ollama、vLLM）或任何兼容 OpenAI 协议的服务</p>
            </div>
            {isCustom && <Check size={16} className="text-fluent-primary shrink-0" />}
          </div>
        </button>
      </section>

      {/* 应用更新 */}
      <section className="bg-white rounded-xl border border-fluent-border p-6">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h3 className="font-semibold text-gray-800 mb-1 flex items-center gap-2">
              应用更新
              {updateInfo?.hasUpdate && (
                <span className="text-[11px] px-2 py-0.5 bg-amber-100 text-amber-800 rounded font-medium">
                  有新版本
                </span>
              )}
            </h3>
            <p className="text-sm text-gray-500">
              当前版本：
              {LOCAL_VERSION.version ? `v${LOCAL_VERSION.version}` : '未知'}
              {LOCAL_VERSION.commit && (
                <span className="text-gray-400"> · {LOCAL_VERSION.commit}</span>
              )}
            </p>
          </div>
          <button
            onClick={async () => {
              setUpdateBusy(true);
              setUpdateInfo(null);
              try {
                const info = await checkForUpdate();
                setUpdateInfo(info);
              } finally {
                setUpdateBusy(false);
              }
            }}
            disabled={updateBusy}
            className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors flex items-center gap-2 text-sm font-medium disabled:opacity-50 shrink-0"
          >
            {updateBusy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            {updateBusy ? '检查中...' : '检查更新'}
          </button>
        </div>

        {/* 检查结果 */}
        {updateInfo && (
          <div className={`mt-4 p-4 rounded-lg border ${
            updateInfo.error
              ? 'border-amber-200 bg-amber-50'
              : updateInfo.hasUpdate
                ? 'border-amber-200 bg-amber-50'
                : 'border-green-200 bg-green-50'
          }`}>
            {updateInfo.error ? (
              <div className="text-sm text-amber-800">
                <p className="font-medium">{updateInfo.rateLimited ? 'GitHub 接口暂时受限' : '无法自动检测版本'}</p>
                <p className="mt-1">{updateInfo.error}</p>
                <div className="mt-3 flex items-center gap-2 flex-wrap">
                  <button
                    onClick={downloadLatestZip}
                    className="text-xs px-3 py-1.5 bg-fluent-primary text-white rounded hover:bg-fluent-primaryHover transition-colors flex items-center gap-1"
                  >
                    <Download size={13} /> 下载最新版 ZIP
                  </button>
                  <button
                    onClick={openRepoPage}
                    className="text-xs px-3 py-1.5 border border-amber-300 bg-white rounded hover:bg-amber-100 transition-colors"
                  >
                    打开项目主页
                  </button>
                </div>
              </div>
            ) : updateInfo.hasUpdate ? (
              <div>
                <p className="text-sm text-amber-900 font-medium flex items-center gap-1.5">
                  <Sparkles size={15} />
                  发现新版本 {updateInfo.latestCommit}
                  {updateInfo.latestDate && (
                    <span className="font-normal text-amber-700">（{formatCommitDate(updateInfo.latestDate)}）</span>
                  )}
                </p>
                {updateInfo.latestTitle && (
                  <p className="text-xs text-amber-800 mt-1">最新内容：{updateInfo.latestTitle}</p>
                )}

                {updateInfo.changes.length > 0 && (
                  <details className="mt-3">
                    <summary className="text-xs text-amber-800 cursor-pointer select-none">
                      查看最近 {updateInfo.changes.length} 条更新内容
                    </summary>
                    <ul className="mt-2 space-y-1">
                      {updateInfo.changes.map(c => (
                        <li key={c.sha} className="text-[11px] text-amber-800 leading-relaxed">
                          <span className="opacity-70">{c.sha}</span>
                          {' '}{c.title}
                          {c.date && <span className="opacity-60"> · {formatCommitDate(c.date)}</span>}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                <div className="mt-3 flex items-center gap-2 flex-wrap">
                  <button
                    onClick={downloadLatestZip}
                    className="text-xs px-3 py-1.5 bg-fluent-primary text-white rounded hover:bg-fluent-primaryHover transition-colors flex items-center gap-1"
                  >
                    <Download size={13} /> 下载最新版 ZIP
                  </button>
                  <button
                    onClick={openRepoPage}
                    className="text-xs px-3 py-1.5 border border-amber-300 bg-white rounded hover:bg-amber-100 transition-colors flex items-center gap-1"
                  >
                    <ExternalLink size={12} /> 项目主页
                  </button>
                </div>

                <p className="text-[11px] text-amber-800 mt-3 leading-relaxed">
                  <span className="font-medium">推荐方式：</span>
                  双击项目目录下的「<b>更新 AutoGrade Pro.bat</b>」——
                  它会自动拉取新版并按需重装依赖，无需手动解压覆盖。
                  <br />
                  若要手动更新：下载 ZIP 后解压覆盖到项目目录（保留 <code className="bg-amber-100 px-1 rounded">node_modules</code> 更快），
                  然后重新运行「启动 AutoGrade Pro.bat」。
                  <br />
                  <span className="opacity-80">批改结果与设置保存在浏览器本地，更新不会丢失。</span>
                </p>
              </div>
            ) : (
              <div>
                <p className="text-sm text-green-800 font-medium flex items-center gap-1.5">
                  <Check size={15} /> 已是最新版本
                </p>
                {updateInfo.latestDate && (
                  <p className="text-xs text-green-700 mt-1">版本时间：{formatCommitDate(updateInfo.latestDate)}</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* 未检查时的引导 */}
        {!updateInfo && (
          <p className="text-xs text-gray-500 mt-3 leading-relaxed">
            点「检查更新」可对比 GitHub 上的最新版本。
            也可以随时双击项目目录下的「<b>更新 AutoGrade Pro.bat</b>」完成更新（会自动装依赖）。
          </p>
        )}
      </section>

      {/* 保存位置 */}
      <section className="bg-white rounded-xl border border-fluent-border p-6">
        <h3 className="font-semibold text-gray-800 mb-1">结果保存位置</h3>
        <p className="text-sm text-gray-500 mb-4">
          批改结果默认自动保存在浏览器本地。你也可以指定一个电脑上的文件夹，
          每次批改后会把结果额外写成文件放在该文件夹里，方便直接查阅或备份。
        </p>

        {exportDirReady ? (
          <div className="flex items-center justify-between gap-3 p-4 bg-green-50 border border-green-200 rounded-lg flex-wrap">
            <div className="flex items-center gap-2 text-sm text-green-800 min-w-0">
              <FolderCheck size={18} className="shrink-0" />
              <span className="truncate">
                结果同时写入文件夹
                <b className="mx-1">「{exportDirName}」</b>
                <span className="text-green-700/80">（批改后自动生成同名 .json 文件）</span>
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={async () => {
                  setRecoverBusy(true);
                  setRecoverMsg('');
                  try {
                    const r = await recoverFromFolder();
                    if (r.total === 0) {
                      setRecoverMsg('该文件夹中没有找到可恢复的批改结果 JSON 文件');
                    } else {
                      setRecoverMsg(`已从文件夹恢复 ${r.total} 条结果（新增 ${r.added} 条，更新 ${r.updated} 条）`);
                    }
                  } catch (err) {
                    setRecoverMsg(`恢复失败：${err instanceof Error ? err.message : String(err)}`);
                  } finally {
                    setRecoverBusy(false);
                  }
                }}
                disabled={recoverBusy}
                title="从该文件夹中读取自动保存的 JSON 结果，恢复到批改记录列表"
                className="text-xs px-3 py-1.5 border border-green-300 bg-white rounded hover:bg-green-100 transition-colors flex items-center gap-1 disabled:opacity-50"
              >
                {recoverBusy ? <Loader2 size={12} className="animate-spin" /> : <History size={12} />}
                从文件夹恢复
              </button>
              <button
                onClick={async () => { await disableExportDir(); setDirMsg('已取消，改为仅保存在浏览器'); }}
                className="text-xs px-3 py-1.5 border border-green-300 bg-white rounded hover:bg-green-100 transition-colors shrink-0"
              >
                取消该文件夹
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={async () => {
                setDirBusy(true);
                setDirMsg('');
                const ok = await chooseExportDir();
                setDirBusy(false);
                setDirMsg(ok ? '已设置，结果将同时写入该文件夹' : '未选择文件夹');
              }}
              disabled={dirBusy}
              className="px-4 py-2 bg-fluent-primary text-white rounded-lg hover:bg-fluent-primaryHover transition-colors flex items-center gap-2 disabled:opacity-50"
            >
              {dirBusy ? <Loader2 size={15} className="animate-spin" /> : <FolderOpen size={15} />}
              选择保存文件夹
            </button>
            <span className="text-xs text-gray-500">
              首次点击会弹出系统窗口，选择一个文件夹（如 D:\作业记录）并授权写入，之后无需再选。
            </span>
          </div>
        )}

        {dirMsg && <p className="text-xs text-gray-500 mt-2">{dirMsg}</p>}
        {recoverMsg && (
          <p className={`text-xs mt-1 ${recoverMsg.includes('恢复') && !recoverMsg.includes('失败') ? 'text-green-700' : 'text-gray-600'}`}>
            {recoverMsg}
          </p>
        )}

        {!exportDirReady && (
          <p className="text-xs text-gray-500 mt-3 leading-relaxed">
            <span className="font-medium text-gray-600">换电脑后如何找回数据？</span>
            先点击上方「选择保存文件夹」并授权到之前存放 JSON 文件的那个目录，
            然后点「从文件夹恢复」即可把自动保存的结果重新载入批改记录。
          </p>
        )}

        <div className="mt-4 p-3 bg-gray-50 border border-gray-100 rounded-lg text-xs text-gray-600 leading-relaxed">
          <p className="flex items-start gap-1.5">
            <HardDrive size={13} className="mt-0.5 shrink-0 text-gray-400" />
            <span>
              无论是否设置文件夹，浏览器本地存储都会保留一份，所以刷新或关闭页面都不会丢数据。
              设置文件夹只是多一份明文文件备份。
            </span>
          </p>
        </div>
      </section>

      {/* API 配置 */}
      <section className="bg-white rounded-xl border border-fluent-border p-6">
        <h3 className="font-semibold text-gray-800 mb-4">② 配置 API</h3>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">API Key</label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={settings.apiKey}
                onChange={e => updateSettings({ apiKey: e.target.value })}
                placeholder="sk-... 或在环境变量中配置"
                className="w-full p-3 pr-11 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary focus:ring-2 focus:ring-fluent-primary/20 bg-white"
              />
              <button
                onClick={() => setShowKey(!showKey)}
                title={showKey ? '隐藏' : '显示'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-gray-400 hover:text-gray-600"
              >
                {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <p className="text-xs text-gray-500 mt-1.5">
              密钥仅保存在本机浏览器中，不会发送到除所选模型厂商以外的任何地方。建议在各厂商官方控制台申请 Key。
            </p>
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">API Base URL</label>
            <input
              type="text"
              value={settings.customBaseUrl ?? ''}
              onChange={e => updateSettings({ customBaseUrl: e.target.value })}
              placeholder="https://api.example.com/v1"
              disabled={settings.modelProvider === ModelProvider.GEMINI}
              className="w-full p-3 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary focus:ring-2 focus:ring-fluent-primary/20 bg-white disabled:bg-gray-100 disabled:text-gray-500"
            />
            {settings.modelProvider === ModelProvider.GEMINI && (
              <p className="text-xs text-gray-500 mt-1.5">
                Gemini 使用官方接口，无需设置 Base URL。
              </p>
            )}
          </div>

          {/* 模型选择 */}
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">选择模型</label>
            {isCustom ? (
              <input
                type="text"
                value={settings.modelName}
                onChange={e => updateSettings({ modelName: e.target.value })}
                placeholder="输入模型 ID，例如 qwen3.7-plus"
                className="w-full p-3 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary bg-white font-mono text-sm"
              />
            ) : (
              <>
                <select
                  value={isCustomModelSelected ? '__other__' : settings.modelName}
                  onChange={e => {
                    if (e.target.value === '__other__') {
                      setShowManualModel(true);
                      return;
                    }
                    handleModelChange(e.target.value);
                  }}
                  className="w-full p-3 border border-gray-300 rounded-lg bg-white outline-none focus:border-fluent-primary"
                >
                  {currentProvider?.models.map(m => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                  <option value="__other__">其他…（手动输入模型名称）</option>
                </select>

                {/* 手动输入模型 ID */}
                {showManualModel && (
                  <div className="mt-2 animate-fade-in">
                    <input
                      type="text"
                      value={manualModel}
                      onChange={e => setManualModel(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && manualModel.trim()) {
                          updateSettings({ modelName: manualModel.trim() });
                          setShowManualModel(false);
                        }
                      }}
                      placeholder={`输入 ${currentProvider?.label ?? ''} 的模型 ID，例如 ${
                        currentProvider?.provider === ModelProvider.SILICONFLOW
                          ? 'Qwen/Qwen3-235B-A22B-Thinking'
                          : '模型名称'
                      }`}
                      className="w-full px-3 py-2 border border-fluent-primary rounded-lg outline-none focus:ring-2 focus:ring-fluent-primary/20 text-sm font-mono"
                    />
                    <div className="flex items-center gap-2 mt-2">
                      <button
                        onClick={() => {
                          if (!manualModel.trim()) return;
                          updateSettings({ modelName: manualModel.trim() });
                          setShowManualModel(false);
                          setManualModel('');
                        }}
                        disabled={!manualModel.trim()}
                        className="text-xs px-3 py-1.5 bg-fluent-primary text-white rounded hover:bg-fluent-primaryHover disabled:opacity-40"
                      >
                        使用该模型
                      </button>
                      <button
                        onClick={() => { setShowManualModel(false); setManualModel(''); }}
                        className="text-xs px-3 py-1.5 border border-gray-300 rounded hover:bg-gray-50"
                      >
                        取消
                      </button>
                      {currentProvider?.provider === ModelProvider.SILICONFLOW && (
                        <a
                          href="https://cloud.siliconflow.cn/models"
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-fluent-primary hover:underline flex items-center gap-1"
                        >
                          <ExternalLink size={11} /> 查看硅基流动模型列表
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {/* 当前生效模型（不在预置列表中时提示） */}
                {isCustomModelSelected && !showManualModel && (
                  <p className="text-xs text-gray-500 mt-2 flex items-center gap-1.5">
                    <span>当前使用自定义模型：</span>
                    <code className="bg-gray-100 px-1.5 py-0.5 rounded font-mono text-[11px]">{settings.modelName}</code>
                    <button
                      onClick={() => setShowManualModel(true)}
                      className="text-fluent-primary hover:underline"
                    >
                      更换
                    </button>
                  </p>
                )}
              </>
            )}

            {/* 提示：模型列表可能滞后 */}
            {!isCustom && currentProvider?.tips && (
              <p className="text-xs text-gray-500 mt-2">
                厂商发布新模型后列表可能未及时更新，可选「其他…」手动输入模型 ID 立即使用。
              </p>
            )}
          </div>

          {/* 高级参数 */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-gray-100">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">温度 Temperature</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max="2"
                value={settings.temperature ?? 0.2}
                onChange={e => updateSettings({ temperature: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary text-sm"
              />
              <p className="text-[11px] text-gray-400 mt-1">评分建议用低值（0.1-0.3）保证稳定</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">最大输出 Tokens</label>
              <input
                type="number"
                step="512"
                min="512"
                value={settings.maxTokens ?? 8192}
                onChange={e => updateSettings({ maxTokens: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">超时（秒）</label>
              <input
                type="number"
                step="30"
                min="30"
                value={Math.round((settings.timeoutMs ?? 180000) / 1000)}
                onChange={e => updateSettings({ timeoutMs: Number(e.target.value) * 1000 })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary text-sm"
              />
            </div>
          </div>

          {/* 测试 */}
          <div className="pt-3 border-t border-gray-100">
            <div className="flex items-center gap-3 flex-wrap">
              <button
                onClick={testConnection}
                disabled={testStatus.state === 'testing'}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium hover:bg-gray-50 transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                {testStatus.state === 'testing' ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
                测试连接
              </button>
              {testStatus.state === 'ok' && (
                <span className="flex items-center gap-1.5 text-sm text-green-600">
                  <Check size={15} /> {testStatus.msg}
                </span>
              )}
              {testStatus.state === 'fail' && (
                <span className="flex items-center gap-1.5 text-sm text-red-600 max-w-xl">
                  <X size={15} className="shrink-0" /> {testStatus.msg}
                </span>
              )}
            </div>
          </div>
        </div>

        {currentProvider?.tips && (
          <div className="mt-4 p-3 bg-amber-50/60 border border-amber-100 rounded-lg text-xs text-amber-900 leading-relaxed">
            {currentProvider.tips}
          </div>
        )}
      </section>

      {/* 文档链接 */}
      <section className="bg-white rounded-xl border border-fluent-border p-6">
        <h3 className="font-semibold text-gray-800 mb-3">各厂商接入文档</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {providerConfigs.map(cfg => (
            <a
              key={cfg.provider}
              href={cfg.docUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between gap-2 px-3 py-2 border border-gray-200 rounded-lg hover:border-fluent-primary hover:bg-fluent-primary/5 transition-colors text-sm"
            >
              <span className="text-gray-700">{cfg.label}</span>
              <ExternalLink size={14} className="text-gray-400 shrink-0" />
            </a>
          ))}
        </div>
        <p className="text-xs text-gray-500 mt-3 leading-relaxed">
          各厂商的 API Key 需在其官方控制台单独申请。多数国内厂商提供 OpenAI 兼容模式，
          只需注意 Base URL 末尾是否为 <code className="bg-gray-100 px-1 rounded">/v1</code> 或
          <code className="bg-gray-100 px-1 rounded">/compatible-mode/v1</code>。
        </p>
      </section>
    </div>
  );
};

export default SettingsView;

