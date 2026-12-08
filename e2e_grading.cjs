/**
 * 批改流程验证：用 mock 模型服务检验两阶段评分、JSON 解析、结果展示。
 */

// 清理测试截图（避免越积越多）
// 注册到 exit 事件，覆盖正常结束、异常退出、process.exit 等所有路径
function cleanupShots() {
  try {
    const fs = require('node:fs');
    fs.readdirSync(__dirname)
      .filter(f => /^shot_.*\.png$/.test(f))
      .forEach(f => { try { fs.unlinkSync(f); } catch { /* 忽略占用中的文件 */ } });
  } catch { /* 清理失败不影响测试 */ }
}
cleanupShots();
process.on('exit', cleanupShots);

const { chromium } = require('playwright');
const http = require('http');

const PORT = 4022;
let callCount = 0;
const seenModels = [];
const seenBodies = [];

// 第一阶段返回（含维度和失分点），第二阶段返回复核修正
const STAGE1 = {
  details: [
    { name: '准确性', score: 7, maxScore: 40, weight: 40, feedback: '第1题正确，第2题计算错误', deductionReason: '第2题 (x+2)(x-2) 展开符号错', evidence: '(x+2)(x+2)=12' },
    { name: '逻辑思维', score: 24, maxScore: 30, weight: 30, feedback: '思路清晰', deductionReason: '', evidence: '先移项再因式分解' },
    { name: '完整规范', score: 18, maxScore: 20, weight: 20, feedback: '第3问未作答', deductionReason: '漏答第3问', evidence: '' },
    { name: '书写与卷面', score: 9, maxScore: 10, weight: 10, feedback: '书写工整', deductionReason: '', evidence: '' },
  ],
  numericScore: 58,
  score: '58/100',
  maxScore: '100',
  gradeLevel: '及格',
  verdict: '基础题失分较多，思路正确但计算不过关。',
  summary: '同学你好，本卷整体思路正确，但计算环节出现失误，需要加强练习。',
  strengths: ['解题思路清晰', '书写工整规范'],
  weaknesses: ['第2题因式分解符号错误', '第3问未作答'],
  suggestions: '1. 重做第2题，写出完整展开过程\n2. 补答第3问\n3. 每天练习 5 道因式分解',
  deductions: [
    { name: '第2题', score: '0/10', feedback: '符号错误，正确应为 (x+2)(x-2)', evidence: '(x+2)(x+2)=12' },
    { name: '第3问', score: '0/5', feedback: '未作答', evidence: '' },
  ],
  knowledgePoints: [
    { name: '一元二次方程', mastery: 55, isWeak: true, comment: '因式分解不熟练' },
    { name: '整式运算', mastery: 90, isWeak: false, comment: '掌握良好' },
  ],
  confidence: 88,
};

// 第二阶段复核：发现第3问不该扣满分（其实写了）
const STAGE2 = {
  hasIssue: true,
  issues: [
    { type: '漏判', location: '第3问', problem: '学生实际写出了第3问的答案，原批改误判为未作答', correction: '第3问应给 8/10 分，总分提升到 66' },
  ],
  correctedDetails: [
    { name: '准确性', score: 7, maxScore: 40, weight: 40, feedback: '第1题正确，第2题计算错误', deductionReason: '第2题符号错', evidence: '(x+2)(x+2)=12' },
    { name: '逻辑思维', score: 24, maxScore: 30, weight: 30, feedback: '思路清晰', deductionReason: '', evidence: '先移项再因式分解' },
    { name: '完整规范', score: 28, maxScore: 30, weight: 20, feedback: '三问均已作答', deductionReason: '', evidence: '第三问作答见图' },
    { name: '书写与卷面', score: 9, maxScore: 10, weight: 10, feedback: '书写工整', deductionReason: '', evidence: '' },
  ],
  correctedNumericScore: 66,
  correctedScore: '66/100',
  correctedMaxScore: '100',
  correctedGradeLevel: '及格',
  correctedVerdict: '基础题失分较多，思路正确但计算不过关，第三问实际已作答。',
  correctedSummary: '同学你好，三问均已作答，思路正确，但计算环节出现失误。',
  correctedSuggestions: '1. 重做第2题，写出完整展开过程\n2. 每天练习 5 道因式分解',
};

const mockServer = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    try { seenBodies.push(JSON.parse(body)); } catch { seenBodies.push(null); }
    let parsed = null;
    try { parsed = JSON.parse(body || '{}'); } catch { parsed = null; }
    const model = parsed && parsed.model;
    seenModels.push(model === undefined ? 'UNDEF:' + body.slice(0,120) : String(model));
    if (req.method === 'OPTIONS') { console.log('  [mock] preflight -> 204'); res.writeHead(204); res.end(); return; }
    callCount++;
    console.log(`  [mock] call#${callCount} method=${req.method} url=${req.url} model=${model} bodyLen=${body.length} ct=${req.headers['content-type']}`);

    // 区分两阶段：第一阶段 prompt 含 "分维度评分"，第二阶段含 "待复核"
    const isReview = body.includes('待复核的批改结果');
    const payload = isReview ? STAGE2 : STAGE1;

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-mock',
      object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content: '```json\n' + JSON.stringify(payload) + '\n```' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 },
    }));
  });
});

