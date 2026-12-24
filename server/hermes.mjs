import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { shapeMessage } from './message-shape.mjs';

const DEFAULT_HOME = path.join(os.homedir(), '.hermes');
const DEFAULT_LIMIT = 200;
const DEFAULT_PROFILE = 'default';

export function hermesHome(env = process.env) {
  const custom = env.HERMES_HOME;
  return custom && custom.trim() ? custom.trim() : DEFAULT_HOME;
}

export function createHermes(options = {}) {
  const env = options.env ?? process.env;
  const cli = options.cli ?? 'hermes';
  const readOnlyHint = options.readOnlyHint ?? true;

  function home() {
    return options.home ?? hermesHome(env);
  }

  function profilesDir() {
    return path.join(home(), 'profiles');
  }

  function listProfiles() {
    const result = [{ id: DEFAULT_PROFILE, directory: home() }];
    try {
      for (const entry of fs.readdirSync(profilesDir(), { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const directory = path.join(profilesDir(), entry.name);
        if (fs.existsSync(path.join(directory, 'state.db'))) {
          result.push({ id: entry.name, directory });
        }
      }
    } catch {
      // no profiles dir
    }
    return result;
  }

  function normalizeProfile(profile) {
    if (typeof profile !== 'string' || !profile.trim()) return DEFAULT_PROFILE;
    const known = listProfiles().find((item) => item.id === profile);
    return known ? known.id : DEFAULT_PROFILE;
  }

  function dbPath(profile = DEFAULT_PROFILE) {
    const id = normalizeProfile(profile);
    if (id === DEFAULT_PROFILE) {
      return options.dbPath ?? path.join(home(), 'state.db');
    }
    return path.join(profilesDir(), id, 'state.db');
  }

  function openDb(profile) {
    const file = dbPath(profile);
    if (!fs.existsSync(file)) {
      throw new Error(`HERMES_DB_MISSING: 找不到 Hermes 会话库 ${file}`);
    }
    return new DatabaseSync(file, { readOnly: readOnlyHint });
  }

  function withDb(profile, fn) {
    let db;
    try {
      db = openDb(profile);
      return fn(db);
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
    }
  }

  function listSessions(limit = DEFAULT_LIMIT, profile = DEFAULT_PROFILE) {
    return withDb(profile, (db) => {
      const rows = db
        .prepare(
          `SELECT id, title, source, cwd, model, started_at, ended_at, last_activity_at,
                  message_count, archived, pinned, profile_name
             FROM sessions
            WHERE COALESCE(hidden, 0) = 0
            ORDER BY COALESCE(last_activity_at, started_at, 0) DESC
            LIMIT ?`
        )
        .all(limit);
      return rows.map((row) => toSession(row, normalizeProfile(profile)));
    });
  }

  function getSession(sessionId, profile = DEFAULT_PROFILE) {
    return withDb(profile, (db) => {
      const row = db
        .prepare(
          `SELECT id, title, source, cwd, model, started_at, ended_at, last_activity_at,
                  message_count, archived, pinned, profile_name
             FROM sessions WHERE id = ?`
        )
        .get(sessionId);
      return row ? toSession(row, normalizeProfile(profile)) : null;
    });
  }

  function listMessages(sessionId, limit = 300, profile = DEFAULT_PROFILE) {
    return withDb(profile, (db) => {
      const rows = db
        .prepare(
          `SELECT id, role, content, timestamp, display_kind, compacted
             FROM messages
            WHERE session_id = ?
              AND role IN ('user', 'assistant')
              AND COALESCE(active, 1) = 1
              AND TRIM(COALESCE(content, '')) <> ''
            ORDER BY COALESCE(timestamp, 0) ASC, id ASC
            LIMIT ?`
        )
        .all(sessionId, limit);
      return rows.map(toMessage);
    });
  }

  function send(sessionId, text, sendOptions = {}) {
    const profile = normalizeProfile(sendOptions.profile);
    const session = getSession(sessionId, profile);
    const cwd = sendOptions.cwd ?? session?.directory ?? process.cwd();
    const timeoutMs = sendOptions.timeoutMs ?? 180000;

    return new Promise((resolve) => {
      const args = ['-z', text, '--resume', sessionId];
      if (profile !== DEFAULT_PROFILE) args.unshift('-p', profile);
      const child = spawn(cli, args, { cwd, env: { ...env }, windowsHide: true });
      let stdout = '';
      let stderr = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        resolve({ ok: false, error: 'hermes_timeout', detail: `超过 ${Math.round(timeoutMs / 1000)} 秒未返回` });
      }, timeoutMs);

      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, error: 'hermes_cli_missing', detail: String(error?.message ?? error) });
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code !== 0) {
          resolve({ ok: false, error: 'hermes_failed', detail: (stderr || stdout).slice(-1500) });
          return;
        }
        resolve({ ok: true, text: stdout.trim() });
      });
    });
  }


  function configModel() {
    const file = path.join(home(), 'config.yaml');
    try {
      const text = fs.readFileSync(file, 'utf8');
      const lines = text.split(/\r?\n/);
      let inModel = false;
      const out = { provider: '', model: '' };
      for (const line of lines) {
        if (/^[A-Za-z_]/.test(line)) {
          inModel = /^model:/.test(line);
          continue;
        }
        if (!inModel) continue;
        const match = /^\s{2}(provider|default):\s*(.*)$/.exec(line);
        if (match) {
          const value = match[2].trim().replace(/^['"]|['"]$/g, '');
          if (match[1] === 'provider') out.provider = value;
          else out.model = value;
        }
      }
      return out;
    } catch {
      return { provider: '', model: '' };
    }
  }

  function setConfigModel(provider, model) {
    return new Promise((resolve) => {
      const args = ['config', 'set', 'model.provider', provider];
      const first = spawn(cli, args, { env: { ...env }, windowsHide: true });
      let err = '';
      first.stderr.on('data', (chunk) => {
        err += chunk.toString('utf8');
      });
      first.on('error', (error) => resolve({ ok: false, detail: String(error?.message ?? error) }));
      first.on('close', (code) => {
        if (code !== 0) {
          resolve({ ok: false, detail: err.slice(-800) || `exit ${code}` });
          return;
        }
        const second = spawn(cli, ['config', 'set', 'model.default', model], { env: { ...env }, windowsHide: true });
        let err2 = '';
        second.stderr.on('data', (chunk) => {
          err2 += chunk.toString('utf8');
        });
        second.on('error', (error2) => resolve({ ok: false, detail: String(error2?.message ?? error2) }));
        second.on('close', (code2) => {
          if (code2 !== 0) {
            resolve({ ok: false, detail: err2.slice(-800) || `exit ${code2}` });
            return;
          }
          resolve({ ok: true, provider, model });
        });
      });
    });
  }
  return { listProfiles, normalizeProfile, dbPath, listSessions, getSession, listMessages, send, configModel, setConfigModel };
}

function toSession(row, profile) {
  const started = Number(row.started_at ?? 0) * 1000;
  const updated = Number(row.last_activity_at ?? row.ended_at ?? row.started_at ?? 0) * 1000;
  return {
    id: String(row.id),
    title: fallbackTitle(row),
    agent: 'hermes',
    model: row.model ?? null,
    directory: String(row.cwd ?? ''),
    source: String(row.source ?? ''),
    profile,
    messageCount: Number(row.message_count ?? 0),
    time: { created: started, updated: updated || started },
    archived: row.archived ? 1 : null
  };
}

function fallbackTitle(row) {
  const explicit = typeof row.title === 'string' ? row.title.trim() : '';
  if (explicit) return explicit;
  const cwd = typeof row.cwd === 'string' ? row.cwd : '';
  const base = cwd.split(/[\\/]/).filter(Boolean).pop() ?? '';
  const stamp = Number(row.started_at ?? 0);
  const when = stamp ? new Date(stamp * 1000) : null;
  const label = when
    ? `${when.getMonth() + 1}/${when.getDate()} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
    : '';
  const parts = [base, label].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : '未命名会话';
}

export function toMessage(row) {
  const content = typeof row.content === 'string' ? row.content : '';
  return {
    ...shapeMessage({
      id: `hmsg_${row.id}`,
      role: row.role,
      created: Number(row.timestamp ?? 0) * 1000,
      parts: content ? [{ type: 'text', text: content, id: `hpart_${row.id}` }] : [],
      text: content
    }),
    compacted: Boolean(row.compacted)
  };
}
