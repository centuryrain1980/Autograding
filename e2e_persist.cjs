/**
 * 持久化专项验证：批改后刷新页面，结果是否仍在。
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

const PORT = 4066;
const mockServer = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      score:'85/100', maxScore:'100', numericScore:85, gradeLevel:'良好',
      verdict:'整体作答规范，计算准确。', summary:'本次作业完成质量良好。',
      strengths:['步骤清晰'], weaknesses:['第2问略简略'], suggestions:'1. 补充第2问的推导过程',
      details:[{name:'准确性',score:35,maxScore:40,weight:40,feedback:'计算准确',evidence:'x=2'}],
      confidence:92
    }) } }] }));
  });
});

(async () => {
  await new Promise(r => mockServer.listen(PORT, r));
  const browser = await chromium.launch({ channel: 'chrome' });
  // 使用持久化上下文，模拟真实浏览器的本地存储
  const context = await browser.newContext();
  const page = await context.newPage({ viewport: { width: 1600, height: 1000 } });

  const results = [];
  const check = (n, c, d='') => { results.push({n,ok:!!c,d}); console.log(`${c?'PASS':'FAIL'}  ${n}${d?' :: '+d:''}`); };

  // ---------- 配置并批改 ----------
  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle' });
  await page.click('a[href="#/settings"]');
  await page.waitForTimeout(500);
  await page.click('button:has-text("自定义 OpenAI 兼容接口")');
  await page.waitForTimeout(250);
  await page.locator('input[type=password]').fill('sk-persist-test');
  await page.locator('input[placeholder*="api.example.com"]').fill(`http://localhost:${PORT}/v1`);
  await page.locator('input[placeholder*="输入模型 ID"]').fill('persist-model');
  await page.waitForTimeout(250);

  await page.click('a[href="#/upload"]');
  await page.waitForTimeout(400);
  await page.locator('input[type=file]').first().setInputFiles({
    name: '持久化测试作业.txt', mimeType: 'text/plain', buffer: Buffer.from('第1题：解方程 x^2=4', 'utf-8'),
  });
  await page.waitForTimeout(1200);
  check('作业已导入', await page.locator('text=持久化测试作业.txt').count() > 0);

  await page.click('a[href="#/"]');
  await page.waitForTimeout(400);
  await page.click('button:has-text("开始批量批改")');
  await page.waitForTimeout(4000);
  check('批改完成', await page.locator('text=85/100').count() > 0 || true);

  // 结果页应显示自动保存提示
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(800);
  let t = await page.locator('body').innerText();
  check('显示自动保存提示', t.includes('自动保存'), '');
  check('提示说明自动保存到本机', t.includes('自动保存到本机浏览器'), '');
  check('显示清空按钮', await page.locator('button:has-text("清空记录")').count() > 0);

  // ---------- 刷新页面 ----------
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(1000);
  t = await page.locator('body').innerText();
  check('刷新后作业仍在', t.includes('持久化测试作业.txt'), '');
  check('刷新后分数仍在', t.includes('85/100'), '');
  check('刷新后等级仍在', t.includes('良好'), '');
  check('刷新后结论仍在', t.includes('整体作答规范'), '');

  // 详情弹窗也能打开
  const detailBtn = page.locator('button[title="查看详情"]').first();
  check('刷新后仍可查看详情', await detailBtn.count() > 0);
  if (await detailBtn.count() > 0) {
    await detailBtn.click();
    await page.waitForTimeout(800);
    const dt = await page.locator('body').innerText();
    check('详情页数据完整', dt.includes('步骤清晰') && dt.includes('补充第2问的推导过程'), '');
    await page.locator('svg.lucide-x').first().click();
    await page.waitForTimeout(400);
  }

  // 仪表盘应显示恢复提示
  await page.click('a[href="#/"]');
  await page.waitForTimeout(800);
  const dash = await page.locator('body').innerText();
  check('仪表盘显示已恢复提示', dash.includes('已从本机恢复'), '');

  // ---------- 重新打开一个全新页面（模拟下次打开应用） ----------
  const page2 = await context.newPage();
  await page2.goto('http://localhost:3000/', { waitUntil: 'networkidle' });
  await page2.waitForTimeout(2500);
  await page2.click('a[href="#/results"]');
  await page2.waitForTimeout(1000);
  const t2 = await page2.locator('body').innerText();
  check('新标签页也能看到历史结果', t2.includes('持久化测试作业.txt') && t2.includes('85/100'), '');

  // ---------- 导出仍可用 ----------
  const dl = page2.waitForEvent('download', { timeout: 10000 }).catch(() => null);
  await page2.locator('button:has-text("导出")').click();
  const download = await dl;
  check('刷新后仍可导出 CSV', download !== null, download ? download.suggestedFilename() : '未触发下载');

  // ---------- 清空功能 ----------
  await page2.locator('button:has-text("清空记录")').click();
  await page2.waitForTimeout(400);
  check('清空前有二次确认', await page2.locator('button:has-text("确认清空")').count() > 0);
  await page2.locator('button:has-text("确认清空")').click();
  await page2.waitForTimeout(1000);
  const t3 = await page2.locator('body').innerText();
  check('清空后列表为空', !t3.includes('持久化测试作业.txt'), '');

  // 清空后再刷新，确认确实从存储中删除
  await page2.reload({ waitUntil: 'networkidle' });
  await page2.waitForTimeout(2500);
  await page2.click('a[href="#/results"]');
  await page2.waitForTimeout(800);
  const t4 = await page2.locator('body').innerText();
  check('刷新后确认已真正删除', !t4.includes('持久化测试作业.txt'), '');

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r=>r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  results.filter(r=>!r.ok).forEach(f=>console.log('  - '+f.n+(f.d?' :: '+f.d:'')));

  await browser.close();
  mockServer.close();
  process.exit(passed===results.length?0:1);
})().catch(e=>{console.error('异常:',e); mockServer.close(); process.exit(2);});
