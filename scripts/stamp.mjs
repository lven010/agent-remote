// 给前端模块的相对 import 打上版本参数，避免手机端继续使用缓存里的旧脚本。
// 用法：改完 web/ 下的代码后，先 bump web/index.html 与 web/sw.js 里的 BUILD，再执行 npm run stamp。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', 'web');
const INDEX = path.join(ROOT, 'index.html');

const indexHtml = fs.readFileSync(INDEX, 'utf8');
const match = /main\.mjs\?v=([\w.-]+)/.exec(indexHtml);
if (!match) {
  console.error('[stamp] 没在 index.html 里找到 main.mjs?v=… 版本号');
  process.exit(1);
}
const build = match[1];

const pattern = /(from\s+')(\.\.?\/[^']*\.mjs)(\?v=[^']*)?(')/g;
let changed = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (!entry.name.endsWith('.mjs')) continue;
    const source = fs.readFileSync(full, 'utf8');
    const next = source.replace(pattern, (_, head, spec, _old, tail) => `${head}${spec}?v=${build}${tail}`);
    if (next !== source) {
      fs.writeFileSync(full, next, 'utf8');
      changed += 1;
      console.log(`[stamp] ${path.relative(ROOT, full)}`);
    }
  }
}

walk(path.join(ROOT, 'src'));
console.log(`[stamp] build=${build}，更新 ${changed} 个文件`);
