import React from 'react';
import { useGrading } from '../App';
import { Play, RefreshCw, AlertTriangle, TrendingUp, AlertCircle, Lightbulb, BarChart3, History } from 'lucide-react';
import { FileStatus, KnowledgePoint } from '../types';
import { getFinalScore } from '../services/gradingUtils';

const parseScore = (scoreStr: string | undefined): number | null => {
  if (!scoreStr) return null;
  const match = scoreStr.match(/(\d+(\.\d+)?)/);
  return match ? parseFloat(match[0]) : null;
};

const SimpleBarChart = ({ data }: { data: { name: string; count: number; color: string }[] }) => {
  const max = Math.max(...data.map(d => d.count), 1);
  return (
    <div className="w-full h-full flex items-end justify-between gap-2 pt-8 pb-2 px-4 select-none">
      {data.map((d, i) => (
        <div key={i} className="flex flex-col items-center flex-1 h-full justify-end group relative">
          <div
            className="w-full max-w-[40px] rounded-t-md transition-all duration-500 ease-out relative group-hover:brightness-95 cursor-default"
            style={{ height: `${(d.count / max) * 85}%`, backgroundColor: d.color, minHeight: d.count > 0 ? '4px' : '0' }}
          >
            {d.count > 0 && (
              <span className="absolute -top-6 left-1/2 transform -translate-x-1/2 text-xs font-bold text-gray-600">
                {d.count}
              </span>
            )}
          </div>
          <span className="text-[10px] sm:text-xs text-gray-500 mt-2 font-medium">{d.name}</span>
        </div>
      ))}
    </div>
  );
};

