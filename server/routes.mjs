import { bearerFromHeader } from './auth.mjs';
import { writeJson } from './proxy.mjs';
import { shapeMessage } from './message-shape.mjs';

const GW_PREFIX = '/__gw';

// 远程节点不可用的原因（详细错误只留在网关日志，不下发手机）
const NODE_PROBE_REASONS = {
  ssh_timeout: 'SSH 连接超时：检查网络、端口与免密密钥',
  ssh_failed: 'SSH 不可达或密钥被拒：检查 config/agents.json 的 host/user/key',
  claude_cli_missing: '远端未安装 claude CLI：确认 ~/.local/bin/claude 存在'
};

export function createRouter({ config, auth, proxy, hermes, claude, claudeNodes = new Map(), agents = [], hermesWs, hub, devecoEvents, version }) {
  async function handle(req, res, url) {
    const pathname = url.pathname;
    if (!pathname.startsWith(GW_PREFIX)) return false;

    if (req.method === 'GET' && pathname === `${GW_PREFIX}/info`) {
      writeJson(res, 200, {
        service: 'agent-remote',
        version,
        host: config.hostName,
        pairingRequired: config.pairingRequired !== false,
        pairing: auth.pairingState(),
        upstream: config.upstreamBaseUrl,
        tokenCount: auth.tokenCount(),
        backends: [
          { id: 'deveco', name: 'DevEco Code', streaming: true },
          { id: 'hermes', name: 'Hermes', streaming: hermesWs?.enabled?.() === true }
        ]
      });
      return true;
    }

    if (req.method === 'POST' && pathname === `${GW_PREFIX}/pair`) {
      await handlePair(req, res);
      return true;
    }

    const session = authenticate(req);
    if (!session) {
      writeJson(res, 401, { error: 'unauthorized' });
      return true;
    }

    if (req.method === 'POST' && pathname === `${GW_PREFIX}/pair/rotate`) {
      const rotated = auth.rotate();
      writeJson(res, 200, { code: rotated.code, expiresAt: rotated.expiresAt });
      return true;
    }

    if (req.method === 'POST' && pathname === `${GW_PREFIX}/device/revoke`) {
      writeJson(res, 200, { revoked: auth.revokeAll() });
      return true;
    }

    if (req.method === 'GET' && pathname === `${GW_PREFIX}/health`) {
      const result = await proxy.requestJson('GET', '/session');
      writeJson(res, 200, {
        ok: result.status === 200,
        upstreamStatus: result.status,
        tokens: auth.tokenCount(),
        device: session.device
      });
      return true;
    }

    if (req.method === 'GET' && pathname === `${GW_PREFIX}/agents`) {
      writeJson(res, 200, { data: agents });
      return true;
    }

    if (pathname.startsWith(`${GW_PREFIX}/hermes`)) {
      await handleHermes(req, res, url);
      return true;
    }

    if (pathname.startsWith(`${GW_PREFIX}/claude`)) {
      await handleClaude(req, res, url);
      return true;
    }

    if (req.method === 'GET' && pathname === `${GW_PREFIX}/event`) {
      if (url.searchParams.get('backend') === 'hermes') {
        hub.subscribe(res, url.searchParams.get('session') ?? '', 'hermes');
        return true;
      }
      // 上游只允许一个订阅者，统一由网关订阅后广播给所有手机
      devecoEvents.ensure();
      hub.subscribe(res, '', 'deveco');
      return true;
    }

    if (req.method === 'GET' && pathname === `${GW_PREFIX}/quota`) {
      const result = await proxy.requestJson('GET', '/stats/quota');
      writeJson(res, result.status, result.payload);
      return true;
    }

    if (req.method === 'GET' && pathname === `${GW_PREFIX}/permission`) {
      const directory = directoryOf(url);
      const result = await proxy.requestJson('GET', withDirectory('/permission', directory));
      writeJson(res, result.status, result.payload);
      return true;
    }

    if (req.method === 'GET' && pathname === `${GW_PREFIX}/agent`) {
      const result = await proxy.requestJson('GET', '/api/agent');
      writeJson(res, result.status, result.payload);
      return true;
    }

    if (req.method === 'GET' && pathname === `${GW_PREFIX}/workspaces`) {
      const [projectResult, pathResult] = await Promise.all([
        proxy.requestJson('GET', '/project'),
        proxy.requestJson('GET', '/path')
      ]);
      if (projectResult.status !== 200) {
        writeJson(res, projectResult.status, projectResult.payload);
        return true;
      }
      const items = Array.isArray(projectResult.payload) ? projectResult.payload : [];
      const current = pathResult.status === 200 ? String(pathResult.payload?.directory ?? '') : '';
      writeJson(res, 200, {
        data: items
          .map((item) => {
            const dir = String(item?.worktree ?? '');
            if (!dir) return null;
            const segments = dir.split(/[\\/]/).filter(Boolean);
            return { id: String(item?.id ?? dir), path: dir, name: segments[segments.length - 1] ?? dir };
          })
          .filter((item) => item !== null),
        current
      });
      return true;
    }

    if (pathname === `${GW_PREFIX}/session`) {
      const directory = directoryOf(url);
      if (req.method === 'GET') {
        const result = await proxy.requestJson('GET', withDirectory('/session', directory));
        if (result.status !== 200) {
          writeJson(res, result.status, result.payload);
          return true;
        }
        writeJson(res, 200, { data: normalizeSessionList(result.payload), cursor: null });
        return true;
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req, res, config.maxBodyBytes);
        if (body === null) return;
        const result = await proxy.requestJson('POST', withDirectory('/session', directory), body);
        writeJson(res, result.status, result.payload);
        return true;
      }
    }

    const sessionMatch = /^\/__gw\/session\/([A-Za-z0-9_-]+)(\/[A-Za-z0-9_/-]*)?$/.exec(pathname);
    if (sessionMatch) {
      const directory = directoryOf(url);
      await handleSessionRoute(req, res, url, sessionMatch[1], sessionMatch[2] ?? '', directory);
      return true;
    }

    writeJson(res, 404, { error: 'not_found' });
    return true;
  }

  function authenticate(req) {
    const token = bearerFromHeader(req.headers.authorization) ?? req.headers['x-remote-token'];
    if (typeof token !== 'string') return null;
    return auth.verifyToken(token);
  }

  async function handleHermes(req, res, url) {
    const pathname = url.pathname;
    const base = `${GW_PREFIX}/hermes`;
    const profile = hermes.normalizeProfile(url.searchParams.get('profile') ?? '');

    try {
      if (req.method === 'GET' && pathname === `${base}/profiles`) {
        const items = hermes.listProfiles().map((item) => {
          let count = 0;
          let ok = true;
          try {
            count = hermes.listSessions(500, item.id).length;
          } catch {
            ok = false;
          }
          return { id: item.id, sessions: count, ok };
        });
        writeJson(res, 200, { data: items });
        return;
      }

      if (req.method === 'GET' && pathname === `${base}/status`) {
        let total = 0;
        let ok = true;
        let detail = '';
        try {
          total = hermes.listSessions(500, profile).length;
        } catch (error) {
          ok = false;
          detail = String(error?.message ?? error);
        }
        writeJson(res, 200, { ok, sessions: total, profile, db: hermes.dbPath(profile), detail });
        return;
      }

      if (req.method === 'GET' && pathname === `${base}/models`) {
        const current = hermes.configModel();
        let providers = [];
        let detail = '';
        if (hermesWs?.enabled?.()) {
          try {
            providers = await hermesWs.modelOptions(profile);
          } catch (error) {
            detail = String(error?.message ?? error);
          }
        }
        writeJson(res, 200, { current, providers, detail });
        return;
      }

      if (req.method === 'POST' && pathname === `${base}/model`) {
        const body = await readJsonBody(req, res, config.maxBodyBytes);
        if (body === null) return;
        const provider = typeof body.provider === 'string' ? body.provider.trim() : '';
        const model = typeof body.model === 'string' ? body.model.trim() : '';
        if (!provider || !model) {
          writeJson(res, 400, { error: 'bad_model' });
          return;
        }
        const result = await hermes.setConfigModel(provider, model);
        if (!result.ok) {
          writeJson(res, 500, { error: 'hermes_config_failed', detail: result.detail });
          return;
        }
        writeJson(res, 200, { data: { provider, model }, note: '对新建会话生效' });
        return;
      }

      if (pathname === `${base}/session` && req.method === 'POST') {
        if (!hermesWs?.enabled?.()) {
          writeJson(res, 501, { error: 'hermes_send_disabled', detail: '需要 --hermes-ws 指向 hermes serve' });
          return;
        }
        try {
          const sessionId = await hermesWs.create(profile);
          writeJson(res, 200, { data: { id: sessionId, profile } });
        } catch (error) {
          writeJson(res, 502, { error: 'hermes_ws_failed', detail: String(error?.message ?? error) });
        }
        return;
      }

      if (req.method === 'GET' && pathname === `${base}/session`) {
        const limit = Number(url.searchParams.get('limit') ?? 100) || 100;
        writeJson(res, 200, { data: hermes.listSessions(limit, profile), cursor: null, profile });
        return;
      }

      const match = /^\/__gw\/hermes\/session\/([A-Za-z0-9_.:-]+)(\/message|\/abort)?$/.exec(pathname);
      if (match) {
        const sessionId = match[1];
        const isMessage = match[2] === '/message';
        const isAbort = match[2] === '/abort';

        if (isAbort && req.method === 'POST') {
          if (hermesWs?.enabled?.()) {
            const ok = await hermesWs.interrupt(profile, sessionId);
            writeJson(res, ok ? 200 : 502, { aborted: ok });
            return;
          }
          writeJson(res, 501, { error: 'hermes_send_disabled' });
          return;
        }

        if (!isMessage && req.method === 'GET') {
          const session = hermes.getSession(sessionId, profile);
          if (!session) {
            writeJson(res, 404, { error: 'session_not_found' });
            return;
          }
          writeJson(res, 200, session);
          return;
        }

        if (isMessage && req.method === 'GET') {
          writeJson(res, 200, { data: hermes.listMessages(sessionId, 300, profile), cursor: null, profile });
          return;
        }

        if (isMessage && req.method === 'POST') {
          const body = await readJsonBody(req, res, config.maxBodyBytes);
          if (body === null) return;
          const text = typeof body.text === 'string' ? body.text : '';
          if (!text.trim()) {
            writeJson(res, 400, { error: 'empty_message' });
            return;
          }
          if (text.length > config.maxMessageChars) {
            writeJson(res, 413, { error: 'message_too_long', limit: config.maxMessageChars });
            return;
          }

          if (hermesWs?.enabled?.()) {
            try {
              await hermesWs.submit(profile, sessionId, text);
              writeJson(res, 200, { accepted: true, data: { sessionID: sessionId, streaming: true } });
            } catch (error) {
              writeJson(res, 502, {
                error: 'hermes_ws_failed',
                detail: String(error?.rpc?.message ?? error?.message ?? error)
              });
            }
            return;
          }

          if (!config.hermesSendEnabled) {
            writeJson(res, 501, {
              error: 'hermes_send_disabled',
              detail:
                'Hermes 发指令通道未启用：请用 `npm run hermes:serve` 起带口令的 hermes serve，并用 --hermes-ws 指向它；或加 --hermes-send true 启用实验性 CLI 发送（很慢）。'
            });
            return;
          }

          const result = await hermes.send(sessionId, text, { profile });
          if (!result.ok) {
            writeJson(res, 502, { error: result.error, detail: result.detail });
            return;
          }
          writeJson(res, 200, {
            data: {
              id: `hmsg_local_${Date.now()}`,
              role: 'assistant',
              created: Date.now(),
              text: result.text,
              parts: result.text ? [{ type: 'text', text: result.text }] : []
            }
          });
          return;
        }


      }

      writeJson(res, 404, { error: 'not_found' });
    } catch (error) {
      const message = String(error?.message ?? error);
      if (message.startsWith('HERMES_DB_MISSING')) {
        writeJson(res, 503, { error: 'hermes_unavailable', detail: message });
        return;
      }
      writeJson(res, 500, { error: 'hermes_error', detail: message });
    }
  }

  async function handleClaude(req, res, url) {
    const pathname = url.pathname;
    const base = `${GW_PREFIX}/claude`;
    const nodeId = url.searchParams.get('node') || 'local';
    const source = nodeId === 'local' ? claude : claudeNodes.get(nodeId);
    if (req.method === 'GET' && pathname === `${base}/nodes`) {
      const localAvailable = claude.hasCli();
      const list = [{
        id: 'local',
        name: '本机',
        available: localAvailable,
        readonly: !localAvailable,
        detail: localAvailable ? '' : '本机未找到 claude CLI：用 --claude-cli 指定，或在 config/agents.json 填 claudeCli'
      }];
      for (const [id, node] of claudeNodes) {
        const info = node.info();
        const reason = !info.available
          ? (NODE_PROBE_REASONS[info.probe?.error] ?? '远端未安装 claude CLI')
          : '';
        list.push({ id, name: node.displayName ?? node.host, available: info.available, readonly: !info.available, detail: reason });
      }
      writeJson(res, 200, { data: list });
      return;
    }
    if (!source) {
      writeJson(res, 404, { error: 'node_not_found' });
      return;
    }
    if (req.method === 'GET' && pathname === `${base}/status`) {
      writeJson(res, 200, source.info());
      return;
    }

    try {
      if (req.method === 'GET' && pathname === `${base}/session`) {
        const limit = Number(url.searchParams.get('limit') ?? 100) || 100;
        writeJson(res, 200, { data: await source.listSessions(limit), cursor: null });
        return;
      }

      const match = /^\/__gw\/claude\/session\/([A-Za-z0-9_.:-]+)(\/message)?$/.exec(pathname);
      if (match) {
        const sessionId = match[1];
        if (match[2] === '/message' && req.method === 'GET') {
          writeJson(res, 200, { data: await source.listMessages(sessionId), cursor: null });
          return;
        }
        if (match[2] === '/message' && req.method === 'POST') {
          const body = await readJsonBody(req, res, config.maxBodyBytes);
          if (body === null) return;
          const text = typeof body.text === 'string' ? body.text : '';
          if (!text.trim()) {
            writeJson(res, 400, { error: 'empty_message' });
            return;
          }
          const result = await source.send(sessionId, text);
          if (!result.ok) {
            writeJson(res, result.error === 'claude_cli_missing' ? 501 : 502, {
              error: result.error,
              detail: result.detail
            });
            return;
          }
          writeJson(res, 200, {
            data: {
              id: `cmsg_${Date.now()}`,
              role: 'assistant',
              created: Date.now(),
              text: result.text,
              parts: result.text ? [{ type: 'text', text: result.text }] : []
            }
          });
          return;
        }
        if (!match[2] && req.method === 'GET') {
          const session = await source.getSession(sessionId);
          if (!session) {
            writeJson(res, 404, { error: 'session_not_found' });
            return;
          }
          writeJson(res, 200, session);
          return;
        }
      }

      writeJson(res, 404, { error: 'not_found' });
    } catch (error) {
      writeJson(res, 500, { error: 'claude_error', detail: String(error?.message ?? error) });
    }
  }

  async function handlePair(req, res) {
    const body = await readJsonBody(req, res, config.maxBodyBytes);
    if (body === null) return;

    if (config.pairingRequired !== false) {
      const verdict = auth.verifyPairing(body.code);
      if (!verdict.ok) {
        writeJson(res, 401, { error: verdict.reason });
        return;
      }
    }


    const record = auth.issueToken(body.device ?? '');
    writeJson(res, 200, {
      token: record.token,
      expiresAt: record.expiresAt,
      host: { name: config.hostName, upstream: config.upstreamBaseUrl }
    });
  }

  async function handleSessionRoute(req, res, url, sessionID, rest, directory = '') {
    if (req.method === 'GET' && rest === '') {
      const result = await proxy.requestJson('GET', withDirectory(`/session/${sessionID}`, directory));
      writeJson(res, result.status, result.payload);
      return;
    }

    if (req.method === 'GET' && rest === '/message') {
      const result = await proxy.requestJson('GET', withDirectory(`/session/${sessionID}/message`, directory));
      if (result.status !== 200) {
        writeJson(res, result.status, result.payload);
        return;
      }
      writeJson(res, 200, { data: normalizeMessageList(result.payload), cursor: null });
      return;
    }

    if (req.method === 'POST' && rest === '/message') {
      const body = await readJsonBody(req, res, config.maxBodyBytes);
      if (body === null) return;
      const text = typeof body.text === 'string' ? body.text : '';
      if (!text.trim()) {
        writeJson(res, 400, { error: 'empty_message' });
        return;
      }
      if (text.length > config.maxMessageChars) {
        writeJson(res, 413, { error: 'message_too_long', limit: config.maxMessageChars });
        return;
      }

      const payload = { parts: [{ type: 'text', text }] };

      if (body.model) {
        payload.model = body.model;
      } else {
        const sessionResult = await proxy.requestJson('GET', withDirectory(`/session/${sessionID}`, directory));
        const info = sessionResult.payload?.info ?? sessionResult.payload;
        const model = toModelRef(info?.model);
        if (model) payload.model = model;
        if (info?.model?.variant) payload.variant = info.model.variant;
      }

      if (body.agent) payload.agent = body.agent;
      else {
        const sessionResult = await proxy.requestJson('GET', withDirectory(`/session/${sessionID}`, directory));
        const info = sessionResult.payload?.info ?? sessionResult.payload;
        if (info?.agent) payload.agent = info.agent;
      }

      const result = await proxy.requestJson('POST', withDirectory(`/session/${sessionID}/message`, directory), payload, 180000);
      writeJson(res, result.status, result.payload);
      return;
    }

    if (req.method === 'POST' && rest === '/abort') {
      const result = await proxy.requestJson('POST', withDirectory(`/session/${sessionID}/abort`, directory), {});
      writeJson(res, result.status, result.payload);
      return;
    }

    const permissionMatch = /^\/permission\/([A-Za-z0-9_-]+)$/.exec(rest);
    if (req.method === 'POST' && permissionMatch) {
      const body = await readJsonBody(req, res, config.maxBodyBytes);
      if (body === null) return;
      const response = body.response ?? mapDecision(body.decision);
      if (!response) {
        writeJson(res, 400, { error: 'bad_decision' });
        return;
      }
      const result = await proxy.requestJson(
        'POST',
        withDirectory(`/session/${sessionID}/permissions/${permissionMatch[1]}`, directory),
        { response }
      );
      writeJson(res, result.status, result.payload);
      return;
    }

    writeJson(res, 404, { error: 'not_found' });
  }

  return { handle };
}