(async () => {
  await new Promise(r => mockServer.listen(PORT, r));

  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const results = [];
  const check = (n, c, d = '') => { results.push({n, ok: !!c, d}); console.log(`${c?'PASS':'FAIL'}  ${n}${d?' :: '+d:''}`); };

  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle' });

  // 配置为自定义厂商指向 mock 服务
  await page.click('a[href="#/settings"]');
  await page.waitForTimeout(500);
  await page.click('button:has-text("自定义 OpenAI 兼容接口")');
  await page.waitForTimeout(300);
  await page.locator('input[type=password]').fill('sk-mock-key');
  await page.locator('input[placeholder*="api.example.com"]').fill(`http://localhost:${PORT}/v1`);
  await page.locator('input[placeholder*="输入模型 ID"]').fill('mock-model');
  await page.waitForTimeout(300);
  check('自定义厂商配置完成', true);

  // 导入一份文本作业
  await page.click('a[href="#/upload"]');
  await page.waitForTimeout(400);
  await page.locator('input[type=file]').first().setInputFiles({
    name: '数学作业.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('1. 解方程 x^2=4\n2. 计算 (x+2)(x+2)\n3. 说明光合作用', 'utf-8'),
  });
  await page.waitForTimeout(1200);
  check('文件导入成功', await page.locator('text=数学作业.txt').count() > 0);

  // 回到仪表盘批改
  await page.click('a[href="#/"]');
  await page.waitForTimeout(500);
  await page.click('button:has-text("开始批量批改")');
  await page.waitForTimeout(4000);

  check('模型被调用', callCount >= 2, `调用 ${callCount} 次`);
  check('两阶段均已执行', callCount === 2, `实际 ${callCount} 次（应为评分+复核）`);
  const realCalls = seenModels.filter(m => m && !String(m).startsWith('UNDEF'));
  check('使用配置的模型', realCalls.length === 2 && realCalls.every(m => m === 'mock-model'), realCalls.join(','));

  // 复核阶段的 prompt 应包含第一阶段结果
  const reviewBody = seenBodies.find(b => b && JSON.stringify(b).includes('待复核的批改结果'));
  check('复核阶段携带第一阶段结果', !!reviewBody && JSON.stringify(reviewBody).includes('58/100'));

  // 结果页
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(700);
  const bodyText = await page.locator('body').innerText();
  check('结果表出现总分', bodyText.includes('66/100'), '复核后分数');
  check('等级显示', bodyText.includes('及格'));
  check('维度列已生成', bodyText.includes('准确性'));

  // 打开详情
  await page.locator('button[title="查看详情"]').first().click();
  await page.waitForTimeout(800);
  const detailText = await page.locator('body').innerText();
  check('详情显示评价结论', detailText.includes('评价结论'));
  check('详情显示判定依据', detailText.includes('判定依据'));
  check('详情显示扣分原因', detailText.includes('扣分原因'));
  check('详情显示失分明细', detailText.includes('逐点失分明细'));
  check('详情显示知识点掌握', detailText.includes('知识点掌握情况'));
  check('详情显示复核意见', detailText.includes('复核意见'));
  check('复核意见含漏判说明', detailText.includes('漏判'));
  check('详情显示改进建议', detailText.includes('改进建议'));
  check('详情显示置信度', /置信度\s*88/.test(detailText));
  check('详情显示已复核标记', detailText.includes('已复核'));

  await page.screenshot({ path: 'shot_detail.png', fullPage: true });

  // 教师批注
  await page.locator('button:has-text("添加批注并确认")').click();
  await page.waitForTimeout(300);
  await page.locator('textarea[placeholder*="教师补充意见"]').fill('教师已核对，第三问确实作答。');
  await page.locator('button:has-text("保存批注并确认")').click();
  await page.waitForTimeout(500);
  const afterConfirm = await page.locator('body').innerText();
  check('教师批注保存成功', afterConfirm.includes('教师已核对，第三问确实作答。'));
  check('标记为教师已确认', afterConfirm.includes('教师已确认'));

  await page.screenshot({ path: 'shot_confirmed.png' });

  // 关闭弹窗，看列表状态
  await page.locator('button:has-text("×') .first().click().catch(async () => {
    await page.locator('svg.lucide-x').first().click();
  });
  await page.waitForTimeout(500);
  const listText = await page.locator('body').innerText();
  check('列表显示已确认标记', listText.includes('已确认'));
  await page.screenshot({ path: 'shot_results_filled.png' });

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r => r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  results.filter(r => !r.ok).forEach(f => console.log('  - ' + f.n + (f.d ? ' :: ' + f.d : '')));

  await browser.close();
  mockServer.close();
  process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('异常:', e); mockServer.close(); process.exit(2); });