const Dashboard: React.FC = () => {
  const { files, startBatchGrading, isGrading, currentGradingFile, settings, restoredFromStorage, storageAvailable } = useGrading();

  const completed = files.filter(f => f.status === FileStatus.COMPLETED);
  const pending = files.filter(f => f.status === FileStatus.PENDING);
  const errored = files.filter(f => f.status === FileStatus.ERROR);
  const needsReview = completed.filter(f => (f.result?.confidence ?? 100) < 70);

  // 分数一律以教师修正后的值为准（未修正则回落到模型最终结果）
  const numericScores = completed
    .map(f => getFinalScore(f.result))
    .filter((s): s is number => typeof s === 'number');

  const avgScore = numericScores.length
    ? numericScores.reduce((s, v) => s + v, 0) / numericScores.length
    : 0;

  const passRate = numericScores.length
    ? (numericScores.filter(s => s >= 60).length / numericScores.length) * 100
    : 0;

  const distributionData = [
    { name: '<60', count: numericScores.filter(s => s < 60).length, color: '#ef4444' },
    { name: '60-69', count: numericScores.filter(s => s >= 60 && s < 70).length, color: '#f97316' },
    { name: '70-79', count: numericScores.filter(s => s >= 70 && s < 80).length, color: '#eab308' },
    { name: '80-89', count: numericScores.filter(s => s >= 80 && s < 90).length, color: '#3b82f6' },
    { name: '90+', count: numericScores.filter(s => s >= 90).length, color: '#22c55e' },
  ];

  // 薄弱知识点汇总
  const allKnowledgePoints: KnowledgePoint[] = [];
  completed.forEach(f => {
    if (f.result && f.result.knowledgePoints) {
      allKnowledgePoints.push(...f.result.knowledgePoints);
    }
  });

  const weakPointMap = new Map<string, { name: string; count: number; avgMastery: number }>();
  allKnowledgePoints
    .filter(k => k.isWeak)
    .forEach(k => {
      const cur = weakPointMap.get(k.name) ?? { name: k.name, count: 0, avgMastery: 0 };
      cur.count += 1;
      cur.avgMastery += k.mastery;
      weakPointMap.set(k.name, cur);
    });

  const weakPointList = Array.from(weakPointMap.values())
    .map(p => ({ ...p, avgMastery: Math.round(p.avgMastery / p.count) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const hasApiKey = !!settings.apiKey?.trim();

  return (
    <div className="p-8 max-w-[1400px] mx-auto space-y-6 animate-fade-in">
      <div>
        <h2 className="text-2xl font-bold text-fluent-text">仪表盘</h2>
        <p className="text-sm text-gray-500 mt-1">批改进度、成绩分布与班级共性问题分析。</p>
      </div>

      {/* 统计卡片 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-xl border border-fluent-border">
          <h3 className="text-gray-500 font-medium text-xs mb-1">文件总数</h3>
          <p className="text-3xl font-bold text-fluent-text">{files.length}</p>
        </div>
        <div className="bg-white p-5 rounded-xl border border-fluent-border">
          <h3 className="text-gray-500 font-medium text-xs mb-1">已完成</h3>
          <p className="text-3xl font-bold text-green-600">{completed.length}</p>
        </div>
        <div className="bg-white p-5 rounded-xl border border-fluent-border">
          <h3 className="text-gray-500 font-medium text-xs mb-1">平均分</h3>
          <p className="text-3xl font-bold text-fluent-primary">
            {numericScores.length ? avgScore.toFixed(1) : '—'}
          </p>
          {numericScores.length > 0 && (
            <p className="text-xs text-gray-400 mt-1">及格率 {passRate.toFixed(0)}%</p>
          )}
        </div>
        <div className="bg-white p-5 rounded-xl border border-fluent-border">
          <h3 className="text-gray-500 font-medium text-xs mb-1">待处理</h3>
          <p className="text-3xl font-bold text-orange-500">{pending.length + errored.length}</p>
          {needsReview.length > 0 && (
            <p className="text-xs text-amber-600 mt-1">{needsReview.length} 份待复核</p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* 批改入口 */}
        <div className="lg:col-span-2 bg-gradient-to-br from-fluent-primary to-blue-600 rounded-xl p-8 text-white shadow-lg relative overflow-hidden flex flex-col justify-center min-h-[240px]">
          <div className="absolute top-0 right-0 opacity-10 transform translate-x-10 -translate-y-10">
            <RefreshCw size={200} />
          </div>
          <h2 className="text-2xl font-bold mb-2 relative z-10">准备好开始了吗？</h2>
          <p className="opacity-90 mb-6 max-w-lg relative z-10 text-sm leading-relaxed">
            将按当前评分标准逐份批改。开启复核时，模型会自查漏判与误判后再给出最终结果。
          </p>
          {!hasApiKey && (
            <div className="mb-4 bg-white/15 border border-white/25 rounded-lg px-4 py-2.5 text-sm relative z-10 flex items-center gap-2">
              <AlertCircle size={16} className="shrink-0" />
              尚未配置 API Key，请先到「系统设置」中选择服务商并填写。
            </div>
          )}
          {currentGradingFile && (
            <p className="mb-3 text-sm opacity-90 relative z-10">正在批改：{currentGradingFile}</p>
          )}
          <div className="relative z-10">
            <button
              onClick={startBatchGrading}
              disabled={isGrading || pending.length === 0 || !hasApiKey}
              className={`px-6 py-3 rounded-lg font-semibold shadow-md flex items-center gap-2 transition-all ${
                isGrading || pending.length === 0 || !hasApiKey
                  ? 'bg-white/20 cursor-not-allowed text-gray-200'
                  : 'bg-white text-fluent-primary hover:bg-gray-50'
              }`}
            >
              {isGrading ? <RefreshCw className="animate-spin" size={20} /> : <Play size={20} fill="currentColor" />}
              {isGrading ? '正在批改中...' : `开始批量批改${pending.length ? ` (${pending.length})` : ''}`}
            </button>
          </div>
        </div>

        {/* 分数分布 */}
        <div className="bg-white p-5 rounded-xl border border-fluent-border flex flex-col min-h-[240px]">
          <h3 className="text-gray-700 font-bold mb-4 flex items-center gap-1.5">
            <BarChart3 size={16} className="text-fluent-primary" /> 分数分布
          </h3>
          {numericScores.length > 0 ? (
            <div className="flex-1 w-full h-full min-h-[160px]">
              <SimpleBarChart data={distributionData} />
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-gray-400">
              <p className="text-sm">暂无数字评分数据</p>
            </div>
          )}
        </div>
      </div>

      {/* 薄弱知识点分析 */}
      {weakPointList.length > 0 && (
        <section className="bg-white rounded-xl border border-fluent-border p-6">
          <h3 className="text-gray-700 font-bold mb-1 flex items-center gap-1.5">
            <TrendingUp size={16} className="text-amber-500" /> 班级薄弱知识点
          </h3>
          <p className="text-xs text-gray-500 mb-4">
            以下知识点在多份作业中被标记为薄弱，建议在下一次课堂上集中讲评。
          </p>
          <div className="space-y-2.5">
            {weakPointList.map(p => (
              <div key={p.name} className="flex items-center gap-3">
                <span className="text-sm font-medium text-gray-700 w-40 shrink-0 truncate">{p.name}</span>
                <div className="flex-1 h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-400 to-red-400 rounded-full"
                    style={{ width: `${Math.max(4, 100 - p.avgMastery)}%` }}
                  />
                </div>
                <span className="text-xs text-gray-500 w-24 shrink-0 text-right">
                  {p.count} 份 · 均分 {p.avgMastery}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 历史结果恢复提示 */}
      {restoredFromStorage && files.length > 0 && (
        <div className="flex items-start gap-2 bg-blue-50 border border-blue-200 text-blue-800 px-4 py-3 rounded-lg text-sm">
          <History size={16} className="mt-0.5 shrink-0" />
          <span>
            已从本机恢复 {files.length} 条历史作业与批改结果（{completed.length} 条已完成）。
            这些记录会自动保存，随时可以继续批改或导出成绩单。
          </span>
        </div>
      )}

      {/* 提示 */}
      {errored.length > 0 && (
        <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            有 {errored.length} 份作业批改失败。可在「批改结果」页查看具体错误原因并点击重新批改。
            常见原因：API Key 余额不足、模型不支持图片、模型 ID 已下线。
          </span>
        </div>
      )}

      {needsReview.length > 0 && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-lg text-sm">
          <Lightbulb size={16} className="mt-0.5 shrink-0" />
          <span>
            有 {needsReview.length} 份作业的评分置信度低于 70 分（可能因作答模糊或字迹难辨）。
            建议教师打开详情对照学生原件核对，并在确认后点击「教师已确认」标记。
          </span>
        </div>
      )}
    </div>
  );
};

export default Dashboard;

