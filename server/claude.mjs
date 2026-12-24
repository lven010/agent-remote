// 读取本机 Claude Code 的会话文件（~/.claude/projects/<项目>/<sessionId>.jsonl）。
// 只读扫描 + 可选发送（需要本机 claude CLI）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { shapeMessage } from './message-shape.mjs';

const DEFAULT_HOME = path.join(os.homedir(), '.claude');
const DEFAULT_LIMIT = 200;

export function claudeHome(env = process.env) {
  const custom = env.CLAUDE_HOME;
  return custom && custom.trim() ? custom.trim() : DEFAULT_HOME;
}

export function createClaude(options = {}) {
  const env = options.env ?? process.env;
  const cli = options.cli ?? 'claude';
  const entry = options.entry ?? '';
  const cache = new Map();

  function home() {
    return options.home ?? claudeHome(env);
  }

  function projectsDir() {
    return path.join(home(), 'projects');
  }

  function scan() {
    const root = projectsDir();
    const out = [];

    // 递归扫描：子代理会话位于 <项目>/<主会话>/subagents/agent-*.jsonl
    function walk(dir, project, depth) {
      if (depth > 4) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, project || entry.name, depth + 1);
          continue;
        }
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
        let stat;
        try {
          stat = fs.statSync(full);
        } catch {
          continue;
        }
        out.push({
          file: full,
          id: entry.name.replace(/\.jsonl$/, ''),
          project,
          mtime: stat.mtimeMs,
          size: stat.size,
          subagent: /[\\/]subagents[\\/]/i.test(full)
        });
      }
    }

    walk(root, '', 0);
    return out.sort((a, b) => b.mtime - a.mtime);
  }

  function parse(file, mtime, size) {
    const cached = cache.get(file);
    if (cached && cached.mtime === mtime && cached.size === size) return cached.parsed;
    let raw = '';
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      return { sessionId: '', cwd: '', title: '', model: '', messages: [] };
    }
    const parsed = parseClaudeJsonl(raw);
    cache.set(file, { mtime, size, parsed });
    return parsed;
  }

  function toSession(entryInfo, parsed) {
    const first = parsed.messages[0]?.created ?? entryInfo.mtime;
    const last = parsed.messages[parsed.messages.length - 1]?.created ?? entryInfo.mtime;
    const isSub = entryInfo.subagent === true;
    // 子代理文件的 sessionId 字段是主会话 id，必须用文件名（agent-xxx）作 id
    return {
      id: isSub ? entryInfo.id : (parsed.sessionId || entryInfo.id),
      title: isSub ? `子代理 · ${parsed.title || '未命名会话'}` : (parsed.title || '未命名会话'),
      agent: 'claude',
      model: parsed.model || null,
      directory: parsed.cwd || entryInfo.project,
      created: first,
      updated: Math.max(last, entryInfo.mtime),
      status: 'idle',
      messageCount: parsed.messages.length,
      subagent: isSub
    };
  }

  function listSessions(limit = 100) {
    return scan()
      .slice(0, Math.max(1, Math.min(limit, DEFAULT_LIMIT)))
      .map((item) => toSession(item, parse(item.file, item.mtime, item.size)));
  }

  function findEntry(sessionId) {
    return scan().find((item) => item.id === sessionId);
  }

  function getSession(sessionId) {
    const fileEntry = findEntry(sessionId);
    if (!fileEntry) return null;
    return toSession(fileEntry, parse(fileEntry.file, fileEntry.mtime, fileEntry.size));
  }

  function listMessages(sessionId, limit = 300) {
    const fileEntry = findEntry(sessionId);
    if (!fileEntry) return [];
    const parsed = parse(fileEntry.file, fileEntry.mtime, fileEntry.size);
    return parsed.messages.slice(-limit).map((message) => ({
      ...shapeMessage({
        id: message.id,
        role: message.role,
        created: message.created,
        completed: message.created,
        parts: message.parts,
        text: message.text
      }),
      subagent: message.sidechain === true
    }));
  }

  function hasCli() {
    return options.cliAvailable === true;
  }

  // 宿主进程可能注入 NODE_OPTIONS/NODE_PATH，会让 claude 子进程加载失败
  function childEnv() {
    const copy = { ...env };
    delete copy.NODE_OPTIONS;
    delete copy.NODE_PATH;
    return copy;
  }

  function send(sessionId, text) {
    if (!hasCli()) {
      return Promise.resolve({
        ok: false,
        error: 'claude_cli_missing',
        detail: '本机未找到 claude 命令，暂不支持向 Claude Code 发送指令'
      });
    }
    const fileEntry = findEntry(sessionId);
    if (fileEntry?.subagent === true) {
      return Promise.resolve({
        ok: false,
        error: 'claude_subagent_readonly',
        detail: '子代理会话只读，请在主会话里继续'
      });
    }
    const session = fileEntry ? parse(fileEntry.file, fileEntry.mtime, fileEntry.size) : null;
    const cwd = session?.cwd || process.cwd();
    return new Promise((resolve) => {
      const args = ['-p', text, '--resume', sessionId, '--output-format', 'text'];
      const binary = /\.exe$/i.test(entry);
      const child = entry && binary
        ? spawn(entry, args, { cwd, env: childEnv(), windowsHide: true })
        : entry
          ? spawn(process.execPath, [entry, ...args], { cwd, env: childEnv(), windowsHide: true })
          : spawn(cli, args, { cwd, env: childEnv(), windowsHide: true, shell: true });
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        resolve({ ok: false, error: 'claude_timeout', detail: '超过 180 秒未返回' });
      }, 180000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve({ ok: false, error: 'claude_failed', detail: String(error?.message ?? error) });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        if (code === 0) resolve({ ok: true, text: stdout.trim() });
        else resolve({ ok: false, error: 'claude_failed', detail: (stderr || stdout).slice(-500) });
      });
    });
  }

  return {
    home,
    listSessions,
    getSession,
    listMessages,
    send,
    hasCli,
    info: () => ({ cli, entry, available: hasCli() })
  };
}

