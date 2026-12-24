import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeMessageList, normalizeSessionList } from '../server/routes.mjs';
import { toMessage } from '../server/hermes.mjs';
import { parseClaudeJsonl } from '../server/claude.mjs';
import { checkMessage, checkSession, shapeMessage } from '../server/message-shape.mjs';

// DevEco(OpenCode) 上游消息：info + parts，含文本、工具与上游专有的 step-* 分片
const DEVECO_PAYLOAD = {
  data: [
    { info: { id: 'm2', role: 'assistant', time: { created: 20, completed: 30 } }, parts: [
      { type: 'text', text: 'done' },
      { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command: 'ls' } } },
      { type: 'step-start' }
    ] },
    { info: { id: 'm1', role: 'user', time: { created: 10 } }, parts: [{ type: 'text', text: 'hi' }] },
    { info: { id: '', role: 'user' }, parts: [{ type: 'text', text: 'dropped' }] }
  ]
};

const HERMES_ROW = { id: 7, role: 'assistant', content: 'hello there', timestamp: 1700000000, compacted: 0 };

const CLAUDE_JSONL = [
  JSON.stringify({ type: 'user', sessionId: 's1', cwd: '/tmp/proj', message: { role: 'user', content: 'hello' } }),
  JSON.stringify({
    type: 'assistant',
    sessionId: 's1',
    message: { role: 'assistant', content: [
      { type: 'thinking', thinking: 'plan' },
      { type: 'text', text: 'done' },
      { type: 'tool_use', name: 'Bash', input: { command: 'ls' } }
    ] }
  })
].join('\n');

test('DevEco 转换器输出标准结构，并过滤空 id、按时间排序', () => {
  const messages = normalizeMessageList(DEVECO_PAYLOAD);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages.map((item) => item.id), ['m1', 'm2']);
  assert.equal(messages[1].completed, 30);
  assert.equal(messages[1].text, 'done');
  for (const message of messages) {
    assert.deepEqual(checkMessage(message), [], `DevEco ${message.id} 结构不符`);
  }
});

test('DevEco 的 step-* 分片只在上游保留，严格模式会拒绝', () => {
  const [, assistant] = normalizeMessageList(DEVECO_PAYLOAD);
  assert.equal(checkMessage(assistant, { strictParts: true }).length > 0, true);
});

test('Hermes 转换器输出标准结构并保留 compacted', () => {
  const message = toMessage(HERMES_ROW);
  assert.deepEqual(checkMessage(message, { strictParts: true }), []);
  assert.equal(message.id, 'hmsg_7');
  assert.equal(message.created, 1700000000 * 1000);
  assert.equal(message.compacted, false);
  assert.equal(message.parts[0].type, 'text');
});

test('Claude 转换器把 thinking / tool_use 映射为 reasoning / tool', () => {
  const parsed = parseClaudeJsonl(CLAUDE_JSONL);
  assert.equal(parsed.messages.length, 2);
  const assistant = parsed.messages[1];
  assert.deepEqual(assistant.parts.map((part) => part.type), ['reasoning', 'text', 'tool']);
  assert.equal(assistant.parts[2].tool, 'Bash');

  for (const raw of parsed.messages) {
    const message = shapeMessage({
      id: raw.id,
      role: raw.role,
      created: raw.created,
      completed: raw.created,
      parts: raw.parts,
      text: raw.text
    });
    assert.deepEqual(checkMessage(message, { strictParts: true }), []);
  }
});

test('结构校验能指出缺字段与非法 part', () => {
  assert.ok(checkMessage({ id: '', role: 'user', type: 'text', created: 1, completed: null, parts: [], text: '' }).length > 0);
  assert.ok(checkMessage({ id: 'a', role: 'bot', type: 'text', created: 1, completed: null, parts: [], text: '' }).length > 0);
  assert.ok(
    checkMessage({ id: 'a', role: 'user', type: 'text', created: 1, completed: null, parts: [{ type: 'image' }], text: '' }, { strictParts: true }).length > 0
  );
});

test('会话结构校验兼容顶层时间与 time 对象', () => {
  assert.deepEqual(checkSession({ id: 's1', title: 't', agent: 'claude', created: 1, updated: 2 }), []);
  assert.deepEqual(checkSession({ id: 's2', title: 't', agent: 'hermes', time: { created: 1, updated: 2 } }), []);
  assert.ok(checkSession({ id: '', title: 't', agent: 'hermes', time: { created: 1, updated: 2 } }).length > 0);
});

test('DevEco 会话转换器输出统一字段，上游模式名进 mode', () => {
  const sessions = normalizeSessionList({
    data: [
      { info: { id: 's1', title: 'demo', agent: 'build', time: { created: 1, updated: 2 } } },
      { info: { id: 's2', title: 'plain', time: { created: 1, updated: 2 } } }
    ]
  });
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].agent, 'deveco');
  assert.equal(sessions[0].mode, 'build');
  assert.equal(sessions[1].mode, null);
  for (const session of sessions) assert.deepEqual(checkSession(session), []);
});
