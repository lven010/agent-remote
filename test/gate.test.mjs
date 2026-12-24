import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATE = path.join(HERE, '..', 'scripts', 'gate.mjs');

// 样本在运行时拼接，避免门禁把测试文件本身当成违规代码
const IP = ['10', '2', '3', '4'].join('.');
const KEY = 'sk-' + 'abcdefghijklmnopqrstuvwx';
const SCAN = ['n', 'm', 'a', 'p'].join('');
const SCRAPE = ['puppeteer'].join('');
// 盘符用码位拼出（取一个无关字母），仓库里不留下任何具体盘符字面量
const DRIVE = String.fromCharCode(81);
const ABS = DRIVE + ':' + '\\' + 'work' + '\\' + 'x';
// 拼装式绝对路径 path.join(盘符, ...) 曾绕过 no-abs-path，作为回归样本
const JOINED_ABS = "path.join('" + DRIVE + ":', 'ai')";
const ACCOUNT = ['options', 'user'].join('.') + " ?? 'someone'";

function runGate(root) {
  try {
    const out = execFileSync(process.execPath, [GATE, '--root', root, '--json'], { encoding: 'utf8' });
    return { code: 0, out: JSON.parse(out) };
  } catch (error) {
    const raw = String(error.stdout ?? '');
    return { code: error.status ?? 1, out: raw ? JSON.parse(raw) : null };
  }
}

function withDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-remote-gate-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('门禁放行干净文件', () => {
  withDir((dir) => {
    fs.writeFileSync(path.join(dir, 'ok.mjs'), "export const greeting = 'hello';\n");
    const result = runGate(dir);
    assert.equal(result.code, 0);
    assert.equal(result.out.ok, true);
    assert.equal(result.out.problems.length, 0);
  });
});

test('门禁拦住 IP、密钥、扫描、爬取、绝对路径与动态执行', () => {
  withDir((dir) => {
    const sample = [
      `export const host = '${IP}';`,
      `export const key = '${KEY}';`,
      `export function sweep() { return '${SCAN} -p 1-1024 ' + host; }`,
      `export const lib = '${SCRAPE}';`,
      `export const dir = '${ABS}';`,
      "export function go(src) { eval(src); }",
      `export const cli = ${JOINED_ABS};`,
      `export const who = ${ACCOUNT};`
    ].join('\n');
    fs.writeFileSync(path.join(dir, 'bad.mjs'), sample);

    const result = runGate(dir);
    assert.equal(result.code, 1);
    assert.equal(result.out.ok, false);

    const rules = new Set(result.out.problems.map((item) => item.rule));
    for (const id of ['no-private-ip', 'no-secret', 'no-scan', 'no-scrape', 'no-abs-path', 'no-hardcoded-account', 'no-eval']) {
      assert.ok(rules.has(id), `缺少规则 ${id}`);
    }
  });
});

test('行内豁免只放行指定规则', () => {
  withDir((dir) => {
    fs.writeFileSync(
      path.join(dir, 'sample.mjs'),
      `export const host = '${IP}'; // gate-allow: no-private-ip\nexport const key = '${KEY}';\n`
    );
    const result = runGate(dir);
    const rules = result.out.problems.map((item) => item.rule);
    assert.ok(!rules.includes('no-private-ip'), '行内豁免应生效');
    assert.ok(rules.includes('no-secret'), '未豁免的规则仍应报错');
  });
});
