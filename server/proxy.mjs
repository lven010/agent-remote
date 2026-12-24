const ALLOWED_PATH = /^\/(?:api|session|project|path|permission|stats)(?:\/[A-Za-z0-9/_.:~%-]*)?$/;
const DEFAULT_TIMEOUT_MS = 30000;
const HEARTBEAT_MS = 25000;

export function isAllowedUpstreamPath(path) {
  if (typeof path !== 'string') return false;
  if (path.includes('..') || path.includes('//')) return false;
  return ALLOWED_PATH.test(path.split('?')[0]);
}

function upstreamAuthHeader(config) {
  const raw = `${config.upstreamUsername}:${config.upstreamPassword}`;
  return `Basic ${Buffer.from(raw, 'utf8').toString('base64')}`;
}

function upstreamUrl(config, path) {
  return `${config.upstreamBaseUrl}${path}`;
}

export function createProxy(config) {
  const authHeader = upstreamAuthHeader(config);

  async function requestJson(method, path, payload, timeoutMs = DEFAULT_TIMEOUT_MS) {
    if (!isAllowedUpstreamPath(path)) {
      return { status: 400, payload: { error: 'bad_upstream_path' } };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers = {
      authorization: authHeader,
      accept: 'application/json'
    };
    const init = { method, headers, signal: controller.signal };
    if (payload !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(payload);
    }

    try {
      const response = await fetch(upstreamUrl(config, path), init);
      const text = await response.text();
      let parsed = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { raw: text.slice(0, 2000) };
        }
      }
      if (response.ok) return { status: response.status, payload: parsed };
      return {
        status: response.status,
        payload: { error: 'upstream_error', status: response.status, detail: parsed }
      };
    } catch (error) {
      const aborted = error?.name === 'AbortError';
      return {
        status: aborted ? 504 : 502,
        payload: {
          error: aborted ? 'upstream_timeout' : 'upstream_unreachable',
          detail: String(error?.message ?? error)
        }
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function requestStream(path, res) {
    if (!isAllowedUpstreamPath(path)) {
      writeJson(res, 400, { error: 'bad_upstream_path' });
      return;
    }

    const controller = new AbortController();
    let closed = false;
    res.on('close', () => {
      closed = true;
      controller.abort();
    });

    let response;
    try {
      response = await fetch(upstreamUrl(config, path), {
        headers: { authorization: authHeader, accept: 'text/event-stream' },
        signal: controller.signal
      });
    } catch (error) {
      if (!closed) writeJson(res, 502, { error: 'upstream_unreachable', detail: String(error?.message ?? error) });
      return;
    }

    if (!response.ok || !response.body) {
      const text = await safeText(response);
      if (!closed) {
        writeJson(res, 502, { error: 'upstream_error', status: response.status, detail: text.slice(0, 500) });
      }
      return;
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    res.write(': connected\n\n');

    const heartbeat = setInterval(() => {
      if (!closed) res.write(': ping\n\n');
    }, HEARTBEAT_MS);

    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (closed) break;
        res.write(Buffer.from(value));
      }
    } catch {
      // stream interrupted; close below
    } finally {
      clearInterval(heartbeat);
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
      if (!res.writableEnded) res.end();
    }
  }

  async function openStream(path, handlers = {}) {
    if (!isAllowedUpstreamPath(path)) {
      handlers.onClose?.();
      return { ok: false, error: 'bad_upstream_path' };
    }
    const controller = new AbortController();
    let response;
    try {
      response = await fetch(upstreamUrl(config, path), {
        headers: { authorization: authHeader, accept: 'text/event-stream' },
        signal: controller.signal
      });
    } catch {
      handlers.onClose?.();
      return { ok: false, error: 'upstream_unreachable' };
    }
    if (!response.ok || !response.body) {
      handlers.onClose?.();
      return { ok: false, error: 'upstream_error', status: response.status };
    }
    const reader = response.body.getReader();
    (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          handlers.onChunk?.(Buffer.from(value));
        }
      } catch {
        // stream interrupted; close below
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        handlers.onClose?.();
      }
    })();
    return { ok: true, close: () => controller.abort() };
  }

  return { requestJson, requestStream, openStream };
}

async function safeText(response) {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

export function writeJson(res, status, payload) {
  const body = JSON.stringify(payload ?? {});
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store'
  });
  res.end(body);
}
