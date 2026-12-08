/**
 * Excel 成绩单「数字分列」验证。
 *
 * 验证要点：
 * - 总分拆成「总得分」「满分」两列
 * - 所有分数为真正的数字类型（Excel 中可直接求和、排序、筛选）
 * - 各维度得分/满分也拆成两列
 */
const { chromium } = require('playwright');
const http = require('http');
const path = require('path');
const os = require('os');
const fs = require('fs');

const PORT = 4177;
const srv = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  let b = '';
  req.on('data', c => (b += c));
  req.on('end', () => {
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({
      score:'70/100',maxScore:'100',numericScore:70,gradeLevel:'中等',
      verdict:'基础题失分较多。',summary:'评语',strengths:['优点'],weaknesses:['不足'],
      suggestions:'1. 多练习',confidence:90,
      details:[
        {name:'准确性',score:28,maxScore:40,weight:40,feedback:'计算有误'},
        {name:'逻辑思维',score:20,maxScore:30,weight:30,feedback:'思路清晰'},
        {name:'完整规范',score:16,maxScore:20,weight:20,feedback:'第3问未作答'},
        {name:'书写与卷面',score:6,maxScore:10,weight:10,feedback:'书写工整'},
      ]})}}]}));
  });
});

const DL = path.join(os.tmpdir(), 'agp-xl-test');
fs.rmSync(DL, { recursive:true, force:true }); fs.mkdirSync(DL, {recursive:true});

(async () => {
  await new Promise(r => srv.listen(PORT, r));
  const b = await chromium.launch({ channel:'chrome' });
  const ctx = await b.newContext({ acceptDownloads:true });
  const p = await ctx.newPage({ viewport:{width:1600,height:1100} });

  const results=[]; const check=(n,c,d='')=>{results.push({n,ok:!!c,d});console.log(`${c?'PASS':'FAIL'}  ${n}${d?' :: '+d:''}`)};

  await p.goto('http://localhost:3000/#/settings',{waitUntil:'networkidle'});
  await p.waitForTimeout(800);
  await p.click('button:has-text("自定义 OpenAI 兼容接口")'); await p.waitForTimeout(300);
  await p.locator('input[type=password]').fill('sk-x');
  await p.locator('input[placeholder*="api.example.com"]').fill(`http://localhost:${PORT}/v1`);
  await p.locator('input[placeholder*="输入模型 ID"]').fill('m');

  await p.click('a[href="#/upload"]'); await p.waitForTimeout(400);
  for (const n of ['20240101_张三_数学.txt','20240102_李四_数学.txt']) {
    await p.locator('input[type=file]').first().setInputFiles({name:n,mimeType:'text/plain',buffer:Buffer.from('题目','utf-8')});
    await p.waitForTimeout(500);
  }
  await p.click('a[href="#/"]'); await p.waitForTimeout(600);
  await p.click('button:has-text("开始批量批改")'); await p.waitForTimeout(5000);
  await p.click('a[href="#/results"]'); await p.waitForTimeout(1500);

  const dl = p.waitForEvent('download',{timeout:30000});
  await p.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find(x => x.textContent.includes('导出 Excel'));
    btn.click();
  });
  const d = await dl;
  const out = path.join(DL, 'export.xlsx');
  await d.saveAs(out);
  check('导出成功', fs.existsSync(out), d.suggestedFilename());

  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(out);
  const ws = wb.worksheets[0];
  const header = ws.getRow(1).values.filter(Boolean).map(String);
  console.log('\n表头:', header.join(' | '), '\n');

  check('有「总得分」列', header.includes('总得分'), '');
  check('有「满分」列', header.includes('满分'), '');
  check('表头无斜杠格式', !header.some(h => h.includes('/')), '');
  check('各维度拆成得分/满分两列',
    header.includes('准确性-得分') && header.includes('准确性-满分'), '');
  check('列顺序：学号在前、评价在后',
    header[0]==='学号' && header[1]==='姓名' &&
    header[header.length-2]==='总体评价' && header[header.length-1]==='完善建议', '');

  const getCell = (name) => {
    const idx = header.indexOf(name) + 1;
    return ws.getRow(2).values[idx];
  };

  const totalScore = getCell('总得分');
  const totalMax = getCell('满分');

  check('总得分是数字类型', typeof totalScore === 'number', `实际 ${typeof totalScore}`);
  check('满分是数字类型', typeof totalMax === 'number', `实际 ${typeof totalMax}`);
  check('总得分值正确(70)', totalScore === 70, String(totalScore));
  check('满分值正确(100)', totalMax === 100, String(totalMax));

  const dimScore = getCell('准确性-得分');
  const dimMax = getCell('准确性-满分');
  check('维度得分是数字', typeof dimScore === 'number', `${typeof dimScore} = ${dimScore}`);
  check('维度满分是数字', typeof dimMax === 'number', `${typeof dimMax} = ${dimMax}`);

  // 关键：Excel 中能直接求和
  const allDimMax = header.filter(h => h.endsWith('-满分'))
    .reduce((sum, h) => sum + (getCell(h) || 0), 0);
  check('各维度满分之和 = 总分满分（可直接求和）', allDimMax === totalMax, `${allDimMax} vs ${totalMax}`);

  const allDimScore = header.filter(h => h.endsWith('-得分'))
    .reduce((sum, h) => sum + (getCell(h) || 0), 0);
  check('各维度得分之和 <= 总得分', allDimScore <= totalScore, `${allDimScore} vs ${totalScore}`);

  check('学号仍是文本', typeof getCell('学号') === 'string', typeof getCell('学号'));
  check('评价仍是文本', typeof getCell('总体评价') === 'string', typeof getCell('总体评价'));

  // 列宽与换行仍在
  const widths = ws.columns.map(c => c.width);
  check('各列列宽独立', new Set(widths).size === widths.length, widths.join(','));
  check('单元格自动换行', ws.getRow(2).getCell(1).alignment?.wrapText === true, '');

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r=>r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  results.filter(r=>!r.ok).forEach(f=>console.log('  - '+f.n+(f.d?' :: '+f.d:'')));
  await b.close(); srv.close(); fs.rmSync(DL,{recursive:true,force:true});
  process.exit(passed===results.length?0:1);
})().catch(e=>{console.error('异常:',e);srv.close();process.exit(2)});
