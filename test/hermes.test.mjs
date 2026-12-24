import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHermes } from '../server/hermes.mjs';

function makeDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-test-'));
  const file = path.join(dir, 'state.db');
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY, title TEXT, source TEXT, cwd TEXT, model TEXT,
      started_at REAL, ended_at REAL, last_activity_at REAL, message_count INTEGER,
      archived INTEGER, hidden INTEGER, pinned INTEGER, profile_name TEXT
    );
    CREATE TABLE messages (
      id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT,
      timestamp REAL, display_kind TEXT, compacted INTEGER, active INTEGER
    );
  `);
  const insertSession = db.prepare(
    `INSERT INTO sessions (id,title,source,cwd,model,started_at,last_activity_at,message_count,archived,hidden,pinned,profile_name)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  insertSession.run('ses_a', '会话 A', 'cli', '/workspace/a', 'm1', 1000, 3000, 3, 0, 0, 0, 'default');
  insertSession.run('ses_b', '会话 B', 'telegram', '/workspace/b', 'm2', 2000, 4000, 1, 0, 0, 0, 'default');
  insertSession.run('ses_hidden', '隐藏', 'cli', '/workspace/c', 'm1', 500, 600, 1, 0, 1, 0, 'default');

  const insertMessage = db.prepare(
    `INSERT INTO messages (id,session_id,role,content,timestamp,display_kind,compacted,active) VALUES (?,?,?,?,?,?,?,?)`
  );
  insertMessage.run(1, 'ses_a', 'user', '你好', 1001, null, 0, 1);
  insertMessage.run(2, 'ses_a', 'assistant', '你好，有什么可以帮你？', 1002, null, 0, 1);
  insertMessage.run(3, 'ses_a', 'tool', 'ignored', 1003, null, 0, 0);
  db.close();
  return { dir, file };
}

test('lists visible sessions newest first', () => {
  const { dir, file } = makeDb();
  try {
    const hermes = createHermes({ dbPath: file });
    const sessions = hermes.listSessions();
    assert.equal(sessions.length, 2);
    assert.deepEqual(
      sessions.map((s) => s.id),
      ['ses_b', 'ses_a']
    );
    assert.equal(sessions[1].title, '会话 A');
    assert.equal(sessions[1].directory, '/workspace/a');
    assert.equal(sessions[1].time.updated, 3000 * 1000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lists only active messages in order', () => {
  const { dir, file } = makeDb();
  try {
    const hermes = createHermes({ dbPath: file });
    const messages = hermes.listMessages('ses_a');
    assert.equal(messages.length, 2);
    assert.equal(messages[0].role, 'user');
    assert.equal(messages[0].text, '你好');
    assert.equal(messages[1].text, '你好，有什么可以帮你？');
    assert.equal(messages[1].parts[0].type, 'text');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('getSession returns null for unknown id', () => {
  const { dir, file } = makeDb();
  try {
    const hermes = createHermes({ dbPath: file });
    assert.equal(hermes.getSession('nope'), null);
    assert.equal(hermes.getSession('ses_a').title, '会话 A');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing database raises a typed error', () => {
  const hermes = createHermes({ dbPath: path.join(os.tmpdir(), 'definitely-missing-hermes.db') });
  assert.throws(() => hermes.listSessions(), /HERMES_DB_MISSING/);
});

test('send reports missing cli instead of throwing', async () => {
  const { dir, file } = makeDb();
  try {
    const hermes = createHermes({ dbPath: file, cli: 'definitely-not-a-real-cli-xyz' });
    const result = await hermes.send('ses_a', 'hi', { timeoutMs: 3000 });
    assert.equal(result.ok, false);
    assert.ok(['hermes_cli_missing', 'hermes_failed'].includes(result.error));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
