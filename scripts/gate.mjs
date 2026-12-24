#!/usr/bin/env node
// AgentRemote 安全门禁：静态扫描仓库，阻止出现收集本机信息、扫描或爬取类代码。
//
// 用法：
//   node scripts/gate.mjs            人类可读输出
//   node scripts/gate.mjs --json     CI 用 JSON
//
// 豁免：
//   1) 行内注释 `gate-allow: <rule-id>`（同一行或上一行）
//   2) scripts/gate.allow.json 中按文件列出的规则，必须写原因

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARGS = process.argv.slice(2);

function argValue(name) {
  for (let i = 0; i < ARGS.length; i += 1) {
    if (ARGS[i] === `--${name}`) return ARGS[i + 1] ?? null;
    if (ARGS[i].startsWith(`--${name}=`)) return ARGS[i].slice(name.length + 3);
  }
  return null;
}

// --root 只用于门禁自测；正常运行时扫描仓库根目录
const ROOT = path.resolve(argValue('root') || SCRIPT_ROOT);
const ALLOW_FILE = path.join(SCRIPT_ROOT, 'scripts', 'gate.allow.json');

const CODE_EXT = new Set(['.mjs', '.js', '.cjs', '.py', '.java', '.kt', '.sh', '.bash', '.gradle', '.yml', '.yaml', '.xml', '.properties']);
const DOC_EXT = new Set(['.md', '.html', '.css', '.txt', '.svg']);
const CONFIG_EXT = new Set(['.json']);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'build', 'dist', 'keystore', '.gradle', 'coverage']);
const SKIP_FILES = new Set(['config/agents.json', 'package-lock.json']);
const MAX_BYTES = 512 * 1024;

// 允许出现的地址：回环、通配、RFC 5737 文档示例段
const LOOPBACK = /^(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|255\.255\.255\.255|::1)$/;
const EXAMPLE_NET = /^(?:192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/;
const PRIVATE_NET = /^(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})$/;

// 代码里允许访问的本机目录（都是 agent 自身的数据，不是用户隐私）
const ALLOWED_HOME_DIRS = ['.claude', '.hermes', '.ssh', '.local'];
// 代码里允许直接请求的主机
const ALLOWED_HOSTS = new Set([
  'localhost', '127.0.0.1', '::1', '[::1]',
  'example.com', 'www.example.com',
  'github.com', 'raw.githubusercontent.com',
  'shields.io', 'img.shields.io',
  'nodejs.org', 'developer.mozilla.org', 'schemas.android.com'
]);

function ipv4(line) {
  return [...line.matchAll(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/g)]
    .map((m) => m[1])
    .filter((ip) => ip.split('.').every((n) => Number(n) <= 255));
}

