import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig, lanAddresses } from './config.mjs';
import { AuthStore } from './auth.mjs';
import { createProxy, writeJson } from './proxy.mjs';
import { createRouter } from './routes.mjs';
import { serveStatic } from './static.mjs';
import { createHermes } from './hermes.mjs';
import { createHub } from './hub.mjs';
import { createHermesWs } from './hermes-ws.mjs';
import { createDevecoEvents } from './deveco-events.mjs';
import { createClaude } from './claude.mjs';
import { loadAppConfig } from './app-config.mjs';
import { createRemoteClaude } from './claude-remote.mjs';
import { spawnSync } from 'node:child_process';

export const VERSION = '0.1.0';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WEB_ROOT = path.resolve(HERE, '..', 'web');

export function createServer(config) {
  const auth = new AuthStore({
    pairingCodeTtlMs: config.pairingCodeTtlMs,
    tokenTtlMs: config.tokenTtlMs
  });
  const proxy = createProxy(config);
  const hermes = createHermes({
    cli: config.hermesCli,
    ...(config.hermesDbPath ? { dbPath: config.hermesDbPath } : {})
  });
  const hub = createHub();
  const hermesWs = createHermesWs({ url: config.hermesWsUrl, hub });
  const devecoEvents = createDevecoEvents({ proxy, hub });
  const appConfig = loadAppConfig(config.appConfigPath);
  // CLI 路径优先级：--claude-cli > config/agents.json 的 claudeCli > 通用位置自动探测
  const claudeBin = resolveClaudeCli(config.claudeCli || appConfig.claudeCli);
  const claude = createClaude({
    cli: claudeBin?.cli ?? 'claude',
    entry: claudeBin?.entry ?? '',
    cliAvailable: Boolean(claudeBin)
  });
  const claudeNodes = new Map();
  for (const device of appConfig.devices) {
    if (device.type !== 'ssh') continue;
    const node = createRemoteClaude({
      host: device.host,
      user: device.user,
      port: device.port,
      key: device.key,
      cli: device.cli
    });
    node.displayName = device.name;
    node.probe();
    claudeNodes.set(device.id, node);
  }
  const router = createRouter({
    config,
    auth,
    proxy,
    hermes,
    claude,
    claudeNodes,
    agents: appConfig.agents,
    hermesWs,
    hub,
    devecoEvents,
    version: VERSION
  });

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      writeJson(res, 400, { error: 'bad_request' });
      return;
    }

    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');

    try {
      const handled = await router.handle(req, res, url);
      if (handled) return;

      const staticPath = url.pathname === '/' ? '/index.html' : url.pathname;
      const served = serveStatic(WEB_ROOT, staticPath, res, {
        fallbackToIndex: !path.extname(staticPath) || staticPath.endsWith('.html')
      });
      if (!served) writeJson(res, 404, { error: 'not_found' });
    } catch (error) {
      if (!res.headersSent) {
        writeJson(res, 500, { error: 'internal_error', detail: String(error?.message ?? error) });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  server.on('listening', () => devecoEvents.ensure());
  server.on('close', () => devecoEvents.stop());

  server.on('clientError', (error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  return { server, auth, proxy, claudeBin, appConfig, claudeNodes };
}

function resolveClaudeCli(preferred) {
  // 只探测通用安装位置；自定义路径用 --claude-cli / CLAUDE_CLI 传入
  const globalNpm = process.env.APPDATA ? path.join(process.env.APPDATA, 'npm') : '';
  const candidates = [
    preferred,
    process.env.CLAUDE_CLI,
    path.join(os.homedir(), '.claude', 'local', 'claude.exe'),
    path.join(os.homedir(), '.claude', 'local', 'claude'),
    globalNpm ? path.join(globalNpm, 'claude.cmd') : '',
    globalNpm ? path.join(globalNpm, 'claude') : '',
    'claude'
  ].filter(Boolean);
  for (const cli of candidates) {
    if (!canRunClaude(cli)) continue;
    return { cli, entry: findClaudeEntry(cli) };
  }
  return null;
}

function canRunClaude(cli) {
  try {
    const entry = findClaudeEntry(cli);
    const result = entry
      ? spawnSync(entry, ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 15000 })
      : spawnSync(`${cli} --version`, { shell: true, stdio: 'ignore', windowsHide: true, timeout: 15000 });
    return result.status === 0;
  } catch {
    return false;
  }
}

function findClaudeEntry(cli) {
  try {
    const dir = path.dirname(cli);
    const candidates = [
      path.join(dir, '..', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
      path.join(dir, '..', '@anthropic-ai', 'claude-code', 'bin', 'claude'),
      path.join(dir, '..', '@anthropic-ai', 'claude-code', 'cli.js')
    ];
    return candidates.find((item) => fs.existsSync(item)) ?? '';
  } catch {
    return '';
  }
}

export function listen(config) {
  const created = createServer(config);
  const { server, auth } = created;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.listenPort, config.listenHost, () => {
      resolve({ ...created, port: server.address().port });
    });
  });
}

