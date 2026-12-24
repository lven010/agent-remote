const STORAGE_KEY = 'agent-remote.v1';
// 兼容旧版本保存的配对令牌，改名后手机端不必重新配对
const LEGACY_KEYS = ['deveco-mobile-remote.v1'];

export const initialState = {
  connection: 'idle',
  backend: 'deveco',
  token: '',
  host: null,
  pairing: null,
  sessions: [],
  sessionsCursor: null,
  sessionsLoaded: false,
  currentSessionId: '',
  messages: {},
  messageCursors: {},
  agents: [],
  approvals: [],
  ignoredEvents: 0,
  idleTicks: {},
  sessionActivity: null,
  visibleAt: 0,
  resolvedApprovals: [],
  quota: null,
  hermesStatus: null,
  hermesProfile: 'default',
  profiles: [],
  claudeNode: 'local',
  claudeNodes: [],
  agentsConfig: null,
  workspace: '',
  workspaces: [],
  lastError: '',
  settings: { autoFollow: true },
  onboardingSeen: false
};

function loadPersisted() {
  for (const key of [STORAGE_KEY, ...LEGACY_KEYS]) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // try next key
    }
  }
  return {};
}

function persist(state) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        token: state.token,
        host: state.host,
        backend: state.backend,
        hermesProfile: state.hermesProfile,
        claudeNode: state.claudeNode,
        workspace: state.workspace,
        settings: state.settings,
        onboardingSeen: state.onboardingSeen
      })
    );
  } catch {
    // storage unavailable; ignore
  }
}

const persisted = loadPersisted();

export const store = {
  state: {
    ...initialState,
    token: typeof persisted.token === 'string' ? persisted.token : '',
    host: persisted.host ?? null,
    backend: ['hermes', 'claude'].includes(persisted.backend) ? persisted.backend : 'deveco',
    hermesProfile: typeof persisted.hermesProfile === 'string' ? persisted.hermesProfile : 'default',
    claudeNode: typeof persisted.claudeNode === 'string' ? persisted.claudeNode : 'local',
    workspace: typeof persisted.workspace === 'string' ? persisted.workspace : '',
    settings: { ...initialState.settings, ...(persisted.settings ?? {}) },
    onboardingSeen: persisted.onboardingSeen === true
  },
  listeners: new Set(),

  set(patch) {
    let changed = false;
    for (const key of Object.keys(patch)) {
      if (this.state[key] !== patch[key]) {
        this.state[key] = patch[key];
        changed = true;
      }
    }
    if (!changed) return;
    if ('token' in patch || 'host' in patch || 'settings' in patch || 'backend' in patch || 'hermesProfile' in patch || 'claudeNode' in patch || 'workspace' in patch || 'onboardingSeen' in patch) persist(this.state);
    this.emit();
  },

  patchMessages(sessionId, updater) {
    const current = this.state.messages[sessionId] ?? [];
    const next = updater(current);
    if (next === current) return;
    this.set({ messages: { ...this.state.messages, [sessionId]: next } });
  },

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  },

  emit() {
    for (const listener of [...this.listeners]) {
      try {
        listener(this.state);
      } catch (error) {
        console.error('render error', error);
      }
    }
  },

  resetConnection() {
    this.set({ token: '', host: null, connection: 'idle', sessions: [], currentSessionId: '', messages: {} });
  }
};

export function clearPersisted() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
