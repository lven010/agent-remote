import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { listen } from '../server/index.mjs';

function startUpstream() {
  const state = { sentPayloads: [] };
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/session/ses_1/message') && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        state.sentPayloads.push({ url: req.url, body: JSON.parse(body || '{}') });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            info: { id: 'msg_new', role: 'assistant', sessionID: 'ses_1', time: { created: 3 } },
            parts: [{ type: 'text', text: 'ok' }]
          })
        );
      });
      return;
    }
    if (req.url.startsWith('/session/ses_1/message')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            info: { id: 'msg_1', role: 'assistant', sessionID: 'ses_1', time: { created: 1 } },
            parts: [{ type: 'text', text: 'hi' }]
          }
        ])
      );
      return;
    }
    if (req.url.startsWith('/session/ses_1')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'ses_1',
          title: 'demo',
          agent: 'build',
          model: { providerID: 'deveco', id: 'm1' },
          time: { created: 1, updated: 2 }
        })
      );
      return;
    }
    if (req.url.startsWith('/session')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'ses_1',
            title: 'demo',
            agent: 'build',
            model: { providerID: 'deveco', id: 'm1' },
            directory: '/workspace',
            time: { created: 1, updated: 2 }
          }
        ])
      );
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":"not_found"}');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}`, state });
    });
  });
}

async function startGateway(upstreamBaseUrl) {
  const config = {
    listenHost: '127.0.0.1',
    listenPort: 0,
    upstreamBaseUrl,
    upstreamUsername: 'deveco',
    upstreamPassword: 'secret',
    pairingCodeTtlMs: 60000,
    tokenTtlMs: 60000,
    maxBodyBytes: 64 * 1024,
    maxMessageChars: 20000,
    hostName: 'test-host'
  };
  return listen(config);
}

test('end to end gateway smoke', async () => {
  const upstream = await startUpstream();
  const gateway = await startGateway(upstream.baseUrl);
  const base = `http://127.0.0.1:${gateway.port}`;

  try {
    const info = await fetch(`${base}/__gw/info`).then((r) => r.json());
    assert.equal(info.host, 'test-host');
    assert.equal(info.pairingRequired, true);

    const badPair = await fetch(`${base}/__gw/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: '999999' === gateway.auth.code ? '111111' : '999999' })
    });
    assert.equal(badPair.status, 401);

    const pairRes = await fetch(`${base}/__gw/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: gateway.auth.code, device: 'test' })
    });
    assert.equal(pairRes.status, 200);
    const { token } = await pairRes.json();
    assert.ok(token);

    const unauthorized = await fetch(`${base}/__gw/session`);
    assert.equal(unauthorized.status, 401);

    const headers = { authorization: `Bearer ${token}` };

    const sessions = await fetch(`${base}/__gw/session`, { headers }).then((r) => r.json());
    assert.equal(sessions.data.length, 1);
    assert.equal(sessions.data[0].id, 'ses_1');

    const messages = await fetch(`${base}/__gw/session/ses_1/message`, { headers }).then((r) => r.json());
    assert.equal(messages.data[0].parts[0].text, 'hi');

    const sent = await fetch(`${base}/__gw/session/ses_1/message`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hello' })
    });
    assert.equal(sent.status, 200);
    const lastPayload = upstream.state.sentPayloads.at(-1);
    assert.equal(lastPayload.body.parts[0].text, 'hello');
    assert.equal(lastPayload.body.model.providerID, 'deveco');
    assert.equal(lastPayload.body.model.modelID, 'm1');
    assert.equal(lastPayload.body.agent, 'build');

    const empty = await fetch(`${base}/__gw/session/ses_1/message`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ text: '   ' })
    });
    assert.equal(empty.status, 400);

    const health = await fetch(`${base}/__gw/health`, { headers }).then((r) => r.json());
    assert.equal(health.ok, true);

    const shell = await fetch(`${base}/`);
    assert.equal(shell.status, 200);
    const html = await shell.text();
    assert.ok(html.includes('AgentRemote'));

    const traversal = await fetch(`${base}/..%2F..%2Fserver%2Fconfig.mjs`);
    assert.ok([403, 404].includes(traversal.status));
  } finally {
    gateway.server.close();
    upstream.server.close();
  }
});
