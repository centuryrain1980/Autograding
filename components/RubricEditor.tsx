import React from 'react';
import { useGrading } from '../App';
import { Plus, Trash2, Save, Lightbulb, AlertCircle, Scale, ChevronUp, ChevronDown } from 'lucide-react';
import { RubricDimension } from '../types';

/** 生成唯一 id */
const genId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const RubricEditor: React.FC = () => {
  const { rubric, setRubric, dimensions, setDimensions, referenceAnswer, setReferenceAnswer, batchConfig, updateBatchConfig } = useGrading();

  const totalWeight = dimensions.reduce((s, d) => s + (Number(d.weight) || 0), 0);
  const weightMismatch = Math.abs(totalWeight - 100) > 0.01;

  const updateDimension = (id: string, patch: Partial<RubricDimension>) => {
    setDimensions(dimensions.map(d => (d.id === id ? { ...d, ...patch } : d)));
  };

  const addDimension = () => {
    setDimensions([
      ...dimensions,
      { id: genId(), name: '', weight: 0, maxScore: 10, criteria: '' },
    ]);
  };

  const removeDimension = (id: string) => {
    setDimensions(dimensions.filter(d => d.id !== id));
  };

  const moveDimension = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= dimensions.length) return;
    const next = [...dimensions];
    [next[index], next[target]] = [next[target], next[index]];
    setDimensions(next);
  };

  /** 按权重自动分配各维度满分 */
  const distributeMaxScores = () => {
    if (dimensions.length === 0) return;
    const total = dimensions.reduce((s, d) => s + (Number(d.weight) || 0), 0);
    if (total <= 0) return;
    let assigned = 0;
    setDimensions(
      dimensions.map((d, i) => {
        if (i === dimensions.length - 1) {
          const rest = Math.max(0, 100 - assigned);
          return { ...d, maxScore: rest };
        }
        const val = Math.round((d.weight / total) * 100);
        assigned += val;
        return { ...d, maxScore: val };
      }),
    );
  };

  return (
    <div className="p-8 max-w-5xl mx-auto space-y-6 animate-fade-in">
      <div>
        <h2 className="text-2xl font-bold text-fluent-text">评分标准设置</h2>
        <p className="text-sm text-gray-500 mt-1">
          结构化评分维度能让 AI 逐项打分、自动折算总分，比单纯的一段文字描述更稳定、更全面。
        </p>
      </div>

      {/* 参考答案 */}
      <section className="bg-white rounded-xl border border-fluent-border p-6">
        <div className="flex items-center gap-2 mb-1">
          <Lightbulb size={18} className="text-amber-500" />
          <h3 className="font-semibold text-gray-800">参考答案 / 评分要点</h3>
          <span className="text-xs text-gray-400">（强烈建议填写，准确性提升最明显）</span>
        </div>
        <p className="text-sm text-gray-500 mb-3">
          填入标准答案、关键步骤或得分点。AI 会据此判断学生作答对错，而不是仅凭自身知识判断——这是减少误判最有效的手段。
        </p>
        <textarea
          value={referenceAnswer}
          onChange={e => setReferenceAnswer(e.target.value)}
          placeholder={`示例：\n第1题：解 x²-5x+6=0，得 (x-2)(x-3)=0，所以 x=2 或 x=3。\n第2题：需包含「光合作用」和「叶绿体」两个要点。`}
          className="w-full h-40 p-4 border border-gray-200 rounded-lg font-mono text-sm leading-relaxed outline-none focus:border-fluent-primary resize-y"
        />
      </section>

      {/* 结构化维度 */}
      <section className="bg-white rounded-xl border border-fluent-border">
        <div className="px-6 py-4 border-b border-fluent-border flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2">
            <Scale size={18} className="text-fluent-primary" />
            <h3 className="font-semibold text-gray-800">结构化评分维度</h3>
            <span className={`text-xs px-2 py-0.5 rounded-full ${
              weightMismatch ? 'bg-amber-50 text-amber-700' : 'bg-green-50 text-green-600'
            }`}>
              权重合计 {totalWeight.toFixed(0)}%
            </span>
          </div>
          <div className="flex gap-2">
            <button
              onClick={distributeMaxScores}
              disabled={dimensions.length === 0}
              className="text-sm px-3 py-1.5 border border-gray-300 rounded-md hover:bg-gray-50 transition-colors disabled:opacity-40"
            >
              按权重分配满分
            </button>
            <button
              onClick={addDimension}
              className="text-sm px-3 py-1.5 bg-fluent-primary text-white rounded-md hover:bg-fluent-primaryHover transition-colors flex items-center gap-1"
            >
              <Plus size={14} /> 添加维度
            </button>
          </div>
        </div>

        {weightMismatch && (
          <div className="mx-6 mt-4 flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 px-4 py-2.5 rounded-lg text-sm">
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <span>各维度权重合计应为 100%。当前为 {totalWeight.toFixed(0)}%，AI 会按比例折算总分，但建议调整以获得更精确的分数。</span>
          </div>
        )}

        {dimensions.length === 0 ? (
          <div className="p-10 text-center text-gray-400 text-sm">
            尚未配置评分维度。点击「添加维度」开始，或直接使用下方的文字评分标准。
          </div>
        ) : (
          <div className="p-6 space-y-3">
            {dimensions.map((dim, index) => (
              <div key={dim.id} className="border border-gray-200 rounded-lg p-4 bg-gray-50/50">
                <div className="flex items-center gap-3 mb-3">
                  <span className="w-6 h-6 rounded bg-fluent-primary/10 text-fluent-primary text-xs font-bold flex items-center justify-center shrink-0">
                    {index + 1}
                  </span>
                  <input
                    value={dim.name}
                    onChange={e => updateDimension(dim.id, { name: e.target.value })}
                    placeholder="维度名称，如「准确性」"
                    className="flex-1 font-medium px-3 py-1.5 border border-gray-300 rounded-md bg-white outline-none focus:border-fluent-primary"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-gray-500">权重</span>
                      <input
                        type="number"
                        value={dim.weight}
                        min={0}
                        max={100}
                        onChange={e => updateDimension(dim.id, { weight: Number(e.target.value) })}
                        className="w-16 px-2 py-1.5 border border-gray-300 rounded-md bg-white text-sm outline-none focus:border-fluent-primary"
                      />
                      <span className="text-xs text-gray-500">%</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-gray-500">满分</span>
                      <input
                        type="number"
                        value={dim.maxScore}
                        min={0}
                        onChange={e => updateDimension(dim.id, { maxScore: Number(e.target.value) })}
                        className="w-16 px-2 py-1.5 border border-gray-300 rounded-md bg-white text-sm outline-none focus:border-fluent-primary"
                      />
                    </div>
                    <button onClick={() => moveDimension(index, -1)} title="上移" className="p-1 text-gray-400 hover:text-fluent-primary">
                      <ChevronUp size={16} />
                    </button>
                    <button onClick={() => moveDimension(index, 1)} title="下移" className="p-1 text-gray-400 hover:text-fluent-primary">
                      <ChevronDown size={16} />
                    </button>
                    <button onClick={() => removeDimension(dim.id)} title="删除" className="p-1 text-gray-400 hover:text-red-500">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
                <textarea
                  value={dim.criteria ?? ''}
                  onChange={e => updateDimension(dim.id, { criteria: e.target.value })}
                  placeholder="评判要点：这个维度具体看什么？例如「答案是否正确、计算有无失误、推理步骤是否成立」"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md bg-white text-sm outline-none focus:border-fluent-primary resize-y min-h-[60px]"
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 文字评分标准 */}
      <section className="bg-white rounded-xl border border-fluent-border p-6">
        <h3 className="font-semibold text-gray-800 mb-1">题目与作答要求</h3>
        <p className="text-sm text-gray-500 mb-3">
          描述本次作业的题目内容与作答要求。AI 会据此判断学生"答的是不是这道题"。
        </p>
        <textarea
          value={rubric}
          onChange={e => setRubric(e.target.value)}
          placeholder={`示例：\n请完成下列三题：\n1. 解方程 x²-5x+6=0\n2. 简述光合作用的过程\n3. 阅读材料并回答问题`}
          className="w-full h-44 p-4 border border-gray-200 rounded-lg font-mono text-sm leading-relaxed outline-none focus:border-fluent-primary resize-y"
        />
      </section>

      {/* 批改进选项 */}
      <section className="bg-white rounded-xl border border-fluent-border p-6">
        <h3 className="font-semibold text-gray-800 mb-1">批改进选项</h3>
        <p className="text-sm text-gray-500 mb-4">
          开启复核后，AI 会在评分完成后自查一遍漏判与误判，再给出最终结果。
        </p>

        <label className="flex items-start gap-3 p-4 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors cursor-pointer">
          <input
            type="checkbox"
            checked={batchConfig.enableReview}
            onChange={e => updateBatchConfig({ enableReview: e.target.checked })}
            className="mt-0.5 text-fluent-primary w-4 h-4"
          />
          <div className="flex-1">
            <p className="font-medium text-gray-800 text-sm">启用第二阶段复核</p>
            <p className="text-xs text-gray-500 mt-0.5">
              复核会让模型重新审视自己的打分，重点找出漏判、误判和依据不足之处。代价是消耗约 2 倍的 API 额度。
            </p>
          </div>
        </label>

        {batchConfig.enableReview && (
          <div className="mt-3 pl-7 animate-fade-in">
            <label className="block text-sm font-medium text-gray-700 mb-1.5">复核使用的模型</label>
            <select
              value={batchConfig.reviewModel ?? ''}
              onChange={e => updateBatchConfig({ reviewModel: e.target.value })}
              className="w-full max-w-md px-3 py-2 border border-gray-300 rounded-lg bg-white text-sm outline-none focus:border-fluent-primary"
            >
              <option value="">沿用主模型</option>
              <option value="__gemini_pro__">使用 Gemini Pro 复核（交叉验证，质量最高）</option>
            </select>
            <p className="text-xs text-gray-500 mt-1.5">
              留空表示用同一个模型复核（速度快、成本低）。若已在设置中配置了 Gemini，可选择交叉验证以减少单模型偏差。
            </p>
          </div>
        )}
      </section>
    </div>
  );
};

export default RubricEditor;
