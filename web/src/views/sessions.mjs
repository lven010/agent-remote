import {
  listSessions,
  listProfiles,
  listWorkspaces,
  getWorkspace,
  setWorkspace,
  createSession,
  describeError,
  RemoteError,
  getBackend,
  setBackend,
  getHermesProfile,
  setHermesProfile,
  getClaudeNode,
  setClaudeNode,
  listClaudeNodes,
  fetchAgentsConfig,
  quotaText,
  quotaTitle
} from '../api.mjs?v=20261224d';
import { store } from '../state.mjs?v=20261224d';
import { relativeTime } from '../ui/bubble.mjs?v=20261224d';
import { showError } from '../ui/toast.mjs?v=20261224d';

function tailLabel(path, others) {
  const segs = String(path).split(/[\\/]/).filter(Boolean);
  for (let take = 1; take <= segs.length; take += 1) {
    const label = segs.slice(-take).join('/');
    const clash = others.some((other) => {
      if (other === path) return false;
      const parts = String(other).split(/[\\/]/).filter(Boolean);
      return parts.slice(-take).join('/') === label;
    });
    if (!clash) return label;
  }
  return String(path);
}

export function mount(root) {
  let loading = false;
  let error = '';
  let refreshTimer = null;
  let pendingSilent = false;
  let lastActivityAt = store.state.sessionActivity?.at ?? 0;
  let lastVisibleAt = store.state.visibleAt ?? 0;
  let lastConnection = store.state.connection;

  root.innerHTML = `
    <div class="screen">
      <div class="topbar">
        <div style="flex:1;min-width:0">
          <div class="topbar-title">会话</div>
          <div class="conn-pill" id="sessions-pill">
            <span class="status-dot" id="sessions-dot"></span>
            <span id="sessions-sub">正在连接…</span>
          </div>
        </div>
        <span class="quota-pill" id="sessions-quota" hidden></span>
        <button type="button" class="icon-btn" id="sessions-new" aria-label="新建会话" hidden>＋</button>
        <button type="button" class="icon-btn" id="sessions-refresh" aria-label="刷新">↻</button>
        <button type="button" class="icon-btn" id="sessions-settings" aria-label="设置">⚙</button>
      </div>
      <div class="tabs" id="sessions-tabs">
        <button type="button" class="tab" data-backend="deveco">DevEco Code</button>
        <button type="button" class="tab" data-backend="hermes">Hermes</button>
        <button type="button" class="tab" data-backend="claude">Claude Code</button>
      </div>
      <div class="chips-wrap" id="sessions-chips-wrap">
        <div class="chips" id="sessions-profiles"></div>
      </div>
      <div class="content" id="sessions-scroll">
        <div class="list" id="sessions-list"></div>
      </div>
    </div>
  `;

  const listNode = root.querySelector('#sessions-list');
  const scrollNode = root.querySelector('#sessions-scroll');
  const subNode = root.querySelector('#sessions-sub');
  const dotNode = root.querySelector('#sessions-dot');
  const pillNode = root.querySelector('#sessions-pill');
  const tabsNode = root.querySelector('#sessions-tabs');
  const chipsNode = root.querySelector('#sessions-profiles');
  const chipsWrapNode = root.querySelector('#sessions-chips-wrap');
  const newBtn = root.querySelector('#sessions-new');

  function updateChipsFade() {
    const overflow = chipsNode.scrollWidth - chipsNode.clientWidth;
    const atEnd = chipsNode.scrollLeft + chipsNode.clientWidth >= chipsNode.scrollWidth - 8;
    chipsWrapNode.classList.toggle('scrollable', overflow > 8 && !atEnd);
  }
  chipsNode.addEventListener('scroll', updateChipsFade, { passive: true });

  newBtn.addEventListener('click', async () => {
    if (getBackend() !== 'hermes') return;
    newBtn.disabled = true;
    newBtn.textContent = '…';
    try {
      const created = await createSession(getHermesProfile());
      const id = created?.data?.id;
      if (id) {
        await load(true);
        store.set({ currentSessionId: id });
        location.hash = `#/chat/${id}`;
      }
    } catch (error) {
      showError(error instanceof RemoteError ? describeError(error.code) : '新建会话失败');
    } finally {
      newBtn.disabled = false;
      newBtn.textContent = '＋';
    }
  });

  function paintNewButton() {
    newBtn.hidden = getBackend() !== 'hermes';
  }

  async function paintChips() {
    if (getBackend() === 'hermes') {
      await paintProfileChips();
      return;
    }
    if (getBackend() === 'claude') {
      await paintClaudeNodes();
      return;
    }
    await paintWorkspaceChips();
  }

  async function paintWorkspaceChips() {
    chipsNode.hidden = false;
    let workspaces = store.state.workspaces;
    if (!Array.isArray(workspaces) || workspaces.length === 0) {
      try {
        const result = await listWorkspaces();
        workspaces = result.items.filter((item) => !/(^|[\\/])system[\\/]deveco-code([\\/]|$)/i.test(item.path));
        store.set({ workspaces });
      } catch {
        workspaces = [];
      }
    }
    if (!Array.isArray(workspaces) || workspaces.length === 0) {
      chipsNode.replaceChildren();
      chipsNode.hidden = true;
      return;
    }

    const current = getWorkspace();
    const fragment = document.createDocumentFragment();
    const entries = [{ path: '', name: '默认' }].concat(workspaces);
    const allPaths = workspaces.map((item) => item.path);
    for (const item of entries) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip ${item.path === current ? 'active' : ''}`;
      chip.textContent = item.path ? tailLabel(item.path, allPaths) : item.name;
      chip.title = item.path || '网关默认工作区';
      chip.addEventListener('click', () => {
        if (item.path === getWorkspace()) return;
        setWorkspace(item.path);
        paintChips();
        load(true);
      });
      fragment.appendChild(chip);
    }
    chipsNode.replaceChildren(fragment);
    updateChipsFade();
  }

  async function paintClaudeNodes() {
    chipsNode.hidden = false;
    let nodes = store.state.claudeNodes;
    if (!Array.isArray(nodes) || nodes.length === 0) {
      try {
        nodes = await listClaudeNodes();
        store.set({ claudeNodes: nodes });
      } catch {
        nodes = [];
      }
    }
    if (!Array.isArray(nodes) || nodes.length <= 1) {
      chipsNode.replaceChildren();
      chipsNode.hidden = true;
      return;
    }
    if (!nodes.some((item) => item.id === getClaudeNode())) {
      setClaudeNode('local');
    }
    const current = getClaudeNode();
    const fragment = document.createDocumentFragment();
    for (const item of nodes) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip ${item.id === current ? 'active' : ''}`;
      chip.textContent = item.name;
      chip.title = item.readonly ? `${item.name}（只读）：${item.detail || '节点不可用'}` : item.id;
      chip.addEventListener('click', () => {
        if (item.id === getClaudeNode()) return;
        setClaudeNode(item.id);
        paintChips();
        load(true);
      });
      fragment.appendChild(chip);
    }
    chipsNode.replaceChildren(fragment);
    updateChipsFade();
  }

  async function paintProfileChips() {
    chipsNode.hidden = false;
    let profiles = store.state.profiles;
    if (!Array.isArray(profiles) || profiles.length === 0) {
      try {
        profiles = await listProfiles();
        store.set({ profiles });
      } catch {
        profiles = [{ id: 'default', sessions: 0, ok: true }];
      }
    }
    const current = getHermesProfile();
    const fragment = document.createDocumentFragment();
    for (const item of profiles) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip ${item.id === current ? 'active' : ''}`;
      chip.textContent = item.sessions > 0 ? `${item.id} · ${item.sessions}` : item.id;
      chip.addEventListener('click', () => {
        if (item.id === getHermesProfile()) return;
        setHermesProfile(item.id);
        paintChips();
        load(true);
      });
      fragment.appendChild(chip);
    }
    chipsNode.replaceChildren(fragment);
    updateChipsFade();
  }

  function paintTabs() {
    const current = getBackend();
    for (const tab of tabsNode.querySelectorAll('.tab')) {
      tab.classList.toggle('active', tab.dataset.backend === current);
    }
  }

  for (const tab of tabsNode.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => {
      if (tab.dataset.backend === getBackend()) return;
      setBackend(tab.dataset.backend);
      paintTabs();
      paintNewButton();
      paintChips();
      load(true);
    });
  }

  async function paintAgentTabs() {
    let agents = store.state.agentsConfig;
    if (!Array.isArray(agents) || agents.length === 0) {
      try {
        agents = await fetchAgentsConfig();
        store.set({ agentsConfig: agents });
      } catch {
        agents = [];
      }
    }
    if (!Array.isArray(agents) || agents.length === 0) return;
    const enabled = agents.filter((item) => item.enabled !== false);
    const ids = new Set(enabled.map((item) => item.id));
    for (const tab of tabsNode.querySelectorAll('.tab')) {
      tab.hidden = !ids.has(tab.dataset.backend);
      const conf = enabled.find((item) => item.id === tab.dataset.backend);
      if (conf) tab.textContent = conf.name;
    }
    if (!ids.has(getBackend()) && enabled[0]) {
      setBackend(enabled[0].id);
      paintTabs();
      paintNewButton();
      paintChips();
      load(true);
    }
  }

  paintTabs();
  paintNewButton();
  paintChips();
  paintAgentTabs();

  root.querySelector('#sessions-settings').addEventListener('click', () => {
    location.hash = '#/settings';
  });
  root.querySelector('#sessions-refresh').addEventListener('click', () => {
    load(true);
  });

  function dayKey(ts) {
    const target = new Date(Number(ts) || Date.now());
    const now = new Date();
    const start = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diff = Math.round((start(now) - start(target)) / 86400000);
    if (diff <= 0) return '今天';
    if (diff === 1) return '昨天';
    if (diff < 7) return '近 7 天';
    return '更早';
  }

  function buildCard(session) {
    const status = session.status === 'running' ? 'running' : session.status === 'archived' ? 'archived' : 'idle';

    const card = document.createElement('button');
    card.type = 'button';
    card.className = `card ${status}`;
    card.dataset.sessionId = session.id;

    const head = document.createElement('div');
    head.className = 'card-head';

    const title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = session.title || '未命名会话';

    const time = document.createElement('span');
    time.className = 'card-time';
    time.textContent = relativeTime(session.updated);

    head.append(title, time);

    const meta = document.createElement('div');
    meta.className = 'card-meta';

    const tag = document.createElement('span');
    tag.className = `tag ${status}`;
    tag.textContent = status === 'running' ? '进行中' : status === 'archived' ? '已归档' : '空闲';
    meta.appendChild(tag);

    if (session.subagent) {
      const sub = document.createElement('span');
      sub.className = 'tag subagent';
      sub.textContent = '子代理';
      meta.appendChild(sub);
    }

    if (session.directory) {
      const dir = document.createElement('span');
      dir.className = 'card-dir';
      dir.textContent = session.directory;
      meta.appendChild(dir);
    }

    card.append(head, meta);
    card.addEventListener('click', () => {
      store.set({ currentSessionId: session.id });
      location.hash = `#/chat/${session.id}`;
    });
    return card;
  }

  function statusText(state) {
    if (state.connection === 'connected') return state.host?.name ? `已连接 · ${state.host.name}` : '已连接';
    if (state.connection === 'reconnecting') return '重连中…';
    if (state.connection === 'offline') return '已断开';
    return '准备中…';
  }

  function renderList(state) {
    const sessions = state.sessions;
    const scrollTop = scrollNode?.scrollTop ?? 0;
    if (loading && sessions.length === 0) {
      listNode.innerHTML = '<div class="empty"><h2>加载中…</h2><p>正在读取电脑上的会话</p></div>';
      return;
    }
    if (sessions.length === 0) {
      const backend = getBackend();
      const hint =
        backend === 'hermes'
          ? '先在电脑上运行 hermes 并产生一次对话，然后回到这里刷新。'
          : backend === 'claude'
            ? '先在电脑上用 Claude Code 开一个会话，然后回到这里刷新。'
            : '先在电脑上用 DevEco Code 开一个会话，然后回到这里刷新。';
      listNode.innerHTML = `
        <div class="empty">
          <h2>暂无会话</h2>
          <p>${hint}</p>
        </div>
      `;
      return;
    }

    const fragment = document.createDocumentFragment();
    const groups = new Map();
    for (const session of sessions) {
      const key = dayKey(session.updated);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(session);
    }

    for (const [label, items] of groups) {
      const heading = document.createElement('div');
      heading.className = 'day-title';
      heading.textContent = label;
      fragment.appendChild(heading);
      for (const session of items) fragment.appendChild(buildCard(session));
    }

    const foot = document.createElement('div');
    foot.className = 'list-foot';
    foot.textContent = `共 ${sessions.length} 个会话`;
    fragment.appendChild(foot);

    listNode.replaceChildren(fragment);
    if (scrollNode && scrollNode.scrollTop !== scrollTop) scrollNode.scrollTop = scrollTop;
  }

  function renderQuota(state) {
    const node = root.querySelector('#sessions-quota');
    if (!node) return;
    const qText = quotaText(state.quota);
    node.hidden = !qText;
    if (!qText) return;
    node.textContent = qText;
    node.title = quotaTitle(state.quota);
    const pct = Number((/^(\d+)%/.exec(qText) ?? [])[1]);
    node.classList.toggle('low', Number.isFinite(pct) && pct < 10);
  }

  function render(state) {
    subNode.textContent = statusText(state);
    dotNode.className = `status-dot ${state.connection}`;
    pillNode.className = `conn-pill ${state.connection}`;
    renderQuota(state);

    if (error) {
      const banner = document.createElement('div');
      banner.className = 'banner';
      banner.textContent = error;
      const existing = listNode.querySelector('.banner');
      if (existing) existing.remove();
      listNode.prepend(banner);
    }
    renderList(state);
  }

  // 事件驱动 / 回前台 / 重连后的静默刷新：不闪连接胶囊，失败也不打扰当前列表
  function scheduleRefresh(delay = 1200) {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (document.visibilityState === 'hidden') return;
      load(false, { silent: true });
    }, delay);
  }

  async function load(announce = false, options = {}) {
    const silent = options.silent === true;
    if (loading) {
      if (silent) pendingSilent = true;
      return;
    }
    loading = true;
    if (!silent) {
      error = '';
      store.set({ connection: store.state.token ? 'reconnecting' : 'offline' });
    }
    try {
      const result = await listSessions();
      store.set({ sessions: result.items, sessionsCursor: result.cursor, sessionsLoaded: true, connection: 'connected' });
      error = '';
    } catch (requestError) {
      const message = requestError instanceof RemoteError ? describeError(requestError.code) : '加载会话失败';
      if (!silent) {
        error = message;
        store.set({ connection: 'offline' });
        if (announce) showError(message);
      }
      if (requestError?.code === 'unauthorized') {
        store.resetConnection();
        location.hash = '#/pair';
        return;
      }
    } finally {
      loading = false;
      render(store.state);
      if (pendingSilent) {
        pendingSilent = false;
        scheduleRefresh(120);
      }
    }
  }

  load();

  // 兜底：页面可见时每 10s 静默对齐一次，即使 SSE 被系统挂起也能自愈
  const pollTimer = setInterval(() => {
    if (document.visibilityState !== 'visible' || loading) return;
    load(false, { silent: true });
  }, 10000);

  return {
    unmount() {
      clearInterval(pollTimer);
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = null;
    },
    update(state) {
      subNode.textContent = statusText(state);
      dotNode.className = `status-dot ${state.connection}`;
      pillNode.className = `conn-pill ${state.connection}`;
      renderQuota(state);
      renderList(state);

      if (error) {
        const banner = document.createElement('div');
        banner.className = 'banner';
        banner.textContent = error;
        const existing = listNode.querySelector('.banner');
        if (existing) existing.remove();
        listNode.prepend(banner);
        error = '';
      }

      const activityAt = state.sessionActivity?.at ?? 0;
      if (activityAt && activityAt !== lastActivityAt) {
        lastActivityAt = activityAt;
        scheduleRefresh();
      }
      const visibleAt = state.visibleAt ?? 0;
      if (visibleAt && visibleAt !== lastVisibleAt) {
        lastVisibleAt = visibleAt;
        scheduleRefresh(300);
      }
      if (!loading && state.connection === 'connected' && lastConnection !== 'connected') {
        scheduleRefresh(400);
      }
      lastConnection = state.connection;
    }
  };
}