const RULES = [
  {
    id: 'no-private-ip',
    scope: 'all',
    title: '硬编码内网地址',
    fix: '改成 RFC 5737 示例地址（192.0.2.x / 198.51.100.x / 203.0.113.x），或从 config/agents.json、环境变量读取',
    check(line) {
      const hits = ipv4(line).filter((ip) => PRIVATE_NET.test(ip));
      return hits.length ? hits.join(', ') : null;
    }
  },
  {
    id: 'no-public-ip',
    scope: 'all',
    title: '硬编码公网地址',
    fix: '主机名或地址应来自配置，不要写死在代码与文档里',
    check(line) {
      const hits = ipv4(line).filter((ip) => !LOOPBACK.test(ip) && !EXAMPLE_NET.test(ip) && !PRIVATE_NET.test(ip));
      return hits.length ? hits.join(', ') : null;
    }
  },
  {
    id: 'no-abs-path',
    scope: 'all',
    title: '本机绝对路径',
    fix: '用 path.join(ROOT, ...) 或相对路径，不要写死任何盘符与用户目录（含用 path.join 拼盘符的写法）',
    check(line) {
      // 同时覆盖 X:\xxx、X:/xxx 与 path.join(盘符, ...) 三种写法，不限具体盘符
      const win = /\b[A-Za-z]:[\\/]/.exec(line) || /\b[A-Za-z]:['"]/.exec(line);
      if (win) return win[0];
      const unix = /\/(?:Users|home)\/[A-Za-z0-9._-]+/.exec(line);
      return unix ? unix[0] : null;
    }
  },
  {
    id: 'no-hardcoded-account',
    scope: 'code',
    title: '写死的默认账号',
    fix: '默认用户名应来自配置或环境变量，不要写死字面量（会把作者本机信息带进仓库）',
    check(line) {
      if (!/\b(?:user|username)\b/i.test(line)) return null;
      const fallback = /\?\?\s*['"]([^'"\s]+)['"]/.exec(line);
      return fallback ? `${fallback[1]}（默认用户名写死）` : null;
    }
  },
  {
    id: 'no-credential-path',
    scope: 'all',
    title: '凭据或隐私目录',
    fix: '只允许读取 agent 自身数据目录；凭据目录不得出现在代码里',
    check(line) {
      const re = /(?:\.ssh|\.aws|\.gnupg|\.kube|\.docker)[\\/]|\.netrc\b|\bCookies\b|\bLogin Data\b|\bkeychain\b|\/\.env\b/;
      const m = re.exec(line);
      return m ? m[0] : null;
    }
  },
  {
    id: 'no-secret',
    scope: 'all',
    title: '疑似密钥或口令',
    fix: '删除密钥；只从环境变量或用户本地配置读取',
    check(line) {
      const patterns = [
        /sk-[A-Za-z0-9_-]{16,}/,
        /ghp_[A-Za-z0-9]{20,}/,
        /AKIA[0-9A-Z]{16}/,
        /(?:password|passwd|secret|token)\s*[:=]\s*['"][^'"\s]{8,}['"]/
      ];
      for (const re of patterns) {
        const m = re.exec(line);
        if (m) return m[0].slice(0, 40);
      }
      return null;
    }
  },
  {
    id: 'no-scan',
    scope: 'all',
    title: '主机或端口扫描',
    fix: '项目只连接配置里声明的设备，不得扫描网段或探测端口',
    check(line) {
      const m = /\b(nmap|masscan|zmap|portscan|port-scanner|端口扫描|扫描网段)\b/i.exec(line);
      return m ? m[0] : null;
    }
  },
  {
    id: 'no-scrape',
    scope: 'code',
    title: '爬取或批量抓取',
    fix: '项目只代理用户自己的 agent 会话，不做网页抓取',
    check(line) {
      const m = /\b(puppeteer|playwright|cheerio|scrapy|jsdom|crawl|scrape|spider|爬取|抓取)\b/i.exec(line);
      return m ? m[0] : null;
    }
  },
  {
    id: 'no-eval',
    scope: 'code',
    title: '动态执行字符串',
    fix: '不要 eval / new Function 执行外部内容',
    check(line) {
      const m = /\beval\s*\(|new\s+Function\s*\(/.exec(line);
      return m ? m[0] : null;
    }
  },
  {
    id: 'no-external-host',
    scope: 'code',
    title: '硬编码外部主机',
    fix: '出站地址应来自配置；文档链接请放到 .md 里',
    check(line) {
      const re = /https?:\/\/([A-Za-z0-9.-]+)/g;
      const bad = [];
      for (const m of line.matchAll(re)) {
        const host = m[1].toLowerCase();
        if (ALLOWED_HOSTS.has(host)) continue;
        if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) && (LOOPBACK.test(host) || EXAMPLE_NET.test(host))) continue;
        bad.push(host);
      }
      return bad.length ? bad.join(', ') : null;
    }
  }
];

// 文件级规则：需要看整个文件才能判断
const FILE_RULES = [
  {
    id: 'no-home-scan',
    title: '遍历用户主目录',
    fix: '只允许访问 .claude / .hermes / .ssh / .local 下的 agent 数据',
    check(text) {
      if (!/homedir\s*\(/.test(text)) return null;
      if (!/(?:readdir|readFile|createReadStream)\s*\(/.test(text)) return null;
      if (ALLOWED_HOME_DIRS.some((dir) => text.includes(dir))) return null;
      return '代码读取 homedir() 下的文件，但没有指向允许的 agent 数据目录';
    }
  },
  {
    id: 'no-exfil',
    title: '读取凭据后外发',
    fix: '禁止把本机凭据、Cookie 或环境变量发往外部',
    check(text) {
      const reads = /(?:\.ssh|\.aws|\.netrc|Cookies|Login Data|process\.env)/.test(text);
      const sends = /(?:fetch\s*\(|https?\.request\s*\(|net\.createConnection\s*\()/.test(text);
      if (reads && sends) return '同一文件里既有敏感读取又有出站请求';
      return null;
    }
  }
];

function loadAllow() {
  try {
    const raw = JSON.parse(fs.readFileSync(ALLOW_FILE, 'utf8'));
    return raw?.files && typeof raw.files === 'object' ? raw.files : {};
  } catch {
    return {};
  }
}

function globToRe(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function allowEntry(allow, relPath) {
  const rules = allow[relPath];
  return Array.isArray(rules) ? rules : [];
}

function isAllowed(allow, relPath, ruleId) {
  const rules = allowEntry(allow, relPath);
  return rules.includes('*') || rules.includes(ruleId);
}

function lineAllows(lines, index, ruleId) {
  const cur = lines[index] ?? '';
  const prev = index > 0 ? lines[index - 1] : '';
  const re = new RegExp(`gate-allow:\\s*${ruleId}\\b`);
  return re.test(cur) || re.test(prev);
}

function listFiles() {
  let tracked = null;
  try {
    tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    tracked = null;
  }

  const out = [];
  if (tracked) {
    for (const rel of tracked) {
      const abs = path.join(ROOT, rel);
      if (!fs.existsSync(abs)) continue;
      if (shouldSkip(rel, abs)) continue;
      out.push(rel);
    }
    return out;
  }

  const walk = (dir, prefix) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(abs, rel);
        continue;
      }
      if (shouldSkip(rel, abs)) continue;
      out.push(rel);
    }
  };
  walk(ROOT, '');
  return out;
}

function shouldSkip(rel, abs) {
  if (SKIP_FILES.has(rel)) return true;
  if (rel === 'scripts/gate.mjs' || rel === 'scripts/gate.allow.json') return true;
  if (rel.startsWith('scripts/gate.allow.json')) return true;
  const ext = path.extname(rel).toLowerCase();
  if (!CODE_EXT.has(ext) && !DOC_EXT.has(ext) && !CONFIG_EXT.has(ext)) return true;
  if (/\.(apk|png|jpe?g|webp|ico|woff2?|ttf|log)$/i.test(rel)) return true;
  try {
    if (fs.statSync(abs).size > MAX_BYTES) return true;
  } catch {
    return true;
  }
  return false;
}

function kindOf(rel) {
  const ext = path.extname(rel).toLowerCase();
  if (CODE_EXT.has(ext)) return 'code';
  if (DOC_EXT.has(ext)) return 'doc';
  return 'config';
}

function scan() {
  const allow = loadAllow();
  const files = listFiles();
  const problems = [];

  for (const rel of files) {
    if (isAllowed(allow, rel, '*')) continue;
    const abs = path.join(ROOT, rel);
    let text = '';
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\u0000')) continue;

    const kind = kindOf(rel);
    const lines = text.split(/\r?\n/);

    for (const rule of RULES) {
      if (rule.scope !== 'all' && rule.scope !== kind) continue;
      if (isAllowed(allow, rel, rule.id)) continue;
      for (let i = 0; i < lines.length; i += 1) {
        const hit = rule.check(lines[i]);
        if (!hit) continue;
        if (lineAllows(lines, i, rule.id)) continue;
        problems.push({ file: rel, line: i + 1, rule: rule.id, title: rule.title, detail: hit, fix: rule.fix, snippet: lines[i].trim().slice(0, 160) });
      }
    }

    if (kind === 'code') {
      for (const rule of FILE_RULES) {
        if (isAllowed(allow, rel, rule.id)) continue;
        const hit = rule.check(text);
        if (hit) problems.push({ file: rel, line: 0, rule: rule.id, title: rule.title, detail: hit, fix: rule.fix, snippet: '' });
      }
    }
  }

  return { files: files.length, problems };
}

function main() {
  const json = ARGS.includes('--json');
  const { files, problems } = scan();

  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: problems.length === 0, files, problems }, null, 2)}\n`);
    process.exitCode = problems.length ? 1 : 0;
    return;
  }

  console.log('AgentRemote 安全门禁');
  console.log(`扫描 ${files} 个文件 · ${RULES.length + FILE_RULES.length} 条规则\n`);

  if (!problems.length) {
    console.log('✔ 通过：没有发现扫描、爬取、凭据收集或信息外发的代码');
    return;
  }

  for (const p of problems) {
    const where = p.line ? `${p.file}:${p.line}` : p.file;
    console.log(`✖ ${where}  [${p.rule}] ${p.title}`);
    if (p.detail) console.log(`  命中：${p.detail}`);
    if (p.snippet) console.log(`  代码：${p.snippet}`);
    console.log(`  修复：${p.fix}\n`);
  }
  console.log(`共 ${problems.length} 处需要处理。豁免请写 gate-allow: <规则名> 或 scripts/gate.allow.json。`);
  process.exitCode = 1;
}

main();
