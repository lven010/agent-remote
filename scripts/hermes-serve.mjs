import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import process from 'node:process';

const TOKEN = process.env.HERMES_DASHBOARD_SESSION_TOKEN || crypto.randomBytes(16).toString('hex');
const PORT = Number(process.env.HERMES_SERVE_PORT || 9129);
const HOST = process.env.HERMES_SERVE_HOST || '127.0.0.1';

console.log('[hermes-serve] 启动 hermes serve（首次启动约 15-25 秒）…');
console.log(`[hermes-serve] WS 地址: ws://${HOST}:${PORT}/api/ws?token=${TOKEN}`);

const child = spawn(
  process.env.HERMES_CLI || 'hermes',
  ['serve', '--port', String(PORT), '--host', HOST, '--skip-build'],
  {
    env: { ...process.env, HERMES_DASHBOARD_SESSION_TOKEN: TOKEN },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  }
);

child.stdout.on('data', (chunk) => {
  const text = chunk.toString('utf8');
  process.stdout.write(text);
  if (text.includes('BACKEND_READY')) {
    console.log('[hermes-serve] 就绪，网关可用 --hermes-ws 连接');
  }
});
child.stderr.on('data', (chunk) => {
  process.stderr.write(chunk);
});
child.on('error', (error) => {
  console.error(`[hermes-serve] 启动失败: ${error.message}`);
  process.exit(1);
});
child.on('close', (code) => {
  process.exit(code ?? 0);
});

const shutdown = () => {
  try {
    child.kill();
  } catch {
    // ignore
  }
  setTimeout(() => process.exit(0), 1500).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
