import { store } from './state.mjs?v=20261224d';
import { createEventStream, normalizeSession, normalizePermission, getBackend, getHermesProfile, fetchQuota } from './api.mjs?v=20261224d';
import { segmentsFromParts, appendSegment, textOf } from './segments.mjs?v=20261224d';
import { showError } from './ui/toast.mjs?v=20261224d';

import { mount as mountPair } from './views/pair.mjs?v=20261224d';
import { mount as mountSessions } from './views/sessions.mjs?v=20261224d';
import { mount as mountChat } from './views/chat.mjs?v=20261224d';
import { mount as mountSettings } from './views/settings.mjs?v=20261224d';
import { mount as mountWelcome } from './views/welcome.mjs?v=20261224d';

const appRoot = document.getElementById('app');

let currentView = null;
let currentKey = '';
let stream = null;

const ROUTES = [
  { key: 'pair', pattern: /^#\/pair$/, mount: (root) => mountPair(root) },
  { key: 'sessions', pattern: /^#\/sessions$/, mount: (root) => mountSessions(root) },
  { key: 'chat', pattern: /^#\/chat\/([A-Za-z0-9_-]+)$/, mount: (root, match) => mountChat(root, match[1]) },
  { key: 'settings', pattern: /^#\/settings$/, mount: (root) => mountSettings(root) },
  { key: 'welcome', pattern: /^#\/welcome(?:\/([a-z]+))?$/, mount: (root, match) => mountWelcome(root, match[1] ?? 'sessions') }
];

function resolveRoute() {
  const hash = location.hash || '#/sessions';
  for (const route of ROUTES) {
    const match = route.pattern.exec(hash);
    if (match) return { route, match };
  }
  return null;
}

// 第一次进入（或刚配对完）先看引导；看过之后不再打扰
function ensureWelcome() {
  if (!store.state.token || store.state.onboardingSeen) return;
  const hash = location.hash || '';
  if (!hash || hash === '#/' || hash === '#/sessions') {
    location.hash = '#/welcome';
  }
}

function redirectToPair() {
  if (location.hash !== '#/pair') location.hash = '#/pair';
}

function renderRoute(force = false) {
  if (!store.state.token) {
    if (!force && currentKey === 'pair') return;
    redirectToPair();
  }

  ensureWelcome();

  const resolved = resolveRoute();
  if (!resolved) {
    location.hash = '#/sessions';
    return;
  }

  const routeKey = `${resolved.route.key}:${resolved.match[1] ?? ''}`;
  if (!force && routeKey === currentKey) return;

  currentKey = routeKey;
  if (currentView?.unmount) {
    try {
      currentView.unmount();
    } catch (error) {
      console.error(error);
    }
  }
  // 先断开旧视图，避免 mount 期间的状态更新打到已卸载的 DOM 上
  currentView = null;
  appRoot.innerHTML = '';
  try {
    currentView = resolved.route.mount(appRoot, resolved.match);
  } catch (error) {
    appRoot.innerHTML = `<div class="empty"><h2>页面加载失败</h2><p>${String(error?.message ?? error)}</p></div>`;
    currentView = null;
  }
}

function ensureStream() {
  if (stream || !store.state.token) return;
  const backend = getBackend();
  if (backend === 'claude') return; // Claude Code 为只读后端，没有实时事件
  const path =
    backend === 'hermes'
      ? `/__gw/event?backend=hermes&profile=${encodeURIComponent(getHermesProfile())}`
      : '/__gw/event';
  stream = createEventStream({
    onStatus(status) {
      if (status === 'unauthorized') {
        showError('登录状态已失效，请重新配对');
        if (stream) {
          stream.stop();
          stream = null;
        }
        store.resetConnection();
        redirectToPair();
        return;
      }
      if (status === 'connected') {
        store.set({ connection: 'connected' });
        return;
      }
      store.set({ connection: 'reconnecting' });
    },
    onEvent: handleEvent,
    onUnknown() {
      bumpIgnored();
    }
  }, path);
  stream.start();
}

function bumpIgnored() {
  store.set({ ignoredEvents: (store.state.ignoredEvents ?? 0) + 1 });
}

// 会话列表页据此静默重拉：流式期间按 1.2s 节流，避免每个 delta 都触发一次
let lastActivityMark = 0;
function markSessionActivity(sessionId, force = false) {
  const now = Date.now();
  if (!force && now - lastActivityMark < 1200) return;
  lastActivityMark = now;
  store.set({ sessionActivity: { id: sessionId || '', at: now } });
}

function handleEvent(event) {
  const type = typeof event?.type === 'string' ? event.type : '';
  const data = event?.data && typeof event.data === 'object' ? event.data : {};
  const sessionId = sessionIdOf(data);

  switch (type) {
    case 'server.connected':
      store.set({ connection: 'connected' });
      return;
    case 'message.updated':
      if (onMessageUpdated(data)) {
        markSessionActivity(sessionId);
        return;
      }
      break;
    case 'message.part.updated':
      if (onPartUpdated(data)) {
        markSessionActivity(sessionId);
        return;
      }
      break;
    case 'message.part.delta':
      if (onPartDelta(data)) {
        markSessionActivity(sessionId);
        return;
      }
      break;
    case 'session.created':
    case 'session.updated':
      if (onSessionUpsert(data)) return;
      break;
    case 'session.deleted': {
      const deletedId = sessionIdOf(data) || String(data?.info?.id ?? '');
      if (deletedId) {
        const remaining = store.state.sessions.filter((item) => item.id !== deletedId);
        if (remaining.length !== store.state.sessions.length) {
          store.set({
            sessions: remaining,
            currentSessionId: store.state.currentSessionId === deletedId ? '' : store.state.currentSessionId
          });
        }
        return;
      }
      break;
    }
    case 'session.status':
      if (onSessionStatus(data)) return;
      break;
    case 'session.idle':
      if (onSessionIdle(data)) {
        markSessionActivity(sessionId, true);
        return;
      }
      break;
    case 'hermes.status':
      store.set({ hermesStatus: { sessionId: String(data.sessionID ?? ''), text: String(data.text ?? '') } });
      return;
    default:
      break;
  }

  if (type.startsWith('permission') && onPermission(type, data)) return;
  bumpIgnored();
}

function sessionIdOf(data) {
  const id = data?.sessionID ?? data?.info?.sessionID ?? data?.session?.id;
  return typeof id === 'string' && /^[A-Za-z0-9_.:-]{3,}$/.test(id) ? id : '';
}

function onMessageUpdated(data) {
  const info = data?.info;
  const sessionId = sessionIdOf(data);
  if (!info || typeof info.id !== 'string' || !sessionId) return false;

  const message = {
    id: String(info.id),
    role: String(info.role ?? 'assistant'),
    created: Number(info.time?.created ?? Date.now()),
    completed: Number(info.time?.completed ?? 0) || null,
    text: '',
    parts: []
  };
  upsertMessage(sessionId, message);
  return true;
}

function onPartUpdated(data) {
  const part = data?.part;
  const sessionId = sessionIdOf(data);
  if (!part || typeof part.messageID !== 'string' || !sessionId) return false;
  upsertPart(sessionId, part.messageID, part);
  return true;
}

function onPartDelta(data) {
  const sessionId = sessionIdOf(data);
  const messageId = data?.messageID;
  const partId = data?.partID;
  if (!sessionId || typeof messageId !== 'string' || typeof partId !== 'string') return false;
  const field = data.field === 'reasoning' ? 'reasoning' : data.field === 'text' ? 'text' : '';
  if (!field || typeof data.delta !== 'string') return false;

  const current = store.state.messages[sessionId] ?? [];
  let message = current.find((item) => item.id === messageId);
  if (!message) {
    message = { id: messageId, role: 'assistant', created: Date.now(), parts: [], segments: [], text: '', streaming: true };
    upsertMessage(sessionId, message);
  }
  const latest = (store.state.messages[sessionId] ?? []).find((item) => item.id === messageId) ?? message;
  const parts = Array.isArray(latest.parts) ? latest.parts.slice() : [];
  const index = parts.findIndex((item) => item.id === partId);
  if (index === -1) parts.push({ id: partId, type: field, text: data.delta });
  else parts[index] = { ...parts[index], text: `${parts[index].text ?? ''}${data.delta}` };
  writeMessage(sessionId, messageId, { parts, segments: segmentsFromParts(parts), text: joinText(parts), streaming: true });
  return true;
}

function onSessionUpsert(data) {
  const info = data?.info ?? data;
  if (!info || typeof info.id !== 'string' || !/^[A-Za-z0-9_.:-]{3,}$/.test(info.id)) return false;
  const normalized = normalizeSession(info);
  const existing = store.state.sessions.find((item) => item.id === normalized.id);
  const merged = existing
    ? { ...existing, ...normalized, status: existing.status }
    : { ...normalized, status: 'idle' };
  const sessions = existing
    ? store.state.sessions.map((item) => (item.id === merged.id ? merged : item))
    : [merged, ...store.state.sessions];
  sessions.sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
  store.set({ sessions });
  return true;
}

function onSessionStatus(data) {
  const sessionId = sessionIdOf(data);
  if (!sessionId) return false;
  const status = String(data?.status ?? data?.state ?? '');
  const running = status === 'busy' || status === 'running' || status === 'active';
  updateSessionStatus(sessionId, running ? 'running' : 'idle');
  return true;
}

function onSessionIdle(data) {
  const sessionId = sessionIdOf(data);
  if (!sessionId) return false;
  updateSessionStatus(sessionId, 'idle');
  finishStreaming(sessionId);
  const ticks = { ...(store.state.idleTicks ?? {}) };
  ticks[sessionId] = (ticks[sessionId] ?? 0) + 1;
  store.set({ idleTicks: ticks });
  return true;
}

function updateSessionStatus(sessionId, status) {
  const sessions = store.state.sessions.map((item) =>
    item.id === sessionId ? { ...item, status, updated: Date.now() } : item
  );
  store.set({ sessions });
}

function finishStreaming(sessionId) {
  const current = store.state.messages[sessionId];
  if (!current) return;
  const next = current.map((item) => (item.streaming ? { ...item, streaming: false } : item));
  store.set({ messages: { ...store.state.messages, [sessionId]: next } });
}

function onPermission(type, data) {
  if (type.includes('replied') || type.includes('resolved')) {
    const id = String(data?.permissionID ?? data?.permissionId ?? data?.id ?? data?.info?.id ?? '');
    if (!id) return false;
    const remaining = store.state.approvals.filter((item) => item.id !== id);
    if (remaining.length !== store.state.approvals.length) store.set({ approvals: remaining });
    return true;
  }

  const info = normalizePermission(data);
  if (!info) return false;
  if ((store.state.resolvedApprovals ?? []).includes(info.id)) return true;
  if (store.state.approvals.some((item) => item.id === info.id)) return true;
  store.set({ approvals: [...store.state.approvals, info] });
  return true;
}

function upsertMessage(sessionId, message) {
  const current = store.state.messages[sessionId] ?? [];
  const index = current.findIndex((item) => item.id === message.id);
  let next;
  if (index === -1) {
    next = [...current, { ...message, streaming: message.role !== 'user' }];
  } else {
    const existing = current[index];
    next = current.slice();
    next[index] = {
      ...existing,
      ...message,
      parts: message.parts.length > 0 ? message.parts : existing.parts,
      text: message.text || existing.text,
      streaming: existing.streaming
    };
  }
  next.sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
  store.set({ messages: { ...store.state.messages, [sessionId]: next } });
}

function upsertPart(sessionId, messageId, part) {
  const current = store.state.messages[sessionId] ?? [];
  let message = current.find((item) => item.id === messageId);
  if (!message) {
    message = { id: messageId, role: 'assistant', created: Date.now(), parts: [], text: '', streaming: true };
    upsertMessage(sessionId, message);
  }
  const latest = (store.state.messages[sessionId] ?? []).find((item) => item.id === messageId) ?? message;
  const parts = Array.isArray(latest.parts) ? latest.parts.slice() : [];
  const index = parts.findIndex((item) => item.id === part.id);
  if (index === -1) parts.push({ ...part });
  else parts[index] = { ...parts[index], ...part };
  writeMessage(sessionId, messageId, { parts, segments: segmentsFromParts(parts), text: joinText(parts), streaming: true });
}

function writeMessage(sessionId, messageId, patch) {
  const current = store.state.messages[sessionId] ?? [];
  const next = current.map((item) => (item.id === messageId ? { ...item, ...patch } : item));
  store.set({ messages: { ...store.state.messages, [sessionId]: next } });
}

function joinText(parts) {
  return textOf(segmentsFromParts(parts));
}

let activeBackend = getBackend();
let activeProfile = getHermesProfile();
let activeToken = store.state.token;
let quotaTimer = null;

async function refreshQuota() {
  if (!store.state.token) return;
  try {
    store.set({ quota: await fetchQuota() });
  } catch {
    // 额度接口失败不影响主流程，等下一轮
  }
}

store.subscribe((state) => {
  if (!state.token) {
    redirectToPair();
    return;
  }
  // 重新配对后令牌会变，旧事件流已不可用，必须重建
  if (state.token !== activeToken) {
    activeToken = state.token;
    if (stream) {
      stream.stop();
      stream = null;
    }
    refreshQuota();
  }
  const profileChanged = state.hermesProfile !== activeProfile;
  if (state.backend !== activeBackend || profileChanged) {
    activeBackend = state.backend;
    activeProfile = state.hermesProfile;
    if (stream) {
      stream.stop();
      stream = null;
    }
    ensureStream();
  }
  ensureStream();
  if (state.connection === 'connected' && currentKey === 'pair') {
    location.hash = '#/sessions';
    return;
  }
  if (currentView?.update) currentView.update(state);
});

window.addEventListener('hashchange', () => renderRoute(true));

window.addEventListener('online', () => {
  if (stream) {
    stream.stop();
    stream = null;
  }
  if (store.state.token) {
    store.set({ connection: 'reconnecting' });
    ensureStream();
  }
});

// 手机键盘弹出/收起时按可视视口高度撑满，输入栏跟随上移、结束后恢复
function syncAppHeight() {
  const viewport = window.visualViewport;
  const visualHeight = viewport ? viewport.height : Infinity;
  const layoutHeight = window.innerHeight || visualHeight;
  const height = Math.min(visualHeight, layoutHeight);
  document.documentElement.style.setProperty('--app-height', `${Math.round(height)}px`);
}

if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncAppHeight);
  window.visualViewport.addEventListener('scroll', syncAppHeight);
}
window.addEventListener('resize', syncAppHeight);
syncAppHeight();

// 手机息屏 / 切到后台时浏览器会挂起 SSE，回到前台先重建连接再让列表补齐
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  store.set({ visibleAt: Date.now() });
  if (!store.state.token) return;
  if (stream) {
    stream.stop();
    stream = null;
  }
  ensureStream();
});

window.addEventListener('error', (event) => {
  console.error(event.error ?? event.message);
});

if (!store.state.token) {
  location.hash = '#/pair';
}

store.set({ connection: store.state.token ? 'reconnecting' : 'idle' });
renderRoute(true);
ensureStream();
refreshQuota();
if (!quotaTimer) quotaTimer = setInterval(refreshQuota, 60000);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
