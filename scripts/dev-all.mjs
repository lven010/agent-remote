import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import process from 'node:process';

const GW_PORT = Number(process.env.GW_PORT || 8787);
const HERMES_PORT = Number(process.env.HERMES_SERVE_PORT || 9129);
const ANNOUNCE = process.env.GW_ANNOUNCE || '';
const TOKEN = process.env.HERMES_DASHBOARD_SESSION_TOKEN || crypto.randomBytes(16).toString('hex');

function probe(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
    socket.setTimeout(800, () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function startHermes() {
  console.log(`[dev:all] 启动 hermes serve :${HERMES_PORT}（首次约 15-25 秒）…`);
  return spawn(process.execPath, ['scripts/hermes-serve.mjs'], {
    env: { ...process.env, HERMES_SERVE_PORT: String(HERMES_PORT), HERMES_DASHBOARD_SESSION_TOKEN: TOKEN },
    stdio: 'inherit',
    windowsHide: true
  });
}

function startGateway() {
  const args = [
    '--disable-warning=ExperimentalWarning',
    'server/index.mjs',
    '--no-pairing',
    '--hermes-ws',
    `ws://127.0.0.1:${HERMES_PORT}/api/ws?token=${TOKEN}`
  ];
  if (ANNOUNCE) args.push('--announce', ANNOUNCE);
  console.log(`[dev:all] 启动网关 :${GW_PORT}${ANNOUNCE ? `（播报地址 ${ANNOUNCE}）` : ''}…`);
  return spawn(process.execPath, args, { stdio: 'inherit', windowsHide: true });
}

const children = [];

async function main() {
  const hermesUp = await probe(HERMES_PORT);
  if (hermesUp) {
    console.log(`[dev:all] :${HERMES_PORT} 已在运行，跳过 hermes serve`);
  } else {
    children.push(startHermes());
  }

  const gatewayUp = await probe(GW_PORT);
  if (gatewayUp) {
    console.log(`[dev:all] :${GW_PORT} 已被占用，跳过网关（如为旧进程请先关闭）`);
  } else {
    children.push(startGateway());
  }

  if (children.length === 0) {
    console.log('[dev:all] 两个服务都已运行，无需启动');
    process.exit(0);
  }

  const shutdown = () => {
    for (const child of children) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  for (const child of children) {
    child.on('close', (code) => {
      console.log(`[dev:all] 子进程退出 code=${code}`);
      shutdown();
    });
  }
}

main();
