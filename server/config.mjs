import process from 'node:process';
import os from 'node:os';

export const DEFAULT_CONFIG = {
  listenHost: '0.0.0.0',
  listenPort: 8787,
  upstreamBaseUrl: 'http://127.0.0.1:4096',
  upstreamUsername: 'deveco',
  upstreamPassword: '',
  pairingCodeTtlMs: 10 * 60 * 1000,
  tokenTtlMs: 30 * 24 * 60 * 60 * 1000,
  maxBodyBytes: 64 * 1024,
  maxMessageChars: 20000,
  pairingRequired: true
};

function readFlag(argv, name) {
  const withValue = `--${name}=`;
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (item.startsWith(withValue)) return item.slice(withValue.length);
    if (item === `--${name}`) return argv[i + 1] ?? '';
  }
  return undefined;
}

function readNumber(argv, name, fallback) {
  const raw = readFlag(argv, name);
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function readPairing(argv, env) {
  if (argv.includes('--no-pairing')) return false;
  const raw = readFlag(argv, 'pairing');
  if (raw === 'false') return false;
  if (raw === 'true') return true;
  return env.MOBILE_REMOTE_NO_PAIRING === '1' ? false : DEFAULT_CONFIG.pairingRequired;
}

export function loadConfig(argv = process.argv.slice(2), env = process.env) {
  const upstreamPassword = readFlag(argv, 'password') || env.DEVECO_SERVER_PASSWORD || '';

  if (!upstreamPassword) {
    throw new Error(
      'UPSTREAM_PASSWORD_MISSING: 未找到上游口令。请设置 DEVECO_SERVER_PASSWORD 环境变量，或通过 --password 传入。'
    );
  }

  return {
    listenHost: readFlag(argv, 'host') || env.MOBILE_REMOTE_HOST || DEFAULT_CONFIG.listenHost,
    listenPort: readNumber(argv, 'port', Number(env.MOBILE_REMOTE_PORT) || DEFAULT_CONFIG.listenPort),
    upstreamBaseUrl: (readFlag(argv, 'upstream') || env.MOBILE_REMOTE_UPSTREAM || DEFAULT_CONFIG.upstreamBaseUrl).replace(/\/+$/, ''),
    upstreamUsername: readFlag(argv, 'username') || env.DEVECO_SERVER_USERNAME || DEFAULT_CONFIG.upstreamUsername,
    upstreamPassword,
    announce: readFlag(argv, 'announce') || env.MOBILE_REMOTE_ANNOUNCE || '',
    hermesCli: readFlag(argv, 'hermes-cli') || env.HERMES_CLI || 'hermes',
    hermesDbPath: readFlag(argv, 'hermes-db') || env.HERMES_DB_PATH || '',
    hermesSendEnabled: readFlag(argv, 'hermes-send') === 'true' || env.HERMES_SEND_ENABLED === '1',
    hermesWsUrl: readFlag(argv, 'hermes-ws') || env.HERMES_WS_URL || '',
    claudeCli: readFlag(argv, 'claude-cli') || env.CLAUDE_CLI || '',
    appConfigPath: readFlag(argv, 'config') || env.AGENT_REMOTE_CONFIG || '',
    pairingCodeTtlMs: DEFAULT_CONFIG.pairingCodeTtlMs,
    tokenTtlMs: readNumber(argv, 'token-ttl-days', 30) * 24 * 60 * 60 * 1000,
    maxBodyBytes: DEFAULT_CONFIG.maxBodyBytes,
    maxMessageChars: DEFAULT_CONFIG.maxMessageChars,
    pairingRequired: readPairing(argv, env),
    hostName: os.hostname()
  };
}

export function lanAddresses() {
  const result = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name] ?? []) {
      if (info.family === 'IPv4' && !info.internal) {
        result.push({ iface: name, address: info.address });
      }
    }
  }
  return result;
}
