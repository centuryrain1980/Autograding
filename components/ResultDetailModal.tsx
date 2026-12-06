import React, { useState } from 'react';
import { useGrading } from '../App';
import { X, Check, AlertTriangle, Lightbulb, Target, BookOpen, MessageSquareQuote, Save, Pencil, RotateCcw, History } from 'lucide-react';
import { HomeworkFile, RevisionEntry } from '../types';
import { getFinalScore, getFinalScoreText, getFinalMaxScore, getFinalDimensions, isDimensionModified, formatNumber } from '../services/gradingUtils';

interface Props {
  file: HomeworkFile;
  onClose: () => void;
}

const ResultDetailModal: React.FC<Props> = ({ file, onClose }) => {
  const { updateResult } = useGrading();
  // 评语编辑与批注编辑分开，避免两个区域互相影响
  const [editingSummary, setEditingSummary] = useState(false);
  const [editingComment, setEditingComment] = useState(false);
  const [draftSummary, setDraftSummary] = useState(file.result?.summary ?? '');
  const [draftComment, setDraftComment] = useState(file.result?.teacherComment ?? '');

  // 评分编辑
  const [editingScore, setEditingScore] = useState(false);
  const [draftScore, setDraftScore] = useState<string>('');
  const [draftMaxScore, setDraftMaxScore] = useState<string>('');
  const [draftDimScores, setDraftDimScores] = useState<Record<string, string>>({});
  const [draftVerdict, setDraftVerdict] = useState<string>('');
  const [draftSuggestions, setDraftSuggestions] = useState<string>('');
  const [revisionReason, setRevisionReason] = useState<string>('');
  const [revisionLog, setRevisionLog] = useState<RevisionEntry[]>([]);

  if (!file.result) return null;
  const { result } = file;

  const lowConfidence = typeof result.confidence === 'number' && result.confidence < 70;
  const hasRevision =
    typeof result.teacherScore === 'number' ||
    !!result.teacherVerdict?.trim() ||
    !!result.teacherSuggestions?.trim() ||
    (!!result.teacherDimensionScores && Object.keys(result.teacherDimensionScores).length > 0);

  const saveSummaryEdit = () => {
    updateResult(file.id, { summary: draftSummary });
    setEditingSummary(false);
  };

  const saveCommentEdit = () => {
    updateResult(file.id, {
      teacherComment: draftComment,
      teacherConfirmed: true,
    });
    setEditingComment(false);
  };

  /** 开始编辑评分：把当前有效值填入草稿 */
  const startScoreEdit = () => {
    const r = file.result;
    if (!r) return;
    const finalScore = getFinalScore(r);
    const finalMax = getFinalMaxScore(r);
    setDraftScore(finalScore !== undefined ? String(finalScore) : '');
    setDraftMaxScore(finalMax !== undefined ? String(finalMax) : '100');
    setDraftDimScores(
      getFinalDimensions(r).reduce((acc, d) => {
        acc[d.name] = d.score ?? '';
        return acc;
      }, {} as Record<string, string>),
    );
    setDraftVerdict(r.teacherVerdict ?? r.verdict ?? '');
    setDraftSuggestions(r.teacherSuggestions ?? r.suggestions ?? '');
    setRevisionReason('');
    setEditingScore(true);
  };

  /** 保存教师修正 */
  const saveScoreEdit = () => {
    const r = file.result;
    if (!r) return;

    const log: RevisionEntry[] = [];
    const now = new Date().toISOString();

    // 1) 总分
    const teacherScore = draftScore.trim() === '' ? undefined : Number(draftScore);
    const teacherMaxScore = draftMaxScore.trim() === '' ? undefined : Number(draftMaxScore);
    const origScore = getFinalScore(r);
    const origMax = getFinalMaxScore(r);

    if (teacherScore !== undefined && Number.isFinite(teacherScore)) {
      if (teacherScore !== origScore) {
        log.push({
          time: now,
          field: '总分',
          from: origScore !== undefined ? String(origScore) : '-',
          to: String(teacherScore),
          reason: revisionReason.trim() || undefined,
        });
      }
    }

    // 2) 各维度得分
    const teacherDimensionScores: Record<string, number> = { ...(r.teacherDimensionScores ?? {}) };
    (r.details ?? []).forEach(d => {
      const raw = draftDimScores[d.name];
      if (raw === undefined || raw.trim() === '') return;
      const val = Number(raw);
      if (!Number.isFinite(val)) return;
      const orig = parseFloat(String(d.score ?? '').match(/(\d+(\.\d+)?)/)?.[1] ?? '');
      if (!Number.isFinite(orig) || orig !== val) {
        teacherDimensionScores[d.name] = val;
        log.push({
          time: now,
          field: d.name,
          from: d.score ?? '-',
          to: String(val),
          reason: revisionReason.trim() || undefined,
        });
      }
    });

    // 3) 总体评价
    const nv = draftVerdict.trim();
    if (nv && nv !== (r.teacherVerdict ?? r.verdict ?? '')) {
      log.push({
        time: now,
        field: '总体评价',
        from: (r.teacherVerdict ?? r.verdict ?? '').slice(0, 30) || '-',
        to: nv.slice(0, 30),
        reason: revisionReason.trim() || undefined,
      });
    }

    // 4) 完善建议
    const ns = draftSuggestions.trim();
    if (ns && ns !== (r.teacherSuggestions ?? r.suggestions ?? '')) {
      log.push({
        time: now,
        field: '完善建议',
        from: (r.teacherSuggestions ?? r.suggestions ?? '').slice(0, 30) || '-',
        to: ns.slice(0, 30),
        reason: revisionReason.trim() || undefined,
      });
    }

    updateResult(file.id, {
      teacherScore,
      teacherMaxScore,
      teacherDimensionScores,
      teacherVerdict: nv || undefined,
      teacherSuggestions: ns || undefined,
      revisionLog: [...(r.revisionLog ?? []), ...log],
      teacherConfirmed: true,
    });

    setEditingScore(false);
  };

  /** 撤销全部教师修正，回到模型原始结果 */
  const revertScoreEdit = () => {
    updateResult(file.id, {
      teacherScore: undefined,
      teacherMaxScore: undefined,
      teacherDimensionScores: undefined,
      teacherDimensionFeedback: undefined,
      teacherVerdict: undefined,
      teacherSuggestions: undefined,
      revisionLog: [],
    });
    setEditingScore(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-fade-in">
      <div className="bg-white w-full max-w-5xl max-h-[90vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-scale-in">
        {/* 头部 */}
        <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-start bg-gray-50">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-gray-800 truncate">{file.name}</h3>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-sm text-gray-500">
              <span>
                总分：
                <b className="text-fluent-primary text-base">{result.score}</b>
                {result.maxScore && result.maxScore !== '100' ? ` / ${result.maxScore}` : ''}
              </span>
              {result.gradeLevel && (
                <span className="px-2 py-0.5 bg-fluent-primary/10 text-fluent-primary rounded-full text-xs font-medium">
                  {result.gradeLevel}
                </span>
              )}
              {typeof result.confidence === 'number' && (
                <span className={`text-xs ${lowConfidence ? 'text-amber-600 font-medium' : 'text-gray-400'}`}>
                  置信度 {result.confidence}
                  {lowConfidence && ' · 建议人工复核'}
                </span>
              )}
              {result.reviewed && (
                <span className="text-xs text-purple-600">✓ 已复核</span>
              )}
              {result.teacherConfirmed && (
                <span className="text-xs text-green-600">✓ 教师已确认</span>
              )}
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-gray-200 rounded-full transition-colors text-gray-500 shrink-0">
            <X size={22} />
          </button>
        </div>

        {/* 内容 */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">

          {lowConfidence && (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-lg text-sm">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span>模型本次评分置信度较低（可能作答模糊、字迹难辨或内容超出评分范围），建议教师对照学生原件人工核对后再确认。</span>
            </div>
          )}

          {/* 教师评分修改 */}
          <section className="bg-white border border-fluent-border rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-fluent-border bg-gray-50 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <Pencil size={15} className={hasRevision ? 'text-amber-600' : 'text-fluent-primary'} />
                <span className="font-semibold text-gray-800 text-sm">教师评分</span>
                {hasRevision && (
                  <span className="text-[11px] px-2 py-0.5 bg-amber-50 text-amber-700 rounded">
                    已修正（导出与统计以此为准）
                  </span>
                )}
                {!hasRevision && (
                  <span className="text-[11px] text-gray-400">当前显示模型最终核对结果</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {editingScore ? (
                  <>
                    <button
                      onClick={saveScoreEdit}
                      className="text-xs px-3 py-1.5 bg-green-600 text-white rounded hover:bg-green-700 flex items-center gap-1"
                    >
                      <Save size={13} /> 保存修正
                    </button>
                    <button
                      onClick={() => setEditingScore(false)}
                      className="text-xs px-3 py-1.5 border border-gray-300 rounded hover:bg-gray-50"
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={startScoreEdit}
                      className="text-xs px-3 py-1.5 border border-gray-300 rounded hover:bg-fluent-primary hover:text-fluent-primary transition-colors flex items-center gap-1"
                    >
                      <Pencil size={13} /> 修改评分
                    </button>
                    {hasRevision && (
                      <button
                        onClick={revertScoreEdit}
                        title="撤销全部修正，恢复模型原始结果"
                        className="text-xs px-3 py-1.5 border border-amber-300 text-amber-700 rounded hover:bg-amber-50 transition-colors flex items-center gap-1"
                      >
                        <RotateCcw size={13} /> 撤销修正
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {editingScore ? (
              <div className="p-4 space-y-4 animate-fade-in">
                {/* 总分 */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1.5">总分</label>
                    <input
                      type="number"
                      step="0.5"
                      value={draftScore}
                      onChange={e => setDraftScore(e.target.value)}
                      placeholder="留空表示沿用模型分数"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1.5">满分</label>
                    <input
                      type="number"
                      step="1"
                      value={draftMaxScore}
                      onChange={e => setDraftMaxScore(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary text-sm"
                    />
                  </div>
                </div>

                {/* 各维度得分 */}
                {(result.details ?? []).length > 0 && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1.5">各维度得分</label>
                    <div className="space-y-2">
                      {(result.details ?? []).map(d => {
                        const orig = parseFloat(String(d.score ?? '').match(/(\d+(\.\d+)?)/)?.[1] ?? '');
                        const cur = draftDimScores[d.name] ?? '';
                        const changed = cur.trim() !== '' && Number(cur) !== orig;
                        return (
                          <div key={d.name} className="flex items-center gap-2">
                            <span className="text-sm text-gray-700 w-32 shrink-0 truncate" title={d.name}>{d.name}</span>
                            <input
                              type="number"
                              step="0.5"
                              value={cur}
                              onChange={e => setDraftDimScores(prev => ({ ...prev, [d.name]: e.target.value }))}
                              className={`w-24 px-2.5 py-1.5 border rounded-lg outline-none text-sm ${
                                changed ? 'border-amber-400 bg-amber-50' : 'border-gray-300'
                              }`}
                            />
                            <span className="text-xs text-gray-400">/ {d.maxScore ?? '-'}</span>
                            {changed && (
                              <span className="text-[11px] text-amber-700">
                                模型原分 {d.score || '-'}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 总体评价 */}
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">总体评价</label>
                  <textarea
                    value={draftVerdict}
                    onChange={e => setDraftVerdict(e.target.value)}
                    placeholder="留空表示沿用模型的总体评价"
                    className="w-full h-24 px-3 py-2 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary text-sm resize-y"
                  />
                </div>

                {/* 完善建议 */}
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">完善建议</label>
                  <textarea
                    value={draftSuggestions}
                    onChange={e => setDraftSuggestions(e.target.value)}
                    placeholder="留空表示沿用模型的完善建议"
                    className="w-full h-24 px-3 py-2 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary text-sm resize-y"
                  />
                </div>

                {/* 修正原因 */}
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">修正原因（选填，会记入修改记录）</label>
                  <input
                    type="text"
                    value={revisionReason}
                    onChange={e => setRevisionReason(e.target.value)}
                    placeholder="例如：试卷上第2题实际写对了，按正确答案给分"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg outline-none focus:border-fluent-primary text-sm"
                  />
                </div>
              </div>
            ) : (
              <div className="p-4 space-y-3">
                {/* 总分展示 */}
                <div className="flex items-center gap-4 flex-wrap">
                  <div>
                    <span className="text-xs text-gray-500 block">总分</span>
                    <span className="text-xl font-bold text-fluent-primary">
                      {getFinalScoreText(result) || '-'}
                    </span>
                  </div>
                  {result.teacherScore !== undefined && result.numericScore !== undefined && result.teacherScore !== result.numericScore && (
                    <div className="text-xs text-amber-700">
                      模型原分 {formatNumber(result.numericScore)}，教师改为 {formatNumber(result.teacherScore)}
                    </div>
                  )}
                </div>

                {/* 各维度展示 */}
                {(result.details ?? []).length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {getFinalDimensions(result).map(d => {
                      const orig = result.details?.find(x => x.name === d.name);
                      const modified = isDimensionModified(result, d.name);
                      return (
                        <div key={d.name} className={`px-3 py-2 rounded-lg border ${modified ? 'border-amber-300 bg-amber-50/60' : 'border-gray-100 bg-gray-50'}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-gray-600 truncate" title={d.name}>{d.name}</span>
                            <span className={`text-sm font-bold ${modified ? 'text-amber-700' : 'text-gray-800'}`}>
                              {d.score}{d.maxScore ? `/${d.maxScore}` : ''}
                            </span>
                          </div>
                          {modified && orig && (
                            <p className="text-[10px] text-amber-700 mt-0.5">模型原分 {orig.score || '-'}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* 修改记录 */}
                {(result.revisionLog ?? []).length > 0 && (
                  <div className="pt-2 border-t border-gray-100">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 mb-1.5">
                      <History size={13} /> 修改记录（{result.revisionLog!.length}）
                    </div>
                    <ul className="space-y-1">
                      {result.revisionLog!.map((entry, i) => (
                        <li key={i} className="text-[11px] text-gray-500 bg-gray-50 px-2.5 py-1.5 rounded leading-relaxed">
                          <span className="text-gray-400">{new Date(entry.time).toLocaleString('zh-CN')}</span>
                          {' · '}
                          <span className="font-medium text-gray-600">{entry.field}</span>
                          {' '}
                          <span className="line-through text-gray-400">{entry.from}</span>
                          {' → '}
                          <span className="font-medium text-green-700">{entry.to}</span>
                          {entry.reason && <span className="text-gray-500">（{entry.reason}）</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 评价结论 */}
          {result.verdict && (
            <section>
              <h4 className="text-sm uppercase tracking-wide text-gray-500 font-bold mb-2 flex items-center gap-1.5">
                <MessageSquareQuote size={15} className="text-fluent-primary" /> 评价结论
              </h4>
              <div className="bg-fluent-primary/5 border border-fluent-primary/15 p-4 rounded-xl text-gray-800 leading-relaxed">
                {result.verdict}
              </div>
            </section>
          )}

          {/* 综合评语 */}
          <section>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-sm uppercase tracking-wide text-gray-500 font-bold">综合评语</h4>
              {editingSummary && (
                <button
                  onClick={saveSummaryEdit}
                  className="text-xs px-3 py-1.5 bg-green-600 text-white rounded hover:bg-green-700 flex items-center gap-1"
                >
                  <Save size={13} /> 保存评语
                </button>
              )}
            </div>
            {editingSummary ? (
              <textarea
                value={draftSummary}
                onChange={e => setDraftSummary(e.target.value)}
                className="w-full h-32 p-4 rounded-xl border border-fluent-primary bg-white text-gray-800 leading-relaxed outline-none focus:ring-2 focus:ring-fluent-primary/20 resize-y"
              />
            ) : (
              <div className="bg-blue-50/50 p-4 rounded-xl text-gray-800 leading-relaxed whitespace-pre-wrap border border-blue-100">
                {result.summary || '（无评语）'}
              </div>
            )}
          </section>

          {/* 分维度评分 */}
          {result.details && result.details.length > 0 && (
            <section>
              <h4 className="text-sm uppercase tracking-wide text-gray-500 font-bold mb-3 flex items-center gap-1.5">
                <Target size={15} className="text-fluent-primary" /> 分维度评分与依据
              </h4>
              <div className="space-y-3">
                {result.details.map((item, idx) => (
                  <div key={idx} className="border border-gray-100 rounded-xl p-4 bg-white shadow-sm">
                    <div className="flex justify-between items-start mb-2 gap-3">
                      <span className="font-bold text-gray-700">{item.name}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        {item.weight !== undefined && (
                          <span className="text-xs text-gray-400">权重 {item.weight}%</span>
                        )}
                        <span className="bg-gray-100 text-gray-800 text-xs font-bold px-2 py-1 rounded">
                          {item.score}{item.maxScore ? ` / ${item.maxScore}` : ''}
                        </span>
                      </div>
                    </div>
                    <p className="text-sm text-gray-600 leading-relaxed">{item.feedback || '无具体反馈'}</p>
                    {item.deductionReason && (
                      <p className="text-sm text-red-600 mt-2 leading-relaxed">
                        <span className="font-medium">扣分原因：</span>{item.deductionReason}
                      </p>
                    )}
                    {item.evidence && (
                      <p className="text-xs text-gray-500 mt-2 bg-gray-50 p-2.5 rounded-lg leading-relaxed">
                        <span className="font-medium text-gray-600">判定依据：</span>「{item.evidence}」
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 失分明细 */}
          {result.deductions && result.deductions.length > 0 && (
            <section>
              <h4 className="text-sm uppercase tracking-wide text-gray-500 font-bold mb-3">逐点失分明细</h4>
              <ul className="space-y-2">
                {result.deductions.map((d, i) => (
                  <li key={i} className="text-sm border-l-3 border-red-300 pl-3 py-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-gray-700">{d.name}</span>
                      {d.score && <span className="text-xs text-red-600 bg-red-50 px-1.5 py-0.5 rounded">{d.score}</span>}
                    </div>
                    {d.feedback && <p className="text-gray-600 mt-1 leading-relaxed">{d.feedback}</p>}
                    {d.evidence && <p className="text-xs text-gray-400 mt-1">学生作答：「{d.evidence}」</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 知识点掌握 */}
          {result.knowledgePoints && result.knowledgePoints.length > 0 && (
            <section>
              <h4 className="text-sm uppercase tracking-wide text-gray-500 font-bold mb-3 flex items-center gap-1.5">
                <BookOpen size={15} className="text-fluent-primary" /> 知识点掌握情况
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {result.knowledgePoints.map((k, i) => (
                  <div key={i} className={`p-3 rounded-xl border ${k.isWeak ? 'border-red-200 bg-red-50/50' : 'border-gray-100 bg-white'}`}>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-medium text-gray-700 text-sm">{k.name}</span>
                      <span className={`text-xs font-bold ${k.isWeak ? 'text-red-600' : 'text-green-600'}`}>
                        {k.mastery}
                      </span>
                    </div>
                    <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${k.isWeak ? 'bg-red-400' : 'bg-green-400'}`}
                        style={{ width: `${Math.max(2, Math.min(100, k.mastery))}%` }}
                      />
                    </div>
                    {k.comment && <p className="text-xs text-gray-500 mt-1.5 leading-relaxed">{k.comment}</p>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 优点 / 不足 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section>
              <h4 className="text-sm uppercase tracking-wide text-green-600 font-bold mb-3 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-green-500"></span> 优点
              </h4>
              <ul className="space-y-2">
                {(result.strengths ?? []).map((s, i) => (
                  <li key={i} className="text-sm text-gray-700 bg-green-50 px-3 py-2 rounded-lg border border-green-100">
                    {s}
                  </li>
                ))}
                {(result.strengths ?? []).length === 0 && <li className="text-sm text-gray-400">未识别到明显优点</li>}
              </ul>
            </section>
            <section>
              <h4 className="text-sm uppercase tracking-wide text-red-500 font-bold mb-3 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500"></span> 不足
              </h4>
              <ul className="space-y-2">
                {(result.weaknesses ?? []).map((w, i) => (
                  <li key={i} className="text-sm text-gray-700 bg-red-50 px-3 py-2 rounded-lg border border-red-100">
                    {w}
                  </li>
                ))}
                {(result.weaknesses ?? []).length === 0 && <li className="text-sm text-gray-400">未识别到明显不足</li>}
              </ul>
            </section>
          </div>

          {/* 改进建议 */}
          <section>
            <h4 className="text-sm uppercase tracking-wide text-fluent-primary font-bold mb-3 flex items-center gap-1.5">
              <Lightbulb size={15} /> 改进建议
            </h4>
            <div className="p-4 bg-gray-50 rounded-xl border border-gray-100 text-gray-700 text-sm leading-relaxed whitespace-pre-wrap">
              {result.suggestions || '暂无建议'}
            </div>
          </section>

          {/* 复核意见 */}
          {result.reviewComments && result.reviewComments.length > 0 && (
            <section>
              <h4 className="text-sm uppercase tracking-wide text-purple-600 font-bold mb-3 flex items-center gap-1.5">
                <Check size={15} /> 复核意见
              </h4>
              <ul className="space-y-2">
                {result.reviewComments.map((c, i) => (
                  <li key={i} className="text-sm text-gray-700 bg-purple-50/60 px-3 py-2 rounded-lg border border-purple-100 leading-relaxed">
                    {c}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 教师批注 */}
          <section>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-sm uppercase tracking-wide text-gray-500 font-bold">教师批注</h4>
              <button
                onClick={() => setEditingComment(!editingComment)}
                className="text-xs px-3 py-1.5 border border-gray-300 rounded hover:bg-gray-50 transition-colors"
              >
                {editingComment ? '取消' : result.teacherConfirmed ? '修改批注' : '添加批注并确认'}
              </button>
            </div>
            {editingComment ? (
              <div className="space-y-2">
                <textarea
                  value={draftComment}
                  onChange={e => setDraftComment(e.target.value)}
                  placeholder="教师补充意见，例如「本次仅判卷面分，课堂表现另计」"
                  className="w-full h-24 p-3 rounded-lg border border-fluent-primary bg-white text-sm outline-none focus:ring-2 focus:ring-fluent-primary/20 resize-y"
                />
                <button
                  onClick={saveCommentEdit}
                  className="text-xs px-3 py-1.5 bg-green-600 text-white rounded hover:bg-green-700 flex items-center gap-1"
                >
                  <Save size={13} /> 保存批注并确认
                </button>
              </div>
            ) : (
              <div className="p-3 bg-gray-50 rounded-lg border border-gray-100 text-sm text-gray-600">
                {result.teacherComment || '（无教师批注）'}
              </div>
            )}
          </section>

          {result.modelUsed && (
            <p className="text-xs text-gray-400 text-center pt-2">产出模型：{result.modelUsed}</p>
          )}
        </div>
      </div>
    </div>
  );
};

export default ResultDetailModal;
