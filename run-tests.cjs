/**
 * 统一测试运行器
 *
 * 依次执行全部端到端测试套件，汇总结果。
 * 前置条件：本机已安装 Chrome，且开发服务器已在 http://localhost:3000 运行。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');

const SUITES = [
  { file: 'e2e_check.cjs',   name: '界面与交互' },
  { file: 'e2e_grading.cjs', name: '批改全流程' },
  { file: 'e2e_edge.cjs',    name: '异常场景' },
  { file: 'e2e_persist.cjs', name: '本地持久化' },
  { file: 'e2e_history.cjs', name: '历史记录查询' },
  { file: 'e2e_export.cjs',  name: '导出文件夹' },
  { file: 'e2e_teacher.cjs', name: '教师改分与 Excel' },
  { file: 'e2e_update.cjs',  name: '应用内检查更新' },
  { file: 'e2e_excel.cjs',   name: 'Excel 成绩单数字分列' },
];

const PORT = 3000;

function checkServer() {
  return new Promise((resolve) => {
    const req = http.get(`http://localhost:${PORT}/`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(3000, () => { req.destroy(); resolve(false); });
  });
}

(async () => {
  console.log('');
  console.log('  ============================================');
  console.log('     AutoGrade Pro  端到端测试');
  console.log('  ============================================');
  console.log('');

  const alive = await checkServer();
  if (!alive) {
    console.error(`  [错误] 开发服务器未运行，无法执行测试。`);
    console.error(`         请先启动：npm run dev  （或双击「启动 AutoGrade Pro.bat」）`);
    console.error('');
    process.exit(2);
  }
  console.log(`  服务已就绪：http://localhost:${PORT}`);
  console.log('');

  const results = [];
  let failed = 0;

  for (const s of SUITES) {
    if (!fs.existsSync(s.file)) {
      console.log(`  [跳过] ${s.name}（找不到 ${s.file}）`);
      continue;
    }
    process.stdout.write(`  运行中 ${s.name} ... `);
    const r = spawnSync(process.execPath, [s.file], { encoding: 'utf8' });
    const out = (r.stdout || '') + (r.stderr || '');
    const m = out.match(/通过\s+(\d+)\s*\/\s*(\d+)/);
    if (m && +m[1] === +m[2]) {
      console.log(`通过 ${m[1]}/${m[2]}`);
      results.push({ ...s, passed: +m[1], total: +m[2], ok: true });
    } else {
      console.log('失败');
      failed++;
      results.push({ ...s, passed: m ? +m[1] : 0, total: m ? +m[2] : 0, ok: false });
      const detail = out.split('\n').filter(l => l.trim().startsWith('- '));
      detail.slice(0, 5).forEach(l => console.log(`         ${l.trim()}`));
    }
  }

  // 清理测试过程中生成的截图（每个套件都会截图，不清理会越积越多）
  let cleaned = 0;
  for (const f of fs.readdirSync(process.cwd())) {
    if (/^shot_.*\.png$/.test(f)) {
      try { fs.unlinkSync(f); cleaned++; } catch { /* 忽略占用中的文件 */ }
    }
  }
  if (cleaned > 0) {
    console.log(`  已清理 ${cleaned} 个测试截图`);
    console.log('');
  }

  const passed = results.filter(r => r.ok).length;
  const totalItems = results.reduce((s, r) => s + r.total, 0);

  console.log('');
  console.log('  ============================================');
  console.log(`     套件 ${passed}/${results.length} 通过   断言 ${totalItems} 项`);
  console.log('  ============================================');
  console.log('');

  process.exit(failed > 0 ? 1 : 0);
})();
