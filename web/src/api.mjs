import { store } from './state.mjs?v=20261224d';
import { segmentsFromParts, textOf } from './segments.mjs?v=20261224d';

const ERROR_MESSAGES = {
  unauthorized: '登录状态已失效，请重新配对',
  bad_code: '配对码不正确',
  code_expired: '配对码已过期，请在电脑上重新生成',
  code_locked: '错误次数过多，请在电脑上重新生成配对码',
  upstream_unreachable: '电脑上的 DevEco Code 服务未运行',
  upstream_timeout: '电脑端响应超时',
  upstream_error: '电脑端返回错误',
  empty_message: '消息内容为空',
  message_too_long: '消息过长',
  bad_upstream_path: '请求被拒绝',
  payload_too_large: '请求内容过大',
  not_found: '接口不存在',
  bad_json: '请求格式错误',
  hermes_send_disabled: 'Hermes 暂不支持在手机上发指令（发送通道未启用）',
  hermes_unavailable: '找不到 Hermes 会话库，请确认 Hermes 已安装并运行过',
  hermes_timeout: 'Hermes 执行超时',
  hermes_failed: 'Hermes 执行失败',
  claude_cli_missing: '本机未找到 claude 命令，暂不支持发送',
  claude_subagent_readonly: '子代理会话只读，请在主会话里继续',
  claude_timeout: 'Claude Code 执行超时',
  claude_failed: 'Claude Code 执行失败'
};

export function describeError(codeOrPayload) {
  if (!codeOrPayload) return '未知错误';
  if (typeof codeOrPayload === 'string') return ERROR_MESSAGES[codeOrPayload] ?? codeOrPayload;
  const code = codeOrPayload.error;
  if (code && ERROR_MESSAGES[code]) {
    const status = codeOrPayload.status ? `(${codeOrPayload.status})` : '';
    return `${ERROR_MESSAGES[code]}${status}`;
  }
  if (code) return code;
  return '未知错误';
}

function authHeaders() {
  const token = store.state.token;
  return token ? { authorization: `Bearer ${token}` } : {};
}

async function request(path, options = {}) {
  const init = {
    method: options.method ?? 'GET',
    headers: { accept: 'application/json', ...authHeaders() },
    signal: options.signal
  };
  if (options.body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new RemoteError('offline', '无法连接到电脑，请检查是否在同一局域网');
  }

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (response.status === 401) {
    throw new RemoteError('unauthorized', ERROR_MESSAGES.unauthorized, 401);
  }
  if (!response.ok) {
    const code = payload?.error ?? `http_${response.status}`;
    throw new RemoteError(code, describeError(payload), response.status);
  }
  return payload;
}

export class RemoteError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

let backend = ['hermes', 'claude'].includes(store.state.backend) ? store.state.backend : 'deveco';

export function getBackend() {
  return backend;
}

export function setBackend(next) {
  backend = next === 'hermes' || next === 'claude' ? next : 'deveco';
  store.set({ backend, sessions: [], sessionsLoaded: false, messages: {}, approvals: [] });
}

let claudeNode = store.state.claudeNode || 'local';

export function getClaudeNode() {
  return claudeNode;
}

export function setClaudeNode(node) {
  claudeNode = typeof node === 'string' && node ? node : 'local';
  store.set({ claudeNode, sessions: [], sessionsLoaded: false, messages: {}, approvals: [] });
}

function withClaudeNode(url) {
  if (backend !== 'claude' || claudeNode === 'local') return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}node=${encodeURIComponent(claudeNode)}`;
}

let hermesProfile = store.state.hermesProfile || 'default';

export function getHermesProfile() {
  return hermesProfile;
}

export function setHermesProfile(profile) {
  hermesProfile = profile || 'default';
  store.set({ hermesProfile, sessions: [], sessionsLoaded: false, messages: {}, approvals: [] });
}

let workspace = store.state.workspace || '';

export function getWorkspace() {
  return workspace;
}

export function setWorkspace(dir) {
  workspace = typeof dir === 'string' ? dir : '';
  store.set({ workspace, sessions: [], sessionsLoaded: false, messages: {}, approvals: [] });
}

function withWorkspace(url) {
  if (backend !== 'deveco' || !workspace) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}directory=${encodeURIComponent(workspace)}`;
}

export async function listWorkspaces() {
  const payload = await request('/__gw/workspaces');
  const items = Array.isArray(payload?.data) ? payload.data : [];
  const list = items.map((item) => ({
    id: String(item.id ?? item.path ?? ''),
    path: String(item.path ?? ''),
    name: String(item.name ?? item.path ?? '')
  }));
  store.set({ workspaces: list });
  return { items: list, current: String(payload?.current ?? '') };
}

