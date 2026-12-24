import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createProxy, isAllowedUpstreamPath } from '../server/proxy.mjs';

function startUpstream(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function makeConfig(baseUrl) {
  return {
    upstreamBaseUrl: baseUrl,
    upstreamUsername: 'deveco',
    upstreamPassword: 'secret'
  };
}

test('rejects path traversal and protocol tricks', () => {
  assert.equal(isAllowedUpstreamPath('/api/session'), true);
  assert.equal(isAllowedUpstreamPath('/session'), true);
  assert.equal(isAllowedUpstreamPath('/session/ses_1/message'), true);
  assert.equal(isAllowedUpstreamPath('/api/session/ses_1/message?limit=10'), true);
  assert.equal(isAllowedUpstreamPath('/api/../secret'), false);
  assert.equal(isAllowedUpstreamPath('/api//evil'), false);
  assert.equal(isAllowedUpstreamPath('/etc/passwd'), false);
  assert.equal(isAllowedUpstreamPath('http://evil.com/api/x'), false); // gate-allow: no-external-host
  assert.equal(isAllowedUpstreamPath(undefined), false);
});

test('forwards basic auth and parses json', async () => {
  let seenAuth = '';
  const upstream = await startUpstream((req, res) => {
    seenAuth = req.headers.authorization ?? '';
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'ses_1' }] }));
  });
  try {
    const proxy = createProxy(makeConfig(upstream.baseUrl));
    const result = await proxy.requestJson('GET', '/api/session');
    assert.equal(result.status, 200);
    assert.equal(result.payload.data[0].id, 'ses_1');
    assert.equal(seenAuth, `Basic ${Buffer.from('deveco:secret').toString('base64')}`);
  } finally {
    upstream.server.close();
  }
});

test('normalizes upstream errors', async () => {
  const upstream = await startUpstream((req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ message: 'nope' }));
  });
  try {
    const proxy = createProxy(makeConfig(upstream.baseUrl));
    const result = await proxy.requestJson('GET', '/api/session');
    assert.equal(result.status, 401);
    assert.equal(result.payload.error, 'upstream_error');
    assert.equal(result.payload.status, 401);
  } finally {
    upstream.server.close();
  }
});

test('reports unreachable upstream', async () => {
  const proxy = createProxy(makeConfig('http://127.0.0.1:1'));
  const result = await proxy.requestJson('GET', '/api/session');
  assert.equal(result.status, 502);
  assert.equal(result.payload.error, 'upstream_unreachable');
});

test('blocks disallowed upstream path without calling network', async () => {
  const proxy = createProxy(makeConfig('http://127.0.0.1:1'));
  const result = await proxy.requestJson('GET', '/api/../x');
  assert.equal(result.status, 400);
  assert.equal(result.payload.error, 'bad_upstream_path');
});

test('streams sse chunks through', async () => {
  const upstream = await startUpstream((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"type":"a"}\n\n');
    setTimeout(() => {
      res.write('data: {"type":"b"}\n\n');
      res.end();
    }, 20);
  });
  try {
    const proxy = createProxy(makeConfig(upstream.baseUrl));
    const chunks = [];
    const fakeRes = {
      headersSent: false,
      writableEnded: false,
      listeners: {},
      writeHead() {
        this.headersSent = true;
      },
      flushHeaders() {},
      on(event, handler) {
        this.listeners[event] = handler;
      },
      write(chunk) {
        chunks.push(chunk.toString());
        return true;
      },
      end() {
        this.writableEnded = true;
      }
    };
    await proxy.requestStream('/api/event', fakeRes);
    const joined = chunks.join('');
    assert.ok(joined.includes('data: {"type":"a"}'));
    assert.ok(joined.includes('data: {"type":"b"}'));
    assert.equal(fakeRes.writableEnded, true);
  } finally {
    upstream.server.close();
  }
});
