// 读取 AgentRemote 的 agent 与设备配置。
// 优先使用 --config / AGENT_REMOTE_CONFIG 指定的文件，否则读 config/agents.json。
// 文件缺失或格式错误时回退到内置默认值（三个本机 agent、无远程设备）。
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_AGENTS = [
  { id: 'deveco', name: 'DevEco Code', type: 'deveco', enabled: true },
  { id: 'hermes', name: 'Hermes', type: 'hermes', enabled: true },
  { id: 'claude', name: 'Claude Code', type: 'claude', enabled: true }
];

const DEFAULT_DEVICES = [{ id: 'local', name: '本机', type: 'local' }];

const AGENT_TYPES = new Set(['deveco', 'hermes', 'claude']);

function normalizeAgent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!id || !AGENT_TYPES.has(type)) return null;
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    type,
    enabled: raw.enabled !== false
  };
}

function normalizeDevice(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!id) return null;
  if (type === 'local') {
    return { id, name: raw.name || '本机', type: 'local' };
  }
  if (type === 'ssh') {
    const host = typeof raw.host === 'string' ? raw.host.trim() : '';
    if (!host) return null;
    return {
      id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : host,
      type: 'ssh',
      host,
      user: typeof raw.user === 'string' ? raw.user : 'root',
      port: Number(raw.port) || 22,
      key: typeof raw.key === 'string' ? raw.key : '~/.ssh/id_ed25519',
      cli: typeof raw.cli === 'string' ? raw.cli : '~/.local/bin/claude'
    };
  }
  return null;
}

export function appConfigPath(explicit) {
  if (explicit && explicit.trim()) return explicit.trim();
  if (process.env.AGENT_REMOTE_CONFIG) return process.env.AGENT_REMOTE_CONFIG;
  return path.join(process.cwd(), 'config', 'agents.json');
}

export function loadAppConfig(explicitPath) {
  const file = appConfigPath(explicitPath);
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    raw = null;
  }
  const agents = Array.isArray(raw?.agents) && raw.agents.length > 0
    ? raw.agents.map(normalizeAgent).filter(Boolean)
    : DEFAULT_AGENTS;
  const devices = Array.isArray(raw?.devices) && raw.devices.length > 0
    ? raw.devices.map(normalizeDevice).filter(Boolean)
    : DEFAULT_DEVICES;
  // claudeCli 只从本机配置读取（config/agents.json 不入库），代码里不写死路径
  const claudeCli = typeof raw?.claudeCli === 'string' ? raw.claudeCli.trim() : '';
  return { file, agents, devices, claudeCli };
}
