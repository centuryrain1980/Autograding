/**
 * 端到端 UI 验证脚本
 * 逐页检查渲染、关键元素、交互与控制台错误。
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

const BASE = 'http://localhost:3000/';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', e => pageErrors.push(e.message));

  const results = [];
  const check = (name, cond, detail = '') => {
    results.push({ name, ok: !!cond, detail });
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' :: ' + detail : ''}`);
  };

  // ---------- 1. 仪表盘 ----------
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  check('仪表盘标题渲染', await page.locator('h2:has-text("仪表盘")').count() > 0);
  check('侧边栏导航存在', await page.locator('nav a').count() === 5);
  check('统计卡片存在', await page.locator('text=文件总数').count() > 0);
  check('平均分卡片', await page.locator('text=平均分').count() > 0);
  check('未配置Key时给出提示', await page.locator('text=尚未配置 API Key').count() > 0);
  check('开始批改按钮被禁用(无key)', await page.locator('button:has-text("开始批量批改")').isDisabled());
  await page.screenshot({ path: 'shot_dashboard.png' });

  // ---------- 2. 设置页：模型厂商 ----------
  await page.click('a[href="#/settings"]');
  await page.waitForTimeout(600);
  check('设置页标题', await page.locator('h2:has-text("系统设置")').count() > 0);
  const domesticCards = await page.locator('text=国内厂商').count();
  check('国内厂商分组存在', domesticCards >= 8, `找到 ${domesticCards} 个国内厂商分组`);
  const allText = await page.locator('body').innerText();
  const expected = ['阿里云百炼', 'DeepSeek', '智谱 GLM', '月之暗面 Kimi', '火山方舟', '腾讯混元', 'MiniMax', 'SiliconFlow', 'Google Gemini'];
  const missing = expected.filter(n => !allText.includes(n));
  check('9 家厂商全部可见', missing.length === 0, missing.length ? '缺少: ' + missing.join(',') : '全部存在');
  check('已下线模型不再出现', !allText.includes('deepseek-chat') && !allText.includes('gemini-2.5-flash'));
  // 读取下拉中所有 option 的 value（即真正的模型 ID）与 label
  const readOptions = async () => {
    return page.$$eval('select option', els => els.map(e => ({
      value: e.getAttribute('value') || '',
      label: e.textContent || '',
    })));
  };

  // 默认选中 DashScope，应出现新版通义千问模型
  let opts = await readOptions();
  let ids = opts.map(o => o.value).join(' | ');
  let labels = opts.map(o => o.label).join(' | ');
  check(
    '新模型ID出现在下拉中',
    ids.includes('qwen3.7-max') && ids.includes('qwen3-vl-plus'),
    ids.slice(0, 100),
  );
  check(
    '已下线模型不在下拉中',
    !ids.includes('deepseek-chat') && !ids.includes('gemini-2.5-flash'),
  );
  check('视觉模型有明确标注', /支持视觉|视觉专用/.test(labels));

  // 切到 DeepSeek 后应出现 V4 系列
  await page.click('button:has-text("DeepSeek")');
  await page.waitForTimeout(400);
  opts = await readOptions();
  ids = opts.map(o => o.value).join(' | ');
  labels = opts.map(o => o.label).join(' | ');
  check(
    'DeepSeek 使用 V4 系列新模型',
    ids.includes('deepseek-v4-pro') && !ids.includes('deepseek-chat'),
    ids.slice(0, 100),
  );
  check('DeepSeek-Flash 标注支持图片', labels.includes('支持图片'));

  // 切到智谱，验证另一家厂商
  await page.click('button:has-text("智谱 GLM")');
  await page.waitForTimeout(400);
  opts = await readOptions();
  ids = opts.map(o => o.value).join(' | ');
  check('智谱模型为 GLM-5 系列', ids.includes('glm-5.1'), ids.slice(0, 80));
  check('API Key 输入框', await page.locator('input[type=password]').count() > 0);
  check('Base URL 输入框', await page.locator('input[placeholder*="api.example.com"]').count() > 0);
  check('测试连接按钮', await page.locator('button:has-text("测试连接")').count() > 0);
  check('厂商卡片显示模型数量', /个模型/.test(allText));
  await page.screenshot({ path: 'shot_settings.png', fullPage: true });

  // ---------- 3. 切换厂商，验证 Base URL 自动更新 ----------
  await page.click('button:has-text("智谱 GLM")');
  await page.waitForTimeout(400);
  const baseUrl1 = await page.locator('input[placeholder*="api.example.com"]').inputValue();
  check('切换智谱后 Base URL 自动更新', baseUrl1.includes('bigmodel'), baseUrl1);

  await page.click('button:has-text("DeepSeek")');
  await page.waitForTimeout(400);
  const baseUrl2 = await page.locator('input[placeholder*="api.example.com"]').inputValue();
  check('切换 DeepSeek 后 Base URL 自动更新', baseUrl2.includes('deepseek'), baseUrl2);

  const modelVal = await page.locator('select').first().inputValue();
  check('模型随厂商切换', modelVal.includes('deepseek'), modelVal);

  // ---------- 4. 评分标准页：结构化维度 ----------
  await page.click('a[href="#/rubric"]');
  await page.waitForTimeout(600);
  check('评分标准页标题', await page.locator('h2:has-text("评分标准设置")').count() > 0);
  check('参考答案输入区', await page.locator('textarea').count() >= 2);
  check('权重合计显示', await page.locator('text=/权重合计\\s*100%/').count() > 0);
  const dimNames = await page.locator('input[placeholder*="维度名称"]').count();
  check('4个默认评分维度', dimNames === 4, `实际 ${dimNames}`);
  check('复核开关存在', await page.locator('input[type=checkbox]').count() > 0);
  await page.screenshot({ path: 'shot_rubric.png', fullPage: true });

  // 测试添加维度
  await page.click('button:has-text("添加维度")');
  await page.waitForTimeout(300);
  check('可添加新维度', await page.locator('input[placeholder*="维度名称"]').count() === 5);

  // 测试删除维度（删掉刚加的空维度）
  const delBtns = page.locator('button[title="删除"]');
  await delBtns.nth(4).click();
  await page.waitForTimeout(300);
  check('可删除维度', await page.locator('input[placeholder*="维度名称"]').count() === 4);

  // ---------- 5. 导入作业页 ----------
  await page.click('a[href="#/upload"]');
  await page.waitForTimeout(500);
  check('导入页标题', await page.locator('h2:has-text("导入作业")').count() > 0);
  check('拖拽上传区', await page.locator('text=拖拽作业文件到此处').count() > 0);
  check('选择文件按钮', await page.locator('button:has-text("选择文件")').count() > 0);
  check('导入文件夹按钮', await page.locator('button:has-text("导入文件夹")').count() > 0);
  await page.screenshot({ path: 'shot_upload.png' });

  // ---------- 6. 结果页 ----------
  await page.click('a[href="#/results"]');
  await page.waitForTimeout(500);
  check('结果页标题', await page.locator('h2:has-text("批改记录")').count() > 0);
  check('导出按钮存在', await page.locator('button:has-text("导出")').count() > 0);
  check('空数据提示', await page.locator('text=暂无数据').count() > 0);
  await page.screenshot({ path: 'shot_results.png' });

  // ---------- 7. 刷新后设置持久化 ----------
  await page.click('a[href="#/settings"]');
  await page.waitForTimeout(400);
  await page.locator('input[type=password]').fill('sk-test-persist-12345');
  await page.waitForTimeout(400);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const keyAfter = await page.locator('input[type=password]').inputValue();
  check('API Key 不被持久化(安全)', keyAfter === '', `实际: "${keyAfter}"`);

  await page.click('a[href="#/rubric"]');
  await page.waitForTimeout(500);
  const dimAfter = await page.locator('input[placeholder*="维度名称"]').count();
  check('评分维度配置被持久化', dimAfter === 4, `实际 ${dimAfter}`);

  // ---------- 8. 无控制台错误 ----------
  const realErrors = consoleErrors.filter(e => !/favicon|404 \(Not Found\)|ERR_CONNECTION_CLOSED|ERR_ABORTED|Failed to load resource/i.test(e));
  check('无未处理的控制台错误', realErrors.length === 0, realErrors.slice(0,3).join(' | '));
  check('无未捕获的页面异常', pageErrors.length === 0, pageErrors.slice(0,3).join(' | '));

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r => r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  const failed = results.filter(r => !r.ok);
  if (failed.length) {
    console.log('失败项：');
    failed.forEach(f => console.log('  - ' + f.name + (f.detail ? ' :: ' + f.detail : '')));
  }

  await browser.close();
  process.exit(failed.length ? 1 : 0);
})().catch(err => { console.error('脚本异常:', err); process.exit(2); });
