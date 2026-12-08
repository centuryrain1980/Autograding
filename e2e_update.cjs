/**
 * 应用内「检查更新」功能验证。
 *
 * 覆盖：版本号注入、已是最新、发现新版本、下载按钮、GitHub 限流降级。
 */
const { chromium } = require('playwright');

const FAKE_COMMITS = [
  { sha: 'abc1234def5678', commit: { message: 'feat: 新增班级成绩统计分析\n\n详细说明', author: { date: '2026-12-09T10:30:00Z' } } },
  { sha: '9999888aaa7777', commit: { message: 'fix: 修复导出 Excel 列宽问题', author: { date: '2026-12-08T15:20:00Z' } } },
  { sha: '1111aaaa2222bbb', commit: { message: 'chore: 更新依赖', author: { date: '2026-12-07T09:00:00Z' } } },
];

/** 拦截 GitHub API，返回指定的假响应 */
async function mockGitHub(page, mode, commits, localHash) {
  await page.addInitScript(({ commits, mode, localHash }) => {
    const orig = window.fetch;
    window.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes('api.github.com/repos/centuryrain1980/Autograding/commits')) {
        if (mode === 'ratelimit') {
          return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
            status: 403,
            headers: { 'Content-Type': 'application/json', 'x-ratelimit-remaining': '0' },
          });
        }
        if (mode === 'error') {
          return new Response(JSON.stringify({ message: 'boom' }), {
            status: 500, headers: { 'Content-Type': 'application/json' },
          });
        }
        const payload = mode === 'latest'
          ? [{ sha: localHash + '0000', commit: { message: '当前版本', author: { date: '2026-12-08T09:46:00Z' } } }]
          : commits;
        return new Response(JSON.stringify(payload), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return orig(url, opts);
    };
  }, { commits, mode, localHash });
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const results = [];
  const check = (n, c, d='') => { results.push({n,ok:!!c,d}); console.log(`${c?'PASS':'FAIL'}  ${n}${d?' :: '+d:''}`); };

  // ---------- 场景 1：已是最新 ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage({ viewport: { width: 1500, height: 1200 } });
    // 用真实本地提交哈希，模拟「远端与本地一致」
    const localHash = require('node:child_process')
      .execSync('git rev-parse --short HEAD', { cwd: __dirname, encoding: 'utf8' }).trim();
    await mockGitHub(page, 'latest', FAKE_COMMITS, localHash);
    await page.goto('http://localhost:3000/#/settings', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);

    const t = await page.locator('body').innerText();
    check('设置页有「应用更新」区块', t.includes('应用更新'), '');
    check('有「检查更新」按钮', await page.locator('button:has-text("检查更新")').count() > 0);
    check('显示当前版本号', /当前版本：v\d+\.\d+\.\d+/.test(t), (t.match(/当前版本：[^\n]*/) || [''])[0]);
    check('显示当前提交哈希', /当前版本：.*·\s*[0-9a-f]{7}/.test(t), '');
    check('提示可用 bat 一键更新', t.includes('更新 AutoGrade Pro.bat'), '');

    await page.click('button:has-text("检查更新")');
    await page.waitForTimeout(2500);
    const t2 = await page.locator('body').innerText();
    check('已是最新时给出明确提示', t2.includes('已是最新版本'), '');

    await ctx.close();
  }

  // ---------- 场景 2：发现新版本 ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage({ viewport: { width: 1500, height: 1200 } });
    await mockGitHub(page, 'new', FAKE_COMMITS);
    await page.goto('http://localhost:3000/#/settings', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    await page.click('button:has-text("检查更新")');
    await page.waitForTimeout(2500);

    const t = await page.locator('body').innerText();
    check('发现新版本时提示', t.includes('发现新版本'), '');
    check('显示新版本哈希', t.includes('abc1234'), '');
    check('显示最新更新内容', t.includes('新增班级成绩统计分析'), '');
    check('可展开查看更新列表', t.includes('查看最近'), '');
    check('有「下载最新版 ZIP」按钮', t.includes('下载最新版 ZIP'), '');
    check('有「项目主页」按钮', t.includes('项目主页'), '');
    check('说明更新不会丢数据', t.includes('更新不会丢失'), '');
    check('推荐双击 bat 更新', t.includes('更新 AutoGrade Pro.bat'), '');
    check('有「有新版本」徽标', t.includes('有新版本'), '');

    await ctx.close();
  }

  // ---------- 场景 3：下载按钮可用 ----------
  {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    await mockGitHub(page, 'new', FAKE_COMMITS);
    await page.goto('http://localhost:3000/#/settings', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    await page.click('button:has-text("检查更新")');
    await page.waitForTimeout(2500);

    const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
    await page.click('button:has-text("下载最新版 ZIP")');
    const download = await dl;
    check('点击可下载新版 ZIP', download !== null, download ? download.suggestedFilename() : '未触发');

    await ctx.close();
  }

  // ---------- 场景 4：GitHub 限流降级 ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await mockGitHub(page, 'ratelimit', FAKE_COMMITS);
    await page.goto('http://localhost:3000/#/settings', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    await page.click('button:has-text("检查更新")');
    await page.waitForTimeout(2500);

    const t = await page.locator('body').innerText();
    check('限流时给出友好提示', t.includes('GitHub 接口暂时受限') || t.includes('访问频率受限'), '');
    check('限流时仍可下载 ZIP', t.includes('下载最新版 ZIP'), '');

    await ctx.close();
  }

  // ---------- 场景 5：其他错误降级 ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await mockGitHub(page, 'error', FAKE_COMMITS);
    await page.goto('http://localhost:3000/#/settings', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    await page.click('button:has-text("检查更新")');
    await page.waitForTimeout(2500);

    const t = await page.locator('body').innerText();
    check('接口异常时不崩溃且有提示', t.includes('无法自动检测版本') || t.includes('检查更新失败'), '');
    check('异常时仍提供下载入口', t.includes('下载最新版 ZIP'), '');

    await ctx.close();
  }

  console.log('\n================ 汇总 ================');
  const passed = results.filter(r => r.ok).length;
  console.log(`通过 ${passed} / ${results.length}`);
  results.filter(r => !r.ok).forEach(f => console.log('  - ' + f.n + (f.d ? ' :: ' + f.d : '')));

  await browser.close();
  process.exit(passed === results.length ? 0 : 1);
})().catch(e => { console.error('异常:', e); process.exit(2); });