function withProfile(url) {
  if (backend !== 'hermes') return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}profile=${encodeURIComponent(hermesProfile)}`;
}

function base() {
  if (backend === 'hermes') return '/__gw/hermes';
  if (backend === 'claude') return '/__gw/claude';
  return '/__gw';
}

export async function fetchInfo() {
  return request('/__gw/info');
}

export async function pair(code, device) {
  const result = await request('/__gw/pair', { method: 'POST', body: { code, device } });
  store.set({ token: result.token, host: result.host ?? null, connection: 'connected', lastError: '' });
  return result;
}

export async function rotatePairingCode() {
  return request('/__gw/pair/rotate', { method: 'POST', body: {} });
}

export async function fetchQuota() {
  return request('/__gw/quota');
}

export function quotaText(quota) {
  const hourly = quota?.hourly;
  if (!hourly || hourly.enabled === false || !hourly.total) return '';
  const pct = Math.max(0, Math.min(100, Math.round((Number(hourly.remaining) / Number(hourly.total)) * 100)));
  return `${pct}% · ${shortAmount(hourly.remaining)}`;
}

export function quotaTitle(quota) {
  const hourly = quota?.hourly;
  if (!hourly || hourly.enabled === false) return '';
  const reset = hourly.nextResetTime ? `${hourly.nextResetTime} 重置` : '';
  return `剩余 ${shortAmount(hourly.remaining)} / ${shortAmount(hourly.total)}${reset ? '，' + reset : ''}`;
}

function shortAmount(value) {
  const n = Number(value) || 0;
  if (n >= 1e8) return `${(n / 1e8).toFixed(1)}亿`;
  if (n >= 1e4) return `${Math.round(n / 1e4)}万`;
  return String(Math.round(n));
}

export async function fetchHealth() {
  if (backend === 'hermes') return request('/__gw/hermes/status');
  if (backend === 'claude') return request(withClaudeNode('/__gw/claude/session?limit=1'));
  return request('/__gw/health');
}

export async function getSession(sessionId) {
  const payload = await request(withClaudeNode(withWorkspace(withProfile(`${base()}/session/${sessionId}`))));
  return normalizeSession(payload?.info ?? payload);
}

function permissionTitle(kind) {
  switch (kind) {
    case 'external_directory':
      return '访问项目外目录';
    case 'bash':
      return '执行命令';
    case 'edit':
    case 'write':
      return '修改文件';
    case 'webfetch':
      return '访问网页';
    case 'doom_loop':
      return '重复操作确认';
    default:
      return kind ? `需要确认：${kind}` : '需要确认的操作';
  }
}

// 兼容两种上游结构：permission.updated（info 对象）与 permission.asked（扁平对象，permission 是类型字符串）
export function normalizePermission(raw) {
  const info = raw?.info && typeof raw.info === 'object' ? raw.info : raw;
  if (!info || typeof info !== 'object') return null;
  const id = typeof info.id === 'string' ? info.id : '';
  const sessionId = String(info.sessionID ?? info.sessionId ?? '');
  if (!id || !sessionId) return null;
  const kind = typeof info.permission === 'string' ? info.permission : typeof info.type === 'string' ? info.type : '';
  const patterns = Array.isArray(info.patterns) ? info.patterns : Array.isArray(info.pattern) ? info.pattern : [];
  const metadata = info.metadata && typeof info.metadata === 'object' ? info.metadata : {};
  const detail =
    (typeof metadata.command === 'string' && metadata.command) ||
    (typeof metadata.filepath === 'string' && metadata.filepath) ||
    (typeof metadata.parentDir === 'string' && metadata.parentDir) ||
    patterns.map(String).join('、');
  return {
    id,
    sessionId,
    kind,
    title: permissionTitle(kind),
    description: detail || '该操作需要你的授权后才会执行。',
    always: Array.isArray(info.always) ? info.always : []
  };
}

export async function listPermissions() {
  const payload = await request(withWorkspace('/__gw/permission'));
  const items = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
  return items.map(normalizePermission).filter(Boolean);
}

export async function listSessions(cursor) {
  const query = new URLSearchParams({ limit: '100' });
  if (cursor) query.set('cursor', cursor);
  const payload = await request(withClaudeNode(withWorkspace(withProfile(`${base()}/session?${query.toString()}`))));
  const items = Array.isArray(payload?.data) ? payload.data : [];
  return { items: items.map(normalizeSession), cursor: payload?.cursor?.next ?? null };
}

export async function listMessages(sessionId, cursor) {
  const query = new URLSearchParams({ limit: '200' });
  if (cursor) query.set('cursor', cursor);
  const payload = await request(withClaudeNode(withWorkspace(withProfile(`${base()}/session/${sessionId}/message?${query.toString()}`))));
  const items = Array.isArray(payload?.data) ? payload.data.map(normalizeMessage) : [];
  return { items, cursor: payload?.cursor?.next ?? null };
}

export async function sendMessage(sessionId, text, extra = {}) {
  return request(withClaudeNode(withWorkspace(withProfile(`${base()}/session/${sessionId}/message`))), {
    method: 'POST',
    body: { text, ...extra }
  });
}

export async function abortSession(sessionId) {
  if (backend !== 'deveco') return { aborted: false, unsupported: true };
  return request(withWorkspace(withProfile(`${base()}/session/${sessionId}/abort`)), { method: 'POST', body: {} });
}

export async function respondPermission(sessionId, permissionId, decision) {
  if (backend !== 'deveco') return { unsupported: true };
  return request(withWorkspace(`${base()}/session/${sessionId}/permission/${permissionId}`), {
    method: 'POST',
    body: { decision }
  });
}

export async function fetchAgentsConfig() {
  const payload = await request('/__gw/agents');
  const items = Array.isArray(payload?.data) ? payload.data : [];
  return items
    .map((item) => ({
      id: String(item.id ?? ''),
      name: String(item.name ?? item.id ?? ''),
      type: String(item.type ?? ''),
      enabled: item.enabled !== false
    }))
    .filter((item) => item.id);
}

export async function listClaudeNodes() {
  const payload = await request('/__gw/claude/nodes');
  const items = Array.isArray(payload?.data) ? payload.data : [];
  return items.map((item) => ({
    id: String(item.id ?? 'local'),
    name: String(item.name ?? item.id ?? '本机'),
    available: item.available !== false,
    readonly: item.readonly === true,
    detail: String(item.detail ?? '')
  }));
}

export async function listProfiles() {
  const payload = await request('/__gw/hermes/profiles');
  const items = Array.isArray(payload?.data) ? payload.data : [];
  return items.map((item) => ({ id: String(item.id ?? 'default'), sessions: Number(item.sessions ?? 0), ok: item.ok !== false }));
}

export async function createSession(profile) {
  const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
  return request(`/__gw/hermes/session${query}`, { method: 'POST', body: {} });
}

export async function fetchHermesModels(profile) {
  const query = profile ? `?profile=${encodeURIComponent(profile)}` : '';
  return request(`/__gw/hermes/models${query}`);
}

export async function setHermesModel(provider, model) {
  return request('/__gw/hermes/model', { method: 'POST', body: { provider, model } });
}

export async function fetchAgents() {
  const payload = await request('/__gw/agent');
  const items = Array.isArray(payload?.data) ? payload.data : [];
  return items.map((item) => ({ id: item.id, name: item.name ?? item.id, mode: item.mode ?? '' }));
}

export function normalizeSession(raw) {
  const time = raw?.time ?? {};
  const archived = raw?.archived ?? time.archived ?? null;
  return {
    id: String(raw?.id ?? ''),
    title: String(raw?.title ?? '未命名会话'),
    agent: String(raw?.agent ?? ''),
    model: raw?.model ?? null,
    directory: String(raw?.directory ?? raw?.location?.directory ?? raw?.path?.cwd ?? ''),
    created: Number(time.created ?? 0),
    updated: Number(time.updated ?? raw?.updated ?? 0),
    archived,
    subagent: raw?.subagent === true,
    status: archived ? 'archived' : 'idle'
  };
}

export function normalizeMessage(raw) {
  const info = raw?.info ?? raw;
  const parts = Array.isArray(raw?.parts) ? raw.parts.map((part) => ({ ...part })) : [];
  const segments = segmentsFromParts(parts);
  return {
    id: String(info?.id ?? ''),
    type: String(info?.type ?? 'text'),
    created: Number(info?.time?.created ?? info?.created ?? 0),
    completed: Number(info?.time?.completed ?? 0) || null,
    role: String(info?.role ?? 'assistant'),
    subagent: raw?.subagent === true || info?.subagent === true,
    parts,
    segments,
    text: textOf(segments)
  };
}

export function createEventStream(handlers, path = '/__gw/event') {
  let controller = null;
  let stopped = false;
  let attempt = 0;
  let timer = null;

  const backoff = () => Math.min(15000, 1000 * 2 ** attempt);

  async function connect() {
    if (stopped) return;
    controller = new AbortController();
    handlers.onStatus?.(attempt === 0 ? 'connecting' : 'reconnecting');

    try {
      const response = await fetch(path, {
        headers: { accept: 'text/event-stream', ...authHeaders() },
        signal: controller.signal
      });

      if (response.status === 401) {
        handlers.onStatus?.('unauthorized');
        stopped = true;
        return;
      }
      if (!response.ok || !response.body) {
        throw new Error(`stream_status_${response.status}`);
      }

      handlers.onStatus?.('connected');
      attempt = 0;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          dispatchBlock(block);
          boundary = buffer.indexOf('\n\n');
        }
      }
    } catch (error) {
      if (stopped || error?.name === 'AbortError') return;
      handlers.onStatus?.('reconnecting');
      attempt += 1;
      timer = setTimeout(connect, backoff());
      return;
    }

    if (!stopped) {
      handlers.onStatus?.('reconnecting');
      attempt += 1;
      timer = setTimeout(connect, backoff());
    }
  }

  function dispatchBlock(block) {
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join('\n');
    try {
      handlers.onEvent?.(JSON.parse(raw));
    } catch {
      handlers.onUnknown?.();
    }
  }

  return {
    start() {
      stopped = false;
      attempt = 0;
      connect();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      controller?.abort();
    }
  };
}
