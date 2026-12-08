/**
 * 从保存文件夹恢复批改结果的验证。
 * 模拟场景：IndexedDB 为空，但授权文件夹里留有自动写出的 JSON 结果文件。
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
const path = require('path');
const os = require('os');

const PORT = 4166;
const mockServer = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  let b = '';
  req.on('data', c => (b += c));
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({
      score:'88/100',maxScore:'100',numericScore:88,gradeLevel:'良好',
      verdict:'整体作答规范。',summary:'评语',strengths:['优点'],weaknesses:['不足'],
      suggestions:'1. 多练习',confidence:90})}}]}));
  });
});

(async () => {
  await new Promise(r => mockServer.listen(PORT, r));
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext();
  const page = await ctx.newPage({ viewport: { width: 1600, height: 1100 } });

  const results = [];
  const check = (n, c, d='') => { results.push({n,ok:!!c,d}); console.log(`${c?'PASS':'FAIL'}  ${n}${d?' :: '+d:''}`); };

  // 注入模拟的目录句柄：里面预置了 2 个"昨天批改"的 JSON 结果文件
  await page.addInitScript(() => {
    const files = new Map();
    const mk = (name, content) => files.set(name, content);

    // 模拟昨天已经写好的结果文件
    const y1 = {
      '文件名': '20240101_张三_数学.txt',
      '批次': '高一(3)班 期中数学',
      '批改时间': '2026-12-07T10:13:00.000Z',
      '导入时间': '2026-12-07T10:10:00.000Z',
      '状态': 'Graded',
      '结果': {
        score: '88/100', maxScore: '100', numericScore: 88, gradeLevel: '良好',
        verdict: '张三的作业整体作答规范，计算准确。',
        summary: '张三同学本次作业质量良好。',
        strengths: ['步骤清晰'], weaknesses: ['第2问略简略'],
        suggestions: '1. 补充第2问的推导过程',
        details: [{name:'准确性', score:36, maxScore:40, weight:40, feedback:'计算准确'}],
        confidence: 90,
      },
    };
    const y2 = {
      '文件名': '20240102_李四_数学.txt',
      '批次': '高一(3)班 期中数学',
      '批改时间': '2026-12-07T10:15:00.000Z',
      '状态': 'Graded',
      '结果': {
        score: '72/100', maxScore: '100', numericScore: 72, gradeLevel: '中等',
        verdict: '李四的作业思路正确但有失分。',
        summary: '评语', strengths: [], weaknesses: ['计算失误'],
        suggestions: '1. 订正错题', confidence: 85,
      },
    };
    mk('20240101_张三_数学.txt.json', JSON.stringify(y1));
    mk('20240102_李四_数学.txt.json', JSON.stringify(y2));
    // 干扰项：不应被当作批改结果
    mk('批改成绩单_2026-12-07.csv', 'not json');
    mk('readme.txt', 'xxx');

    window.__mockFiles = files;

    const proto = {
      async queryPermission() { return 'granted'; },
      async requestPermission() { return 'granted'; },
      async getFileHandle(name) {
        if (!files.has(name)) throw new Error('not found: ' + name);
        return {
          kind: 'file', name,
          async getFile() {
            const content = files.get(name);
            return { name, size: content.length, text: async () => content };
          },
          async createWritable() {
            let buf = '';
            return { async write(d) { buf += d; }, async close() { files.set(name, buf); } };
          },
        };
      },
      async getDirectoryHandle() { return this; },
      async removeEntry() {},
      values() {
        const arr = [...files.entries()].map(([name]) => ({
          kind: 'file', name,
          async getFile() {
            const content = files.get(name);
            return { name, size: content.length, text: async () => content };
          },
        }));
        return (async function* () { for (const f of arr) yield f; })();
      },
    };
    window.showDirectoryPicker = async () => Object.assign(Object.create(proto), {
      kind: 'directory', name: 'D:\\教学\\作业记录',
    });
  });

  await page.goto('http://localhost:3000/#/settings', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  check('设置页有恢复入口说明', (await page.locator('body').innerText()).includes('换电脑后如何找回数据'), '');

  // 选择文件夹
  await page.click('button:has-text("选择保存文件夹")');
  await page.waitForTimeout(800);
  check('已选择文件夹', (await page.locator('body').innerText()).includes('D:\\教学\\作业记录'), '');
  check('出现「从文件夹恢复」按钮', await page.locator('button:has-text("从文件夹恢复")').count() > 0);

  // 点击恢复
  await page.click('button:has-text("从文件夹恢复")');
  await page.waitForTimeout(2000);
  const msg = await page.locator('body').innerText();
  check('恢复完成并给出数量', /恢复\s*2\s*条/.test(msg) || msg.includes('已从文件夹恢复 2 条'), msg.match(/已从文件夹恢复[^\\n]*/)?.[0] || '');

  // 切到批改记录页验证
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(1200);
  const t = await page.locator('body').innerText();
  check('恢复后列表出现张三的作业', t.includes('20240101_张三_数学.txt'), '');
  check('恢复后列表出现李四的作业', t.includes('20240102_李四_数学.txt'), '');
  check('恢复后显示张三的分数', t.includes('88'), '');
  check('恢复后显示李四的分数', t.includes('72'), '');
  check('恢复后显示评价结论', t.includes('整体作答规范') || t.includes('思路正确'), '');
  check('恢复的记录计入总数', t.includes('全部 2'), t.match(/全部\s*\d+/)?.[0] || '');

  await page.screenshot({ path: 'shot_recover.png' });

  // 再次恢复应显示更新而非重复新增
  await page.click('a[href="#/settings"]');
  await page.waitForTimeout(600);
  await page.click('button:has-text("从文件夹恢复")');
  await page.waitForTimeout(1500);
  const msg2 = await page.locator('body').innerText();
  const recMsg = (msg2.match(/已从文件夹恢复[^\n]*/) || [''])[0];
  check('重复恢复不产生重复记录', recMsg.includes('新增 0 条'), recMsg);
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(1000);
  const t2 = await page.locator('body').innerText();
  const total = (t2.match(/全部\s*(\d+)/) || ['', '0'])[1];
  check('恢复后总数仍为 2', total === '2', '全部 ' + total);

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r => r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  results.filter(r => !r.ok).forEach(f => console.log('  - ' + f.n + (f.d ? ' :: ' + f.d : '')));

  await browser.close();
  mockServer.close();
  process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('异常:', e); mockServer.close(); process.exit(2); });
