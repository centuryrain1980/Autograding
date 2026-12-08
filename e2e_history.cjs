/**
 * 历史记录查询专项验证：搜索、排序、批次分组、批改时间。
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

const PORT = 4088;
const mockServer = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    // 按文件名返回不同分数，便于验证排序
    const score = body.includes('张三') ? 95 : body.includes('李四') ? 60 : body.includes('王五') ? 78 : 85;
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      score:`${score}/100`, maxScore:'100', numericScore:score,
      gradeLevel: score>=90?'优秀':score>=80?'良好':score>=70?'中等':'及格',
      verdict:`${score>=80?'基础扎实':'基础薄弱'}，需加强练习`,
      summary:'综合评语内容', strengths:['优点一'], weaknesses:['不足一'],
      suggestions:'1. 多做练习',
      details:[{name:'准确性',score:score/2,maxScore:50,weight:50,feedback:'计算准确'}],
      knowledgePoints:[{name:'一元二次方程',mastery:score,isWeak:score<70,comment:'掌握情况'}],
      confidence:90,
    }) } }] }));
  });
});

(async () => {
  await new Promise(r => mockServer.listen(PORT, r));
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext();
  const page = await ctx.newPage({ viewport: { width: 1700, height: 1100 } });
  const results = [];
  const check = (n, c, d='') => { results.push({n,ok:!!c,d}); console.log(`${c?'PASS':'FAIL'}  ${n}${d?' :: '+d:''}`); };

  const setup = async () => {
    await page.goto('http://localhost:3000/#/settings', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.click('button:has-text("自定义 OpenAI 兼容接口")');
    await page.waitForTimeout(250);
    await page.locator('input[type=password]').fill('sk-history');
    await page.locator('input[placeholder*="api.example.com"]').fill(`http://localhost:${PORT}/v1`);
    await page.locator('input[placeholder*="输入模型 ID"]').fill('history-model');
    await page.waitForTimeout(250);
  };

  const uploadBatch = async (batchName, names) => {
    await page.click('a[href="#/upload"]');
    await page.waitForTimeout(400);
    if (batchName) {
      await page.locator('input[placeholder*="例如：高一"]').fill(batchName);
      await page.waitForTimeout(200);
    }
    for (const n of names) {
      await page.locator('input[type=file]').first().setInputFiles({
        name: n, mimeType: 'text/plain', buffer: Buffer.from(`第1题：${n} 的作答`, 'utf-8'),
      });
      await page.waitForTimeout(500);
    }
    await page.click('a[href="#/"]');
    await page.waitForTimeout(400);
    await page.click('button:has-text("开始批量批改")');
    await page.waitForTimeout(3500);
  };

  await setup();

  // 第一批
  await uploadBatch('高一(3)班 期中', ['张三数学.txt', '李四数学.txt']);
  // 第二批
  await uploadBatch('高二(1)班 期末', ['王五数学.txt', '赵六数学.txt']);

  await page.click('a[href="#/results"]');
  await page.waitForTimeout(1000);
  let t = await page.locator('body').innerText();

  check('显示全部 4 份记录', ['张三数学.txt','李四数学.txt','王五数学.txt','赵六数学.txt'].every(n=>t.includes(n)), '');
  check('显示批改时间列', t.includes('批改时间'), '');
  check('显示批次分组区域', t.includes('批改批次'), '');
  check('显示批次名称', t.includes('高一(3)班 期中') && t.includes('高二(1)班 期末'), '');
  check('批次显示数量统计', t.includes('全部批次 (4)'), '');
  check('有搜索框', await page.locator('input[placeholder*="搜索文件名"]').count() > 0);
  check('有排序下拉', await page.locator('select').count() > 0);

  // ---------- 搜索 ----------
  await page.locator('input[placeholder*="搜索文件名"]').fill('张三');
  await page.waitForTimeout(600);
  t = await page.locator('body').innerText();
  check('按文件名搜索命中', t.includes('张三数学.txt'), '');
  check('搜索排除其他记录', !t.includes('李四数学.txt') && !t.includes('王五数学.txt'), '');

  // 搜索不存在的内容
  await page.locator('input[placeholder*="搜索文件名"]').fill('不存在的名字xyz');
  await page.waitForTimeout(600);
  t = await page.locator('body').innerText();
  check('搜索无结果给出提示', t.includes('没有符合条件的记录'), '');
  check('无结果提示含关键词', t.includes('不存在的名字xyz'), '');

  // 清除搜索
  await page.locator('button[title="清除搜索"]').click();
  await page.waitForTimeout(500);
  t = await page.locator('body').innerText();
  check('清除搜索后恢复全部', t.includes('张三数学.txt') && t.includes('赵六数学.txt'), '');

  // 按内容搜索（评语/知识点）
  await page.locator('input[placeholder*="搜索文件名"]').fill('一元二次方程');
  await page.waitForTimeout(600);
  t = await page.locator('body').innerText();
  check('可按知识点搜索', t.includes('张三数学.txt'), '');

  await page.locator('button[title="清除搜索"]').click();
  await page.waitForTimeout(400);

  // ---------- 排序 ----------
  const select = page.locator('select').first();
  await select.selectOption('score-desc');
  await page.waitForTimeout(600);
  const rows = await page.locator('tbody tr').allInnerTexts();
  const firstRow = rows[0] || '';
  check('按分数降序时最高分在前', firstRow.includes('张三数学.txt'), firstRow.slice(0,50));

  await select.selectOption('score-asc');
  await page.waitForTimeout(600);
  const rows2 = await page.locator('tbody tr').allInnerTexts();
  check('按分数升序时最低分在前', (rows2[0]||'').includes('李四数学.txt'), (rows2[0]||'').slice(0,50));

  await select.selectOption('time-desc');
  await page.waitForTimeout(500);

  // ---------- 批次筛选 ----------
  await page.locator('button[data-batch-filter]:has-text("高一(3)班 期中")').click();
  await page.waitForTimeout(700);
  t = await page.locator('body').innerText();
  check('按批次筛选命中该批', t.includes('张三数学.txt') && t.includes('李四数学.txt'), '');
  check('按批次筛选排除其他批', !t.includes('王五数学.txt'), '');

  // 批次按钮顺序：最新批次在前
  const batchOrder = await page.locator('[data-batch-filter]').allInnerTexts();
  check('批次恰好 2 个（一次导入多份文件算一个批次）',
    batchOrder.length === 2, `实际 ${batchOrder.length}: ${batchOrder.join(' | ')}`);
  check('批次按时间倒序排列（最新在前）',
    batchOrder[0].includes('高二(1)班 期末') && batchOrder[1].includes('高一(3)班 期中'),
    batchOrder.join(' | '));

  await page.locator('button:has-text("全部批次")').click();
  await page.waitForTimeout(600);
  t = await page.locator('body').innerText();
  check('可切回全部批次', t.includes('王五数学.txt'), '');

  // ---------- 批次重命名 ----------
  await page.locator('[data-batch-rename]').first().click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Control+A');
  await page.keyboard.type('改过的批次名');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  t = await page.locator('body').innerText();
  check('批次可重命名', t.includes('改过的批次名'), '');

  // ---------- 刷新后仍在 ----------
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(1000);
  t = await page.locator('body').innerText();
  check('刷新后批次信息仍在', t.includes('改过的批次名'), '');
  check('刷新后记录仍在', t.includes('张三数学.txt'), '');
  check('刷新后批改时间仍在', /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(t), '');

  // ---------- 刷新后仍可搜索 ----------
  await page.locator('input[placeholder*="搜索文件名"]').fill('李四');
  await page.waitForTimeout(600);
  t = await page.locator('body').innerText();
  check('刷新后搜索仍可用', t.includes('李四数学.txt') && !t.includes('张三数学.txt'), '');
  await page.locator('button[title="清除搜索"]').click();
  await page.waitForTimeout(400);

  // ---------- 删除批次 ----------
  await page.locator('button[data-batch-delete]').first().click();
  await page.waitForTimeout(400);
  check('删除批次有二次确认', await page.locator('button:has-text("确认删除")').count() > 0);
  await page.locator('button:has-text("确认删除")').click();
  await page.waitForTimeout(1200);
  t = await page.locator('body').innerText();
  const remaining = ['张三数学.txt','李四数学.txt','王五数学.txt','赵六数学.txt'].filter(n=>t.includes(n));
  check('批次内作业已一并删除', remaining.length === 2, `剩余 ${remaining.length} 份: ${remaining.join(',')}`);
  check('被删批次的两份都已删除', !t.includes('王五数学.txt') && !t.includes('赵六数学.txt'), `剩余: ${remaining.join(',')}`);

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(900);
  t = await page.locator('body').innerText();
  check('刷新后确认删除已生效', t.includes('张三数学.txt') && !t.includes('王五数学.txt') && !t.includes('赵六数学.txt'), '');

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r=>r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  results.filter(r=>!r.ok).forEach(f=>console.log('  - '+f.n+(f.d?' :: '+f.d:'')));

  await browser.close();
  mockServer.close();
  process.exit(passed===results.length?0:1);
})().catch(e=>{console.error('异常:',e); mockServer.close(); process.exit(2);});
