/**
 * 一键更新脚本
 *
 * 面向不熟悉命令行的用户：双击即可把 AutoGrade Pro 更新到 GitHub 上的最新版。
 *
 * 工作流程：
 *   1. 检查 Node.js 与 git 是否可用
 *   2. 检查网络与 GitHub 连通性
 *   3. 备份当前配置（不会被覆盖，只是保险）
 *   4. 执行 git pull 拉取最新版
 *   5. 依赖有变化时自动重新安装
 *   6. 汇报更新结果
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const REPO = 'https://github.com/centuryrain1980/Autograding.git';

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m',
  dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m',
  yellow: '\x1b[33m', blue: '\x1b[34m', cyan: '\x1b[36m',
};

const log = (msg = '') => console.log(msg);
const head = (msg) => log(`\n  ${C.bold}${C.cyan}${msg}${C.reset}`);

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    ...opts,
  });
}

function git(...args) {
  return run('git', args);
}

/** 计算文件内容哈希（用于判断依赖是否变化） */
function fileHash(file) {
  try {
    if (!fs.existsSync(file)) return '';
    return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return '';
  }
}

function has(cmd) {
  return run(process.platform === 'win32' ? 'where' : 'which', [cmd]).status === 0;
}


/** 把 ISO 时间转成易读格式 */
function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------- 1. 环境检查 ----------
head('1/5  检查运行环境');

if (!has('node')) {
  log(`  ${C.red}[错误] 未找到 Node.js${C.reset}`);
  log(`         请先安装 Node.js 18 或更高版本： https://nodejs.org/`);
  process.exit(1);
}
const nodeVer = run('node', ['-v']).stdout.trim();
log(`  ${C.green}OK${C.reset}  Node.js ${nodeVer}`);

if (!has('git')) {
  log(`  ${C.red}[错误] 未找到 Git${C.reset}`);
  log(`         请先安装 Git： https://git-scm.com/downloads`);
  log(`         ${C.dim}（更新功能需要 Git 才能拉取新版）${C.reset}`);
  process.exit(1);
}
const gitVer = run('git', ['--version']).stdout.trim();
log(`  ${C.green}OK${C.reset}  ${gitVer}`);

// ---------- 2. 仓库检查 ----------
head('2/5  检查本地项目');

if (!fs.existsSync(path.join(ROOT, '.git'))) {
  log(`  ${C.yellow}[注意] 当前目录不是 Git 仓库${C.reset}`);
  log('');
  log(`  请改用下面任一方式更新：`);
  log('');
  log(`  ${C.bold}方式一（推荐）：重新下载最新版本${C.reset}`);
  log(`    1. 打开 https://github.com/centuryrain1980/Autograding`);
  log(`    2. 点右上角 ${C.bold}Code${C.reset} → ${C.bold}Download ZIP${C.reset}`);
  log(`    3. 解压后覆盖到当前目录${C.reset}`);
  log(`    ${C.dim}注意：先删除旧目录再解压，避免残留旧文件${C.reset}`);
  log('');
  log(`  ${C.bold}方式二：首次使用 Git${C.reset}`);
  log(`    在本目录打开命令提示符，执行：`);
  log(`    ${C.cyan}git clone ${REPO} AutoGradePro${C.reset}`);
  log(`    ${C.dim}（之后每次更新只需运行本脚本）${C.reset}`);
  process.exit(0);
}

// 远程地址
let remote = git('remote', 'get-url', 'origin').stdout.trim();
if (!remote) {
  git('remote', 'add', 'origin', REPO);
  remote = REPO;
  log(`  ${C.green}OK${C.reset}  已设置远程仓库`);
} else {
  log(`  ${C.green}OK${C.reset}  远程仓库：${C.dim}${remote}${C.reset}`);
}

// 自动探测远程分支（兼容 main / master 等命名）
function detectRemoteBranch() {
  // 1) 列出远程真实存在的分支（最可靠，不受本地缓存影响）
  const ls = git('ls-remote', '--heads', 'origin');
  const branches = (ls.stdout || '')
    .split('\n')
    .map(l => (l.split('refs/heads/')[1] || '').trim())
    .filter(Boolean)
    .filter(b => !b.startsWith('gh-pages/'));

  if (branches.length > 0) {
    if (branches.includes('main')) return 'main';
    if (branches.includes('master')) return 'master';
    return branches[0];
  }

  // 2) 远程列表拿不到时，退回本地记录的 origin/HEAD
  const head = git('symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD').stdout.trim();
  if (head) return head.replace('refs/remotes/origin/', '');

  // 3) 最后兜底
  for (const b of ['main', 'master']) {
    const r = git('ls-remote', '--heads', 'origin', b);
    if ((r.stdout || '').includes('refs/heads/' + b)) return b;
  }
  return 'main';
}
const BRANCH = detectRemoteBranch();
log(`  ${C.green}OK${C.reset}  更新分支：${C.dim}${BRANCH}${C.reset}`);

// 记录更新前的版本与依赖清单指纹
const beforeHash = git('rev-parse', '--short', 'HEAD').stdout.trim();
const lockFile = path.join(ROOT, 'package-lock.json');
const beforeLockHash = fileHash(lockFile);
const beforeDate = formatDate(git('log', '-1', '--format=%cI').stdout.trim());
log(`  ${C.dim}当前版本：${beforeHash}  ${beforeDate}${C.reset}`);

// ---------- 3. 备份配置 ----------
head('3/5  备份本地配置');