function directoryOf(url) {
  const raw = url.searchParams.get('directory') ?? '';
  if (typeof raw !== 'string' || raw.length === 0) return '';
  if (raw.includes('..') || raw.length > 512) return '';
  return raw.replace(/\\/g, '/').replace(/\/+$/, '');
}

function withDirectory(path, directory) {
  if (!directory) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}directory=${encodeURIComponent(directory)}`;
}

export function normalizeSessionList(payload) {
  const raw = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
  return raw.map((item) => {
    const source = item?.info ?? item;
    return {
      id: String(source?.id ?? ''),
      title: String(source?.title ?? '未命名会话'),
      // agent 统一为平台标识；上游的模式名（build / plan）放到 mode
      agent: 'deveco',
      mode: typeof source?.agent === 'string' && source.agent ? source.agent : null,
      model: source?.model ?? null,
      directory: String(source?.directory ?? source?.path?.cwd ?? ''),
      time: { created: Number(source?.time?.created ?? 0), updated: Number(source?.time?.updated ?? 0) },
      archived: source?.time?.archived ?? null
    };
  });
}

export function normalizeMessageList(payload) {
  const raw = Array.isArray(payload) ? payload : Array.isArray(payload?.data) ? payload.data : [];
  return raw
    .map((item) => {
      const info = item?.info ?? item;
      const parts = Array.isArray(item?.parts) ? item.parts : [];
      const id = String(info?.id ?? '');
      if (!id) return null;
      return shapeMessage({
        id,
        role: info?.role,
        created: info?.time?.created,
        completed: info?.time?.completed,
        parts,
        text: parts
          .filter((part) => part?.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('\n')
      });
    })
    .filter(Boolean)
    .sort((a, b) => a.created - b.created);
}

function toModelRef(model) {
  if (!model || typeof model !== 'object') return null;
  if (typeof model.providerID !== 'string') return null;
  const modelID = model.modelID ?? model.id;
  if (typeof modelID !== 'string') return null;
  return { providerID: model.providerID, modelID };
}

function mapDecision(decision) {
  if (decision === 'approve') return 'once';
  if (decision === 'deny') return 'reject';
  if (decision === 'always') return 'always';
  return null;
}

export async function readJsonBody(req, res, limitBytes) {
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limitBytes) {
        writeJson(res, 413, { error: 'payload_too_large', limit: limitBytes });
        return null;
      }
      chunks.push(chunk);
    }
  } catch {
    writeJson(res, 400, { error: 'bad_request' });
    return null;
  }
  if (chunks.length === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    writeJson(res, 400, { error: 'bad_json' });
    return null;
  }
}