function printBanner(config, port, auth, extras = {}) {
  const state = auth.pairingState();
  const lines = [];
  lines.push('');
  lines.push('  AgentRemote网关已启动');
  lines.push(`  版本       : ${VERSION}`);
  lines.push(`  上游服务   : ${config.upstreamBaseUrl}`);
  lines.push(`  监听地址   : ${config.listenHost}:${port}`);
  if (config.pairingRequired === false) {
    lines.push('  配对       : 已关闭（手机打开页面即自动连接）');
  } else {
    lines.push(`  配对码     : ${auth.code}（${Math.round((state.expiresAt - Date.now()) / 60000)} 分钟内有效）`);
  }
  lines.push('');
  lines.push('  手机访问地址（同一局域网）：');
  const addresses = lanAddresses();
  if (addresses.length === 0) {
    lines.push('    未检测到局域网地址，请检查网络连接');
  } else {
    const preferred = addresses.filter((item) => item.address === config.announce);
    const rest = addresses.filter((item) => item.address !== config.announce);
    for (const item of [...preferred, ...rest]) {
      const mark = item.address === config.announce ? '  ← 推荐' : '';
      lines.push(`    http://${item.address}:${port}   (${item.iface})${mark}`);
    }
    if (config.announce && preferred.length === 0) {
      lines.push(`    注意：--announce ${config.announce} 未在本机网卡上找到，手机请改用上面的地址`);
    }
  }
  lines.push('');
  lines.push('  环境检查   :');
  const cfgFile = String(extras.appConfig?.file ?? '');
  lines.push(`    agent 配置 : ${cfgFile}${cfgFile && fs.existsSync(cfgFile) ? '' : '（未找到，用内置默认：三个本机 agent、无远程设备）'}`);
  lines.push(`    Claude CLI : ${extras.claudeBin ? `已找到（${extras.claudeBin.cli}）` : '未找到——本机发送不可用；用 --claude-cli 指定，或在 config/agents.json 填 claudeCli'}`);
  const nodes = extras.claudeNodes ? [...extras.claudeNodes.values()] : [];
  lines.push(nodes.length
    ? `    远程节点   : ${nodes.map((node) => node.displayName ?? node.host).join('、')}（可达性后台探测，手机页签可看只读/可写）`
    : '    远程节点   : 无（需要远程设备就在 config/agents.json 的 devices 里加 type=ssh）');
  lines.push('');
  lines.push('  提示：如上游口令变更或服务重启，请同步设置 DEVECO_SERVER_PASSWORD。');
  lines.push('');
  console.log(lines.join('\n'));
}

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(`[mobile-remote] ${error.message}`);
    process.exit(1);
    return;
  }

  try {
    const { server, port, ...rest } = await listen(config);
    printBanner(config, port, rest.auth, rest);

    const shutdown = () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 2000).unref();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    console.error(`[mobile-remote] 启动失败: ${String(error?.message ?? error)}`);
    process.exit(1);
  }
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  main();
}
