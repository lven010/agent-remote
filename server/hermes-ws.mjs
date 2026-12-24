const DEFAULT_TIMEOUT_MS = 30000;

function withProfile(url, profile) {
  if (!profile || profile === 'default') return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}profile=${encodeURIComponent(profile)}`;
}

function createClient({ url, profile, hub, timeoutMs }) {
  let socket = null;
  let connecting = null;
  let nextId = 0;
  const pending = new Map();
  const resumed = new Set();
  const running = new Set();

  function publish(frame, sessionId) {
    hub?.publish(frame, sessionId);
  }

  async function connect() {
    if (socket && socket.readyState === 1) return socket;
    if (connecting) return connecting;

    connecting = new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        connecting = null;
        reject(new Error('HERMES_WS_TIMEOUT'));
      }, 15000);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        socket = ws;
        connecting = null;
        call('client.capabilities', { server_requests: true }).catch(() => {});
        resolve(ws);
      });

      ws.addEventListener('message', (event) => handleFrame(event.data));
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        if (connecting) {
          connecting = null;
          reject(new Error('HERMES_WS_ERROR'));
        }
      });
      ws.addEventListener('close', () => {
        socket = null;
        connecting = null;
        for (const [, waiter] of pending) waiter.reject(new Error('HERMES_WS_CLOSED'));
        pending.clear();
        resumed.clear();
        running.clear();
      });
    });

    return connecting;
  }

  function handleFrame(raw) {
    const text = typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8');
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let frame;
      try {
        frame = JSON.parse(trimmed);
      } catch {
        continue;
      }
      dispatchFrame(frame);
    }
  }

  function dispatchFrame(frame) {
    if (frame.id !== undefined && frame.method !== 'event') {
      const waiter = pending.get(frame.id);
      if (waiter) {
        pending.delete(frame.id);
        if (frame.error) waiter.reject(Object.assign(new Error(frame.error.message ?? 'rpc_error'), { rpc: frame.error }));
        else waiter.resolve(frame.result);
      }
      return;
    }
    if (frame.method === 'event' && frame.params) {
      onUpstreamEvent(frame.params);
      return;
    }
    if (typeof frame.method === 'string' && frame.id !== undefined) {
      onServerRequest(frame);
    }
  }

  function onUpstreamEvent(params) {
    const type = String(params.type ?? '');
    const payload = params.payload ?? {};
    const sessionId = String(payload.session_id ?? payload.stored_session_id ?? params.session_id ?? '');

    if (type === 'message.start' || type === 'agent.step') {
      running.add(sessionId);
      publish({ type: 'session.status', data: { sessionID: sessionId, status: 'running' } }, sessionId);
      return;
    }

    if (type === 'thinking.delta') {
      const delta = String(payload.delta ?? payload.text ?? '');
      if (delta) {
        const messageId = String(payload.message_id ?? `hermes_${sessionId}`);
        publish(
          {
            type: 'message.part.delta',
            data: {
              sessionID: sessionId,
              messageID: messageId,
              partID: `th_${messageId}`,
              field: 'reasoning',
              delta
            }
          },
          sessionId
        );
      }
      return;
    }

    if (type === 'agent.print' || type === 'status.update') {
      const text = String(payload.text ?? '');
      if (text) publish({ type: 'hermes.status', data: { sessionID: sessionId, text } }, sessionId);
      return;
    }

    if (type.startsWith('tool.')) {
      const messageId = String(payload.message_id ?? `hermes_${sessionId}`);
      const toolName = String(payload.tool ?? payload.name ?? payload.tool_name ?? 'tool');
      const text = String(payload.text ?? payload.summary ?? payload.output ?? '');
      publish(
        {
          type: 'message.part.updated',
          data: {
            sessionID: sessionId,
            part: {
              id: `tool_${messageId}_${toolName}`,
              messageID: messageId,
              type: 'tool',
              name: toolName,
              text
            }
          }
        },
        sessionId
      );
      return;
    }

    if (type === 'message.delta') {
      const delta = String(payload.delta ?? payload.text ?? '');
      if (delta) {
        const messageId = String(payload.message_id ?? `hermes_${sessionId}`);
        publish(
          {
            type: 'message.part.delta',
            data: { sessionID: sessionId, messageID: messageId, partID: messageId, field: 'text', delta }
          },
          sessionId
        );
      }
      return;
    }

    if (type === 'message.complete' || type === 'turn.complete') {
      const text = String(payload.text ?? payload.content ?? '');
      if (text) {
        const messageId = String(payload.message_id ?? `hermes_${sessionId}`);
        publish(
          {
            type: 'message.part.updated',
            data: { sessionID: sessionId, part: { id: messageId, messageID: messageId, type: 'text', text } }
          },
          sessionId
        );
      }
      return;
    }

    if (type === 'session.idle' || type === 'prompt.complete') {
      running.delete(sessionId);
      publish({ type: 'session.idle', data: { sessionID: sessionId } }, sessionId);
      return;
    }

    if (type === 'session.info') {
      if (payload.running === false) {
        if (running.has(sessionId)) {
          running.delete(sessionId);
          publish({ type: 'session.idle', data: { sessionID: sessionId } }, sessionId);
        }
      } else if (payload.running === true) {
        running.add(sessionId);
      }
      return;
    }

    if (type === 'session.updated') {
      publish({ type: 'session.updated', data: { info: { id: sessionId } } }, sessionId);
    }
  }

  function onServerRequest(frame) {
    const method = String(frame.method ?? '');
    if (method === 'approval' || method === 'clarify' || method === 'sudo' || method === 'secret') {
      publish(
        {
          type: 'permission.updated',
          data: {
            sessionID: String(frame.params?.session_id ?? ''),
            permission: {
              id: String(frame.id),
              title: String(frame.params?.title ?? frame.params?.prompt ?? '需要确认的操作'),
              description: String(frame.params?.detail ?? frame.params?.reason ?? '')
            }
          }
        },
        String(frame.params?.session_id ?? '')
      );
    }
  }

  function call(method, params) {
    return connect().then(
      (ws) =>
        new Promise((resolve, reject) => {
          const id = ++nextId;
          const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`HERMES_RPC_TIMEOUT:${method}`));
          }, timeoutMs);
          pending.set(id, {
            resolve: (value) => {
              clearTimeout(timer);
              resolve(value);
            },
            reject: (error) => {
              clearTimeout(timer);
              reject(error);
            }
          });
          ws.send(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        })
    );
  }

  async function create() {
    const result = await call('session.create', {});
    const sessionId = String(result?.session_id ?? '');
    if (sessionId) resumed.add(sessionId);
    return sessionId;
  }

  async function ensureResumed(sessionId) {
    if (resumed.has(sessionId)) return;
    try {
      await call('session.resume', { session_id: sessionId });
    } catch (error) {
      const message = String(error?.rpc?.message ?? error?.message ?? '');
      if (!message.includes('already') && !message.includes('live')) throw error;
    }
    resumed.add(sessionId);
  }

  async function submit(sessionId, text) {
    await ensureResumed(sessionId);
    await call('prompt.submit', { session_id: sessionId, text });
  }

  async function interrupt(sessionId) {
    try {
      await call('prompt.interrupt', { session_id: sessionId });
      return true;
    } catch {
      return false;
    }
  }

  function close() {
    try {
      socket?.close();
    } catch {
      // ignore
    }
    socket = null;
  }

  return { profile, connect, call, create, ensureResumed, submit, interrupt, close };
}

export function createHermesWs(options = {}) {
  const baseUrl = options.url ?? '';
  const hub = options.hub;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const clients = new Map();

  function enabled() {
    return typeof baseUrl === 'string' && baseUrl.length > 0;
  }

  function client(profile) {
    const id = profile || 'default';
    if (!clients.has(id)) {
      clients.set(id, createClient({ url: withProfile(baseUrl, id), profile: id, hub, timeoutMs }));
    }
    return clients.get(id);
  }

  function create(profile) {
    return client(profile).create();
  }

  function submit(profile, sessionId, text) {
    return client(profile).submit(sessionId, text);
  }

  function interrupt(profile, sessionId) {
    return client(profile).interrupt(sessionId);
  }

  async function modelOptions(profile) {
    const result = await client(profile).call('model.options', {});
    const providers = Array.isArray(result?.providers) ? result.providers : [];
    return providers.map((item) => ({
      slug: String(item.slug ?? ''),
      name: String(item.name ?? item.slug ?? ''),
      current: item.is_current === true,
      models: Array.isArray(item.models) ? item.models.map(String) : []
    }));
  }

  function closeAll() {
    for (const item of clients.values()) item.close();
    clients.clear();
  }

  return { enabled, client, create, submit, interrupt, modelOptions, closeAll };
}