const backupDir = path.join(ROOT, '.update-backup');
try {
  fs.mkdirSync(backupDir, { recursive: true });
  let backed = 0;
  for (const f of ['.env.local', '.env.example']) {
    const src = path.join(ROOT, f);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(backupDir, f));
      backed++;
    }
  }
  log(`  ${C.green}OK${C.reset}  已备份 ${backed} 个配置文件到 ${C.dim}.update-backup\\${C.reset}`);
  log(`  ${C.dim}（批改结果存在浏览器里，不受影响，无需备份）${C.reset}`);
} catch (e) {
  log(`  ${C.yellow}跳过${C.reset}  备份失败：${e.message}`);
}

// ---------- 4. 拉取 ----------
head('4/5  从 GitHub 拉取最新版');

const fetchRes = git('fetch', 'origin', BRANCH);
if (fetchRes.status !== 0) {
  log(`  ${C.red}[失败] 无法连接 GitHub${C.reset}`);
  log(`         ${(fetchRes.stderr || fetchRes.stdout || '').trim().split('\n').slice(-3).join('\n         ')}`);
  log('');
  log(`  ${C.dim}可能原因：网络不通，或需要代理。${C.reset}`);
  log(`  ${C.dim}若你使用代理软件，可设置系统代理后重试；`);
  log(`  ${C.dim}或在项目目录执行：git config http.proxy http://127.0.0.1:7890${C.reset}`);
  process.exit(1);
}
log(`  ${C.green}OK${C.reset}  已连接 GitHub`);

const pull = git('pull', '--ff-only', 'origin', BRANCH);
if (pull.status !== 0) {
  const out = (pull.stderr || pull.stdout || '').trim();
  if (/Your local changes|would be overwritten|not possible to merge/i.test(out)) {
    log(`  ${C.yellow}[注意] 本地有未提交的改动，无法直接覆盖更新${C.reset}`);
    log('');
    log(`  ${C.dim}你的改动：${C.reset}`);
    log(out.split('\n').slice(0, 6).map(l => '         ' + l).join('\n'));
    log('');
    log(`  ${C.bold}处理办法（选一个）：${C.reset}`);
    log(`    ${C.bold}A. 保留改动并合并${C.reset}`);
    log(`       git stash        ${C.dim}（暂存本地改动）${C.reset}`);
    log(`       git pull --ff-only origin main`);
    log(`       git stash pop    ${C.dim}（恢复改动，可能需手动解决冲突）${C.reset}`);
    log('');
    log(`    ${C.bold}B. 放弃本地改动，完全用官方版${C.reset}`);
    log(`       git reset --hard origin/main`);
    log(`       ${C.dim}（会丢弃你对代码的修改，批改结果不受影响）${C.reset}`);
  } else {
    log(`  ${C.red}[失败] 更新失败${C.reset}`);
    log(`         ${out.split('\n').slice(-5).join('\n         ')}`);
  }
  process.exit(1);
}

const afterHash = git('rev-parse', '--short', 'HEAD').stdout.trim();
if (afterHash === beforeHash) {
  log(`  ${C.green}已是最新版本${C.reset}  ${C.dim}(${afterHash})${C.reset}`);
} else {
  log(`  ${C.green}更新完成${C.reset}  ${C.dim}${beforeHash} → ${C.bold}${afterHash}${C.reset}`);
  const newLog = git('log', '-1', '--format=%s', 'HEAD').stdout.trim();
  log(`  ${C.dim}本次更新：${newLog}${C.reset}`);
}

// ---------- 5. 依赖 ----------
head('5/5  检查依赖');

const pkgPath = path.join(ROOT, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

// 依赖是否需要重装：用 lock 文件的内容哈希判断，比时间戳可靠
// （git pull 检出文件的时间戳无法反映依赖清单是否真的变了）
const afterLockHash = fileHash(lockFile);
const lockChanged = afterLockHash !== beforeLockHash;
const noModules = !fs.existsSync(path.join(ROOT, 'node_modules'));
const needInstall = noModules || lockChanged;
const reason = noModules
  ? '尚未安装依赖'
  : lockChanged
    ? '依赖清单有变化'
    : '依赖无变化';

log(`  ${C.dim}${reason}${C.reset}`);
if (needInstall) {
  log(`  ${C.yellow}正在安装依赖（可能需要几分钟）...${C.reset}`);
  const inst = run('npm', ['install']);
  if (inst.status !== 0) {
    log(`  ${C.red}[失败] 依赖安装失败${C.reset}`);
    log(`         ${(inst.stderr || '').trim().split('\n').slice(-4).join('\n         ')}`);
    process.exit(1);
  }
  log(`  ${C.green}OK${C.reset}  依赖安装完成`);
} else {
  log(`  ${C.green}OK${C.reset}  依赖已是最新，无需重装`);
}

// ---------- 完成 ----------
const ver = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
log('');
log(`  ${C.bold}${C.green}============================================${C.reset}`);
log(`  ${C.bold}${C.green}   更新完成  ·  v${ver}  ·  ${afterHash}${C.reset}`);
log(`  ${C.bold}${C.green}============================================${C.reset}`);
log('');
log(`  ${C.dim}批改结果与配置都保存在本机，不会因更新而丢失。${C.reset}`);
log(`  ${C.dim}现在可以双击「启动 AutoGrade Pro」使用。${C.reset}`);
log('');
process.exit(0);
