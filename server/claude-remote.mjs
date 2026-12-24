// 通过 SSH 读取/操作另一台机器上的 Claude Code。
// 远程机器只要能免密 SSH 访问，并且安装了 claude CLI（默认 ~/.local/bin/claude）。
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseClaudeJsonl } from './claude.mjs';

export function createRemoteClaude(options = {}) {
  const host = options.host;
  // 用户名来自 config/agents.json（normalizeDevice 默认 root），不再写死字面量
  const user = options.user ?? '';
  const port = options.port ?? 22;
  const key = (options.key ?? '~/.ssh/id_ed25519').replace(/^~/, os.homedir());
  const cli = options.cli ?? '~/.local/bin/claude';
  const defaultTimeout = options.timeoutMs ?? 30000;
  let available = false;
  // 最近一次探测的结果，用于在手机端解释「为什么只读」
  let lastProbe = null;

  function run(script, timeoutMs = defaultTimeout) {
    return new Promise((resolve) => {
      const args = [
        '-i', key,
        '-o', 'BatchMode=yes',
        '-o', 'StrictHostKeyChecking=no',
        '-o', 'ConnectTimeout=8',
        '-p', String(port),
        `${user}@${host}`,
        'bash -s'
      ];
      const child = spawn('ssh', args, { windowsHide: true });
      let out = '';
      let err = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        resolve({ ok: false, error: 'ssh_timeout', detail: `连接 ${host} 超时` });
      }, timeoutMs);
      child.stdout.on('data', (chunk) => {
        out += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk) => {
        err += chunk.toString('utf8');
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve({ ok: false, error: 'ssh_failed', detail: String(error?.message ?? error) });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        if (code === 0) resolve({ ok: true, out });
        else resolve({ ok: false, error: 'ssh_failed', detail: err.slice(-300) || `ssh 退出码 ${code}` });
      });
      child.stdin.end(script);
    });
  }

  async function probe() {
    const result = await run(`[ -x "$HOME/.local/bin/claude" ] && "$HOME/.local/bin/claude" --version >/dev/null 2>&1 && echo ok || true`);
    available = Boolean(result.ok && result.out.trim() === 'ok');
    lastProbe = available
      ? { ok: true, error: '', detail: '' }
      : {
          ok: false,
          error: result.ok ? 'claude_cli_missing' : (result.error ?? 'ssh_failed'),
          detail: result.ok ? '' : String(result.detail ?? '')
        };
    return available;
  }

  function listScript(limit) {
    return `cd "$HOME/.claude/projects" 2>/dev/null || exit 0
for f in $(find . -name '*.jsonl' -printf '%T@ %p\\n' 2>/dev/null | sort -rn | head -${limit} | cut -d' ' -f2-); do
  echo "@@$f"
  stat -c '%Y %s' "$f"
  grep -m1 -o '"cwd":"[^"]*"' "$f" | head -1
  t=$(grep -m1 '"type":"user"' "$f" | grep -o '"content":"[^"]\\{1,120\\}' | head -1 | sed 's/^"content":"//')
  [ -z "$t" ] && t=$(grep -m1 '"type":"user"' "$f" | grep -o '"text":"[^"]\\{1,120\\}' | head -1 | sed 's/^"text":"//')
  echo "$t"
  echo "@@END"
done`;
  }

  function parseList(out) {
    const lines = out.split('\n');
    const sessions = [];
    let current = null;
    let step = 0;
    for (const line of lines) {
      if (line.startsWith('@@')) {
        if (line === '@@END') {
          if (current) sessions.push(current);
          current = null;
          step = 0;
        } else {
          current = { path: line.slice(2), mtime: 0, size: 0, cwd: '', title: '' };
          step = 1;
        }
        continue;
      }
      if (!current) continue;
      if (step === 1) {
        const parts = line.trim().split(/\s+/);
        current.mtime = Number(parts[0] ?? 0) * 1000;
        current.size = Number(parts[1] ?? 0);
        step = 2;
      } else if (step === 2) {
        const match = /"cwd":"(.*)"/.exec(line);
        current.cwd = match ? match[1] : '';
        step = 3;
      } else if (step === 3) {
        current.title = line.trim();
        step = 4;
      }
    }
    return sessions;
  }

  async function listSessions(limit = 100) {
    const result = await run(listScript(Math.max(1, Math.min(limit, 60))));
    if (!result.ok) return [];
    return parseList(result.out).map((item) => {
      const id = path.basename(item.path, '.jsonl');
      const isSub = /[\/]subagents[\/]/i.test(item.path) || /^agent-/.test(id);
      return {
        id,
        title: isSub ? `子代理 · ${item.title || '未命名会话'}` : (item.title || '未命名会话'),
        agent: 'claude',
        model: null,
        directory: item.cwd || path.basename(path.dirname(item.path)),
        created: item.mtime,
        updated: item.mtime,
        status: 'idle',
        messageCount: null,
        subagent: isSub,
        node: host
      };
    });
  }

  async function findFile(sessionId) {
    const safe = String(sessionId).replace(/[^A-Za-z0-9-]/g, '');
    const script = `f=$(find "$HOME/.claude/projects" -name '${safe}.jsonl' 2>/dev/null | head -1); [ -n "$f" ] && echo "$f"`;
    const result = await run(script);
    if (!result.ok) return null;
    const file = result.out.trim();
    return file || null;
  }

  async function getSession(sessionId) {
    const list = await listSessions(60);
    return list.find((item) => item.id === sessionId) ?? null;
  }

  async function listMessages(sessionId, limit = 300) {
    const file = await findFile(sessionId);
    if (!file) return [];
    const result = await run(`head -c 8000000 '${file}'`);
    if (!result.ok) return [];
    const parsed = parseClaudeJsonl(result.out);
    return parsed.messages.slice(-limit).map((message) => ({
      id: message.id,
      role: message.role,
      type: 'text',
      created: message.created,
      completed: message.created,
      parts: message.parts,
      text: message.text,
      subagent: message.sidechain === true
    }));
  }

  async function send(sessionId, text) {
    if (/^agent-/.test(String(sessionId))) {
      return { ok: false, error: 'claude_subagent_readonly', detail: '子代理会话只读，请在主会话里继续' };
    }
    if (!available) {
      return { ok: false, error: 'claude_cli_missing', detail: `${host} 上未找到 claude 命令` };
    }
    const session = await getSession(sessionId);
    const cwd = session?.directory || '$HOME';
    const encoded = Buffer.from(text, 'utf8').toString('base64');
    const script = `cd '${cwd}' 2>/dev/null || cd "$HOME"
text=$(printf '%s' '${encoded}' | base64 -d)
"$HOME/.local/bin/claude" -p "$text" --resume '${sessionId}' --output-format text`;
    const result = await run(script, 180000);
    if (!result.ok) {
      return { ok: false, error: 'claude_failed', detail: result.detail ?? '执行失败' };
    }
    return { ok: true, text: result.out.trim() };
  }

  return {
    host,
    listSessions,
    getSession,
    listMessages,
    send,
    probe,
    hasCli: () => available,
    info: () => ({ cli, entry: '', available, host, probe: lastProbe })
  };
}
