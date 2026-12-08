/**
 * 边界场景验证：视觉能力拦截、模型报错提示、JSON 容错解析。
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

const PORT = 4033;
let mode = 'ok';

const mockServer = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    if (mode === 'authfail') {
      res.writeHead(401, {'Content-Type':'application/json'});
      res.end(JSON.stringify({ error: { message: 'Incorrect API key provided' } }));
      return;
    }
    if (mode === 'notfound') {
      res.writeHead(404, {'Content-Type':'application/json'});
      res.end(JSON.stringify({ error: { message: 'model not found' } }));
      return;
    }
    if (mode === 'garbage') {
      // 返回带前后废话的 JSON，测试容错解析
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end(JSON.stringify({ choices: [{ message: { content: '好的，以下是结果：\n```json\n{"score":"80/100","maxScore":"100","summary":"评语","strengths":["a"],"weaknesses":["b"],"suggestions":"1. 多练习因式分解","numericScore":80,"gradeLevel":"良好","confidence":90,"details":[{"name":"准确性","score":8,"maxScore":10,"weight":50,"feedback":"不错","evidence":"(x+2)(x+2)"}]}\n```\n希望对你有帮助！' } }] }));
      return;
    }
    if (mode === 'invalid') {
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end(JSON.stringify({ choices: [{ message: { content: '这不是 JSON，是一段普通文字' } }] }));
      return;
    }

    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      score:'80/100', maxScore:'100', numericScore:80, gradeLevel:'良好', summary:'评语', strengths:['优点A'], weaknesses:['不足B'],
      suggestions:'1. 多练习', details:[{name:'准确性',score:8,maxScore:10,weight:50,feedback:'不错'}], confidence:90
    }) } }] }));
  });
});

(async () => {
  await new Promise(r => mockServer.listen(PORT, r));
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const results = [];
  const check = (n, c, d='') => { results.push({n,ok:!!c,d}); console.log(`${c?'PASS':'FAIL'}  ${n}${d?' :: '+d:''}`); };

  const setup = async () => {
    await page.goto('http://localhost:3000/', { waitUntil: 'networkidle' });
    await page.click('a[href="#/settings"]');
    await page.waitForTimeout(400);
    await page.click('button:has-text("自定义 OpenAI 兼容接口")');
    await page.waitForTimeout(200);
    await page.locator('input[type=password]').fill('sk-mock');
    await page.locator('input[placeholder*="api.example.com"]').fill(`http://localhost:${PORT}/v1`);
    await page.locator('input[placeholder*="输入模型 ID"]').fill('mock-model');
    await page.waitForTimeout(200);
  };

  const uploadText = async () => {
    await page.click('a[href="#/upload"]');
    await page.waitForTimeout(400);
    await page.locator('input[type=file]').first().setInputFiles({
      name: '测试作业.txt', mimeType: 'text/plain', buffer: Buffer.from('题目一：解方程', 'utf-8')
    });
    await page.waitForTimeout(900);
  };

  const grade = async () => {
    await page.click('a[href="#/"]');
    await page.waitForTimeout(400);
    await page.click('button:has-text("开始批量批改")');
    await page.waitForTimeout(3500);
  };

  // ---------- 场景1: 视觉模型拦截 ----------
  await page.goto('http://localhost:3000/#/settings', { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  // 选择 DeepSeek 厂商并选用 deepseek-v4-pro（纯文本模型，不支持视觉）
  await page.click('button:has-text("DeepSeek")');
  await page.waitForTimeout(400);
  await page.locator('input[type=password]').fill('sk-mock');
  await page.waitForTimeout(200);
  const deepseekModel = await page.locator('select option').first().getAttribute('value');
  if (deepseekModel !== 'deepseek-v4-pro') {
    await page.locator('select').selectOption('deepseek-v4-pro');
    await page.waitForTimeout(300);
  }

  await page.click('a[href="#/upload"]');
  await page.waitForTimeout(400);
  // 造一个 1x1 PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
  await page.locator('input[type=file]').first().setInputFiles({ name:'手写作业.png', mimeType:'image/png', buffer: png });
  await page.waitForTimeout(1000);
  await grade();
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(700);
  const t1 = await page.locator('body').innerText();
  check('不支持视觉的模型被拦截并给出明确提示', t1.includes('不支持图片识别'), '');
  check('提示中给出可选模型建议', t1.includes('支持视觉的模型'));
  await page.screenshot({ path: 'shot_vision_block.png' });

  // ---------- 场景2: 鉴权失败 ----------
  mode = 'authfail';
  await setup();
  await uploadText();
  await grade();
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(700);
  const t2 = await page.locator('body').innerText();
  check('鉴权失败给出中文提示', t2.includes('鉴权失败'), t2.match(/鉴权失败[^\n]{0,60}/)?.[0] || '');

  // ---------- 场景3: 模型不存在 ----------
  mode = 'notfound';
  await setup();
  await uploadText();
  await grade();
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(700);
  const t3 = await page.locator('body').innerText();
  check('404 给出可操作提示', t3.includes('模型不存在') || t3.includes('接口或模型不存在'), '');

  // ---------- 场景4: JSON 容错（前后夹废话） ----------
  mode = 'garbage';
  await setup();
  await uploadText();
  await grade();
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(700);
  const t4 = await page.locator('body').innerText();
  check('能解析被包裹的 JSON', t4.includes('80/100'), '');
  check('容错解析后等级正确', t4.includes('良好'), '');
  // 建议在详情弹窗中查看
  await page.locator('button[title="查看详情"]').first().click();
  await page.waitForTimeout(700);
  const t4d = await page.locator('body').innerText();
  check('容错解析后建议完整', t4d.includes('多练习因式分解'), '');
  check('容错解析后维度得分正确', t4d.includes('8'), '');
  await page.locator('svg.lucide-x').first().click();
  await page.waitForTimeout(300);

  // ---------- 场景5: 完全非 JSON ----------
  mode = 'invalid';
  await setup();
  await uploadText();
  await grade();
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(700);
  const t5 = await page.locator('body').innerText();
  check('无法解析时给出错误而非崩溃', t5.includes('错误') || t5.includes('合法的 JSON'), '');
  check('失败状态有明确标记', await page.locator('text=错误').count() > 0);

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r=>r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  results.filter(r=>!r.ok).forEach(f=>console.log('  - '+f.n+(f.d?' :: '+f.d:'')));
  await browser.close();
  mockServer.close();
  process.exit(passed===results.length?0:1);
})().catch(e=>{console.error('异常:',e); mockServer.close(); process.exit(2);});
