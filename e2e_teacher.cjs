/**
 * 三项新需求的端到端验证：
 * 1) 硅基流动（及所有厂商）可手动输入模型名
 * 2) 教师可修改评分，导出与统计以修正值为准
 * 3) 导出 Excel 列宽、自动换行、列结构精简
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
const XLSX_READ = null; // 用 exceljs 读取验证

const PORT = 4133;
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
      score:'70/100', maxScore:'100', numericScore:70, gradeLevel:'中等',
      verdict:'模型给出的总体评价。', summary:'模型综合评语。',
      strengths:['优点一'], weaknesses:['不足一'], suggestions:'模型给出的建议。',
      details:[
        {name:'准确性',score:28,maxScore:40,weight:40,feedback:'模型维度评价',evidence:'原句'},
        {name:'逻辑思维',score:20,maxScore:30,weight:30,feedback:'模型维度评价2'},
      ],
      knowledgePoints:[{name:'知识点A',mastery:70,isWeak:false}],
      confidence:90,
    }) } }] }));
  });
});

const DL_DIR = path.join(os.tmpdir(), 'agp-dl');
fs.rmSync(DL_DIR, { recursive: true, force: true });
fs.mkdirSync(DL_DIR, { recursive: true });

(async () => {
  await new Promise(r => mockServer.listen(PORT, r));
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage({ viewport: { width: 1700, height: 1100 } });

  const results = [];
  const check = (n, c, d='') => { results.push({n,ok:!!c,d}); console.log(`${c?'PASS':'FAIL'}  ${n}${d?' :: '+d:''}`); };

  // ============ 需求 1：手动输入模型名 ============
  await page.goto('http://localhost:3000/#/settings', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  await page.click('button:has-text("SiliconFlow")');
  await page.waitForTimeout(600);

  const options = await page.locator('select option').allInnerTexts();
  check('硅基流动模型下拉含「其他」选项', options.some(o => o.includes('其他')), options.slice(-1)[0] || '');

  await page.selectOption('select', '__other__');
  await page.waitForTimeout(500);
  check('选择「其他」后出现手动输入框', await page.locator('input[placeholder*="SiliconFlow"]').count() > 0);
  check('提供硅基流动模型列表链接', await page.locator('a[href*="siliconflow"]').count() > 0);

  const manual = 'Qwen/Qwen3-Next-80B-A3B-Instruct';
  await page.locator('input[placeholder*="SiliconFlow"]').fill(manual);
  await page.waitForTimeout(300);
  await page.click('button:has-text("使用该模型")');
  await page.waitForTimeout(600);
  const afterManual = await page.locator('body').innerText();
  check('可使用手动输入的模型', afterManual.includes(manual), '');
  check('提示当前使用自定义模型', afterManual.includes('当前使用自定义模型'), '');

  // 切回其他厂商验证通用性
  await page.click('button:has-text("DeepSeek")');
  await page.waitForTimeout(500);
  const dsOptions = await page.locator('select option').allInnerTexts();
  check('其他厂商同样有「其他」选项', dsOptions.some(o => o.includes('其他')), '');

  // ============ 准备数据 ============
  await page.click('button:has-text("自定义 OpenAI 兼容接口")');
  await page.waitForTimeout(400);
  await page.locator('input[type=password]').fill('sk-test');
  await page.locator('input[placeholder*="api.example.com"]').fill(`http://localhost:${PORT}/v1`);
  await page.locator('input[placeholder*="输入模型 ID"]').fill('mock-model');
  await page.waitForTimeout(400);

  await page.click('a[href="#/upload"]');
  await page.waitForTimeout(500);
  // 导入两个带学号姓名的文件
  for (const n of ['20240101_张三_数学.txt', '20240102_李四_数学.txt']) {
    await page.locator('input[type=file]').first().setInputFiles({
      name: n, mimeType: 'text/plain', buffer: Buffer.from('题目', 'utf-8'),
    });
    await page.waitForTimeout(600);
  }
  check('导入后能从文件名解析学号姓名',
    await page.locator('text=学号 20240101').count() > 0 &&
    await page.locator('text=姓名 张三').count() > 0, '');

  await page.click('a[href="#/"]');
  await page.waitForTimeout(400);
  await page.click('button:has-text("开始批量批改")');
  await page.waitForTimeout(4000);

  // ============ 需求 2：教师修改评分 ============
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(900);
  let t = await page.locator('body').innerText();
  check('结果表显示模型分数 70', t.includes('70'), '');
  check('未修改时无「教师已修正」标记', !t.includes('教师已修正'), '');

  // 打开详情，修改评分 —— 明确选择「李四」那份（列表第一行）
  const liRow = page.locator('tbody tr').filter({ hasText: '李四' }).first();
  await liRow.locator('button[title="查看详情"]').click();
  await page.waitForTimeout(800);
  check('详情有「教师评分」区块', await page.locator('text=教师评分').count() > 0);
  check('有「修改评分」按钮', await page.locator('button:has-text("修改评分")').count() > 0);
  check('未修改时提示沿用模型结果', (await page.locator('body').innerText()).includes('当前显示模型最终核对结果'), '');

  await page.click('button:has-text("修改评分")');
  await page.waitForTimeout(600);
  check('出现总分输入框', await page.locator('input[type=number]').count() >= 3, '');

  // 修改总分
  await page.locator('input[type=number]').first().fill('88');
  await page.waitForTimeout(200);
  // 修改第一个维度分
  await page.locator('input[type=number]').nth(2).fill('36');
  await page.waitForTimeout(200);
  // 填写修正原因
  await page.locator('input[placeholder*="试卷上第2题"]').fill('教师核对原件后调整');
  await page.waitForTimeout(200);
  await page.click('button:has-text("保存修正")');
  await page.waitForTimeout(900);

  t = await page.locator('body').innerText();
  check('总分已更新为 88', t.includes('88/100'), '');
  check('显示教师已修正标记', t.includes('已修正（导出与统计以此为准）'), '');
  check('显示模型原分对照', t.includes('模型原分'), '');
  check('记录了修改历史', t.includes('修改记录'), '');
  check('保留修正原因', t.includes('教师核对原件后调整'), '');
  check('出现撤销修正按钮', await page.locator('button:has-text("撤销修正")').count() > 0);

  // 关闭弹窗，检查列表
  await page.locator('svg.lucide-x').first().click();
  await page.waitForTimeout(700);
  t = await page.locator('body').innerText();
  check('列表显示修正后分数 88', t.includes('88'), '');
  check('列表显示「教师已修正」', t.includes('教师已修正'), '');

  // ============ 需求 3：导出 Excel ============
  const dl = page.waitForEvent('download', { timeout: 20000 });
  await page.locator('button:has-text("导出 Excel")').click();
  const download = await dl;
  const savedPath = path.join(DL_DIR, 'export.xlsx');
  await download.saveAs(savedPath);
  check('导出的是 .xlsx 文件', download.suggestedFilename().endsWith('.xlsx'), download.suggestedFilename());

  // 用 exceljs 读取验证
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(savedPath);
  const ws = wb.worksheets[0];
  const header = ws.getRow(1).values.filter(Boolean).map(String);
  check('Excel 表头含学号', header.includes('学号'), header.join('|'));
  check('Excel 表头含姓名', header.includes('姓名'), '');
  check('Excel 表头含各维度评分', header.includes('准确性-得分') && header.includes('逻辑思维-得分'), '');
  check('Excel 表头含总得分与满分两列', header.includes('总得分') && header.includes('满分'), '');
  check('Excel 表头含总体评价', header.includes('总体评价'), '');
  check('Excel 表头含完善建议', header.includes('完善建议'), '');
  check('表头不含斜杠格式', !header.some(h => h.includes('/')), '');
  check('列结构精简（仅学号/姓名/维度得分/满分/总得分/满分/评价/建议）',
    header[0] === '学号' && header[1] === '姓名' &&
    header[header.length - 4] === '总得分' &&
    header[header.length - 3] === '满分' &&
    header[header.length - 2] === '总体评价' &&
    header[header.length - 1] === '完善建议',
    `实际 ${header.length} 列: ${header.join('|')}`);
  check('不含多余信息列',
    !header.some(h => ['失分点','优点','不足','置信度','教师批注','使用模型','批改时间','批次','状态','文件名'].includes(h)),
    header.join('|'));

  // 列宽
  const widths = ws.columns.map(c => c.width);
  check('学号列有列宽设置', widths[0] > 0, `w=${widths[0]}`);
  check('各列列宽独立（未被合并）',
    new Set(widths).size === widths.length, `widths=${widths.join(',')}`);
  const verdictCol = widths[widths.length - 2];
  const dimCol = widths[2];
  check('评价列列宽明显更宽', verdictCol > dimCol, `评价=${verdictCol} 维度=${dimCol}`);

  // 自动换行
  const wrap = ws.getRow(2).getCell(1).alignment?.wrapText;
  check('单元格设置自动换行', wrap === true, String(wrap));

  // 冻结表头
  check('冻结首行', ws.views && ws.views[0]?.state === 'frozen', JSON.stringify(ws.views));

  // 数据内容
  const allRows = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    // exceljs 的 row.values 是 1-based 稀疏数组，直接按列号取值
    const row = ws.getRow(r);
    const arr = [];
    arr.__rowNum = r;
    for (let c = 1; c <= header.length; c++) {
      const v = row.getCell(c).value;
      arr.push(v === undefined || v === null ? '' : v);
    }
    allRows.push(arr);
  }
  const zhangRow = allRows.find(r => r[0] === '20240101');
  const liRow2 = allRows.find(r => r[0] === '20240102');
  // 从工作簿直接按列名取原始值（保留数字类型，不经字符串转换）
  const cellOf = (row, name) => {
    const idx = header.indexOf(name) + 1;
    if (!row) return undefined;
    const raw = ws.getRow(row.__rowNum).getCell(idx).value;
    return raw === undefined || raw === null ? undefined : raw;
  };
  check('学号列有值', !!zhangRow, JSON.stringify(allRows.map(r=>r[0])));
  check('姓名列有值', zhangRow && zhangRow[1] === '张三', zhangRow ? zhangRow[1] : '');
  check('被修改的那份总分为教师修正值 88（数字）', cellOf(liRow2, '总得分') === 88, String(cellOf(liRow2, '总得分')));
  check('被修改的维度用教师修正值 36（数字）', cellOf(liRow2, '准确性-得分') === 36, String(cellOf(liRow2, '准确性-得分')));
  check('满分列为数字 100', cellOf(liRow2, '满分') === 100, String(cellOf(liRow2, '满分')));
  check('未修改的那份保持模型分 70（数字）', cellOf(zhangRow, '总得分') === 70, String(cellOf(zhangRow, '总得分')));
  check('导出中不含被撤销的旧分数混入', cellOf(liRow2, '总得分') !== 70, String(cellOf(liRow2, '总得分')));

  // 统计口径：仪表板平均分应为修正后的
  await page.click('a[href="#/"]');
  await page.waitForTimeout(800);
  const dash = await page.locator('body').innerText();
  const avgMatch = dash.match(/平均分\s*\n?\s*([\d.]+)/);
  // 一份改成 88、另一份保持 70，平均应为 79（若仍用旧值 70 则会是 70）
  check('仪表板平均分基于修正值', avgMatch && Math.abs(parseFloat(avgMatch[1]) - 79) < 0.5,
    avgMatch ? avgMatch[1] : '未找到');

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r => r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  results.filter(r => !r.ok).forEach(f => console.log('  - ' + f.n + (f.d ? ' :: ' + f.d : '')));

  await browser.close();
  mockServer.close();
  fs.rmSync(DL_DIR, { recursive: true, force: true });
  process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('异常:', e); mockServer.close(); process.exit(2); });
