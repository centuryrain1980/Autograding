/**
 * 导出文件夹功能验证。
 *
 * File System Access API 的目录选择框无法在自动化中操作，
 * 因此这里注入一个模拟的目录句柄，验证「写入文件的完整链路」：
 * 授权 -> 批改 -> 自动写文件 -> 内容正确 -> 刷新后仍可写。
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
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 4122;
const mockServer = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  let b = '';
  req.on('data', c => (b += c));
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      score:'88/100', maxScore:'100', numericScore:88, gradeLevel:'良好',
      verdict:'作答规范，个别细节需订正。', summary:'整体良好。',
      strengths:['步骤完整'], weaknesses:['第1题笔误'], suggestions:'1. 订正第1题',
      details:[{name:'准确性',score:36,maxScore:40,weight:40,feedback:'基本准确',evidence:'x=2'}],
      confidence:93,
    }) } }] }));
  });
});

const TMP_OUT = path.join(os.tmpdir(), 'agp-export-test');
fs.rmSync(TMP_OUT, { recursive: true, force: true });
fs.mkdirSync(TMP_OUT, { recursive: true });

(async () => {
  await new Promise(r => mockServer.listen(PORT, r));
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext();
  const page = await ctx.newPage({ viewport: { width: 1700, height: 1100 } });

  const results = [];
  const check = (n, c, d='') => { results.push({n,ok:!!c,d}); console.log(`${c?'PASS':'FAIL'}  ${n}${d?' :: '+d:''}`); };

  // 在页面加载前注入模拟的 File System Access API
  await page.addInitScript((outDir) => {
    // 真实的 FileSystemHandle 是平台对象，可被 IndexedDB 结构化克隆。
    // mock 用「可序列化的普通对象 + 全局注册表」来模拟这一行为：
    // 对象本身只含字符串/数字（可克隆），方法通过 id 从注册表取回。
    const files = new Map();
    const registry = new Map();
    let seq = 0;
    window.__mockFiles = files;

    // 用原型承载方法：这样对象只有自有数据字段（可被克隆），
    // 而克隆后通过原型链依然具备方法 —— 与真实 FileSystemHandle 行为一致。
    function makeHandle(dirName) {
      const id = 'h' + (++seq);
      registry.set(id, { dirName });
      return Object.assign(Object.create(handleProto), {
        __mock: true,
        id,
        kind: 'directory',
        name: dirName,
      });
    }

    // 从 IndexedDB 读回后，方法需要重新挂上
    const handleProto = {
      async queryPermission() { return 'granted'; },
      async requestPermission() { return 'granted'; },
      async getFileHandle(name) {
        if (!files.has(name)) files.set(name, '');
        return {
          kind: 'file',
          name,
          async createWritable() {
            let buf = '';
            return {
              async write(data) { buf += data; },
              async close() { files.set(name, buf); },
            };
          },
        };
      },
      async getDirectoryHandle() { return makeHandle(this.name); },
      async removeEntry() {},
      values() { return (async function*(){})(); },
    };
    function revive(handle) {
      if (!handle || !handle.__mock) return handle;
      // 从 IndexedDB 读回后，自有字段在，原型丢失，重新挂上原型
      return Object.assign(Object.create(handleProto), handle);
    }
    window.__mockRevive = revive;

    // 模拟真实浏览器的行为：读回的句柄本身带方法（真实平台对象克隆后方法齐全）
    window.showDirectoryPicker = async () => makeHandle('测试导出目录');
    window.__outDir = outDir;
  }, TMP_OUT);

  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  // ---------- 设置页：先配置模型 API ----------
  await page.click('a[href="#/settings"]');
  await page.waitForTimeout(600);
  await page.click('button:has-text("自定义 OpenAI 兼容接口")');
  await page.waitForTimeout(250);
  await page.locator('input[type=password]').fill('sk-export-test');
  await page.locator('input[placeholder*="api.example.com"]').fill(`http://localhost:${PORT}/v1`);
  await page.locator('input[placeholder*="输入模型 ID"]').fill('export-model');
  await page.waitForTimeout(300);

  // ---------- 保存位置 ----------
  const settingsText = await page.locator('body').innerText();
  check('设置页有保存位置区块', settingsText.includes('结果保存位置'), '');
  check('有选择文件夹按钮', await page.locator('button:has-text("选择保存文件夹")').count() > 0);
  check('说明保留浏览器存储兜底', settingsText.includes('浏览器本地存储都会保留一份'), '');

  // 选择文件夹
  await page.click('button:has-text("选择保存文件夹")');
  await page.waitForTimeout(800);
  const afterChoose = await page.locator('body').innerText();
  check('选择后显示文件夹名', afterChoose.includes('测试导出目录'), '');
  check('显示写入说明', afterChoose.includes('批改后自动生成同名 .json 文件'), '');

  // ---------- 批改，验证自动写文件 ----------
  await page.click('a[href="#/upload"]');
  await page.waitForTimeout(400);
  await page.locator('input[placeholder*="例如：高一"]').fill('导出测试批次');
  await page.waitForTimeout(200);
  await page.locator('input[type=file]').first().setInputFiles({
    name: '导出验证.txt', mimeType: 'text/plain', buffer: Buffer.from('题目内容', 'utf-8'),
  });
  await page.waitForTimeout(1000);

  await page.click('a[href="#/"]');
  await page.waitForTimeout(400);
  await page.click('button:has-text("开始批量批改")');
  await page.waitForTimeout(4000);

  // 检查 mock 里是否写入了文件
  const mockFiles = await page.evaluate(() => {
    const out = {};
    for (const [k, v] of window.__mockFiles.entries()) out[k] = v;
    return out;
  });
  const writtenNames = Object.keys(mockFiles);
  check('批改后自动写入文件', writtenNames.length > 0, writtenNames.join(', '));
  check('文件名与作业名一致', writtenNames.some(n => n === '导出验证.txt.json'), writtenNames.join(', '));

  const content = mockFiles['导出验证.txt.json'] ?? '';
  check('文件内容含总分', content.includes('88'), '');
  check('文件内容含结论', content.includes('作答规范'), '');
  check('文件内容含判定依据', content.includes('x=2'), '');
  check('文件内容含批次名', content.includes('导出测试批次'), '');
  check('文件内容含批改时间', content.includes('批改时间'), '');
  check('文件是合法 JSON', (() => { try { JSON.parse(content); return true; } catch { return false; } })(), '');

  // ---------- 结果页 ----------
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(800);
  const resText = await page.locator('body').innerText();
  check('结果页显示文件夹信息', resText.includes('同时写入文件夹'), '');
  check('有保存成绩单到文件夹按钮', await page.locator('button:has-text("保存成绩单到文件夹")').count() > 0);

  // 点保存成绩单
  await page.locator('button:has-text("保存成绩单到文件夹")').click();
  await page.waitForTimeout(1000);
  const mockFiles2 = await page.evaluate(() => {
    const out = {};
    for (const [k, v] of window.__mockFiles.entries()) out[k] = v;
    return out;
  });
  const csvName = Object.keys(mockFiles2).find(n => n.endsWith('.csv'));
  check('成绩单 CSV 已写入', !!csvName, Object.keys(mockFiles2).join(', '));
  if (csvName) {
    check('CSV 含表头', mockFiles2[csvName].includes('文件名') && mockFiles2[csvName].includes('评价结论'), '');
    check('CSV 含数据行', mockFiles2[csvName].includes('导出验证.txt'), '');
    check('CSV 含 BOM', mockFiles2[csvName].charCodeAt(0) === 0xFEFF, '');
  }

  // ---------- 刷新后仍可写（句柄恢复） ----------
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(800);
  const afterReload = await page.locator('body').innerText();
  check('刷新后仍显示文件夹信息', afterReload.includes('同时写入文件夹'), '');

  // ---------- 取消文件夹 ----------
  await page.click('a[href="#/settings"]');
  await page.waitForTimeout(600);
  await page.locator('button:has-text("取消该文件夹")').click();
  await page.waitForTimeout(800);
  const afterCancel = await page.locator('body').innerText();
  check('可取消文件夹设置', afterCancel.includes('选择保存文件夹'), '');
  check('取消后仍保留浏览器存储', afterCancel.includes('浏览器本地存储都会保留一份'), '');

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r => r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  results.filter(r => !r.ok).forEach(f => console.log('  - ' + f.n + (f.d ? ' :: ' + f.d : '')));

  await browser.close();
  mockServer.close();
  fs.rmSync(TMP_OUT, { recursive: true, force: true });
  process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('异常:', e); mockServer.close(); process.exit(2); });