export function parseClaudeJsonl(raw) {
  let sessionId = '';
  let cwd = '';
  let title = '';
  let model = '';
  const messages = [];
  for (const line of String(raw ?? '').split('\n')) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const sidechain = row.isSidechain === true;
    if (!sessionId && row.sessionId) sessionId = String(row.sessionId);
    if (!cwd && row.cwd) cwd = String(row.cwd);
    if (row.type !== 'user' && row.type !== 'assistant') continue;
    const msg = row.message;
    if (!msg || typeof msg !== 'object') continue;
    const role = msg.role === 'user' ? 'user' : 'assistant';
    const parts = partsOf(msg.content);
    if (parts.length === 0) continue;
    const text = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
    if (!title && role === 'user' && text.trim()) title = text.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!model && typeof msg.model === 'string' && msg.model) model = msg.model;
    messages.push({
      id: String(row.uuid ?? msg.id ?? `${sessionId}-${messages.length}`),
      role,
      created: Date.parse(row.timestamp) || 0,
      parts,
      text,
      sidechain
    });
  }
  return { sessionId, cwd, title, model, messages };
}

function partsOf(content) {
  if (typeof content === 'string') {
    return content.trim() ? [{ type: 'text', text: clipText(content) }] : [];
  }
  if (!Array.isArray(content)) return [];
  const parts = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'text' && typeof item.text === 'string' && item.text.trim()) {
      parts.push({ type: 'text', text: clipText(item.text) });
    } else if (item.type === 'thinking' && typeof item.thinking === 'string' && item.thinking.trim()) {
      parts.push({ type: 'reasoning', text: clipText(item.thinking) });
    } else if (item.type === 'tool_use') {
      parts.push({
        type: 'tool',
        tool: String(item.name ?? 'tool'),
        state: { status: 'completed', input: item.input ?? {} }
      });
    }
  }
  return parts;
}

function clipText(value) {
  const text = String(value ?? '');
  return text.length > 4000 ? `${text.slice(0, 4000)}…` : text;
}
