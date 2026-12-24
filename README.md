<div align="center">

# AgentRemote

**Put the AI coding agents that run on your computer in your pocket.**

The phone is only a remote control — the agent keeps running on your computer.

[![License: MIT](https://img.shields.io/badge/license-MIT-07c160.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-339933.svg)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/platform-Web%20%C2%B7%20Android-1f6feb.svg)](#installation)
[![PRs](https://img.shields.io/badge/PRs-welcome-07c160.svg)](https://github.com/lven010/agent-remote)
[![CI](https://github.com/lven010/agent-remote/actions/workflows/ci.yml/badge.svg)](https://github.com/lven010/agent-remote/actions/workflows/ci.yml)

</div>

<p align="center">
  <img src="docs/logo/agent-remote.svg" width="128" alt="AgentRemote logo" />
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <img src="docs/images/screenshot-list.png" width="300" alt="Session list: multi-agent tabs and device switcher" />
  <img src="docs/images/screenshot-chat.png" width="300" alt="Chat view: streaming replies, thinking process and approvals" />
</p>

<p align="center"><sub>Left: agent tabs and device switching · Right: chat, thinking process and live progress</sub></p>

---

## Why

Long-running tasks stay on the computer while you walk away from the keyboard. AgentRemote gives you a mobile console:

- Browse sessions, chat history, thinking process and tool calls
- Send instructions, approve permissions, abort tasks
- Always see the remaining quota at the top

**It does not move the agent to your phone**: the gateway only proxies traffic — model calls and code execution still happen on your own computer.

## Subagents are no longer a black box

When `claude` is used as a subagent, the task runs in its own process and the main session only gets a final one-line conclusion: which files it read, which commands it ran, where it got stuck — all invisible.

AgentRemote lists subagent sessions as first-class sessions:

<p align="center">
  <img src="docs/images/screenshot-subagent.png" width="300" alt="Subagent session: thinking process, tool calls and the subagent badge" />
</p>

- The session list shows `subagents/agent-*.jsonl` directly, tagged as subagents, kept separate from main sessions
- Opening one shows the full timeline: reasoning, every tool call (Bash / Read / Edit), arguments and result summaries
- Subagent sessions are read-only: you can't accidentally continue writing inside them; go back to the main session for that
- Costs one message and one tab — no changes to the agent itself required

## Features

| | |
|---|---|
| **Multiple agents, one screen** | DevEco Code, Hermes and Claude Code in tabs, with independent sessions and histories |
| **Visible subagents** | Claude Code subagent sessions listed separately, reasoning and tool calls inspectable one by one |
| **Multiple devices** | Local machine read directly; remote machines over key-based SSH, read-only or writable |
| **Approve on the phone** | Permission prompts appear inline in the chat: reject / always allow / allow |
| **Live progress** | SSE pushes reasoning and tool calls; progress bar under the latest message; state backfilled after reconnect |
| **Quota visible** | Remaining daily quota pinned at the top, turns red below 10% |
| **Local-first** | No model API keys stored, no agent data written; the phone only holds a revocable pairing token |
| **Two install options** | A PWA that works from the browser, or an APK built as a WebView shell |

## Architecture

```mermaid
flowchart LR
  Phone["Phone PWA / APK"] -->|"HTTPS + SSE"| GW["AgentRemote gateway"]
  GW -->|"local proxy"| DevEco["DevEco Code<br/>deveco serve"]
  GW -->|"WebSocket"| Hermes["Hermes<br/>hermes serve"]
  GW -->|"CLI"| Claude["Claude Code<br/>local"]
  GW -->|"SSH"| Remote["Claude Code<br/>remote device"]
```

- Gateway: Node 22+, zero dependencies, serves the PWA and proxies requests to each agent
- Events: the gateway subscribes upstream once and broadcasts, so multiple phones receive updates together
- Tokens: the phone only holds a pairing token; upstream passwords and model credentials never leave the computer

### Unified message shape

Each platform has its own converter, but all output the same message structure; `server/message-shape.mjs` is the single source of truth.

| Platform | Converter |
|---|---|
| DevEco (OpenCode) | `normalizeSessionList` / `normalizeMessageList` in `server/routes.mjs` |
| Hermes | `toSession` / `toMessage` in `server/hermes.mjs` |
| Claude Code | `toSession` / `parse` in `server/claude.mjs` |

Messages are normalized to `{ id, role, type, created, completed, parts[], text }`, where canonical part types are `text / reasoning / tool`; the frontend folds them into renderable segments via `segmentsFromParts`. `test/shape.test.mjs` runs contract tests against fixtures from all three platforms — rename a field in one place and the test fails.

## Installation

### Prerequisites

- Node.js ≥ 22
- DevEco Code installed on the computer, with `deveco serve` running (default `127.0.0.1:4096`)
- **Set the upstream password** (without it the gateway exits with `UPSTREAM_PASSWORD_MISSING`):

```bash
export DEVECO_SERVER_PASSWORD="<password of deveco serve>"   # Windows PowerShell: $env:DEVECO_SERVER_PASSWORD="..."
```

- Phone and computer on the same LAN
- Optional: Hermes / Claude Code may be missing — the gateway still starts, only their tabs are unavailable

### Run from source

```bash
git clone https://github.com/lven010/agent-remote.git
cd agent-remote
cp config/agents.example.json config/agents.json   # edit as needed
npm start
```

The terminal prints the address for your phone. When both devices share a LAN, just open it in a browser, or "Add to Home Screen".

> `npm start` includes `--no-pairing` (phone connects immediately; fine for home/office LANs). Use `npm run start:plain` if you want a pairing code every time.

### Build the APK (optional)

```bash
ANDROID_SDK=/path/to/android-sdk ./scripts/build-apk.sh
# output: android-app/dist/agent-remote.apk
```

The APK is a WebView shell: pages load remotely from the gateway, so web changes do not require reinstalling the app.

The signing password is read from `AGENT_REMOTE_KS_PASS`; if unset and the keystore does not exist, the script generates a random one and writes it to `android-app/keystore/agent-remote.pass` (that directory is not committed — back it up yourself; losing it means re-signing).

## Configuration

`config/agents.json` (not committed; the repository only ships `agents.example.json`):

```json
{
  "agents": [
    { "id": "deveco", "name": "DevEco Code", "type": "deveco", "enabled": true },
    { "id": "hermes", "name": "Hermes", "type": "hermes", "enabled": true },
    { "id": "claude", "name": "Claude Code", "type": "claude", "enabled": true }
  ],
  "devices": [
    { "id": "local", "name": "本机", "type": "local" },
    {
      "id": "remote-1",
      "name": "工作室台式机",
      "type": "ssh",
      "host": "192.0.2.10",
      "user": "you",
      "port": 22,
      "key": "~/.ssh/id_ed25519",
      "cli": "~/.local/bin/claude"
    }
  ],
  "claudeCli": ""
}
```

- `agents[].type`: `deveco` / `hermes` / `claude`
- `agents[].enabled: false`: hide that tab
- `devices[].type`: `local` or `ssh`; `ssh` devices provide remote Claude Code nodes
- `claudeCli`: path to the local Claude Code CLI (optional). Only fill it in on your own copy — the repository example stays empty; when empty, detection falls back to PATH and common install locations
- Override the path: `--config <file>` or the `AGENT_REMOTE_CONFIG` environment variable

Common startup flags:

| Flag | Description | Default |
|---|---|---|
| `--port` | Listen port | `8787` |
| `--host` | Listen address | `0.0.0.0` |
| `--upstream` | DevEco Code upstream URL | `http://127.0.0.1:4096` |
| `--config` | Agent/device config file | `config/agents.json` |
| `--no-pairing` | Disable pairing codes; the phone connects immediately | included in the `npm start` script; enabled when invoking `server/index.mjs` directly |
| `--announce` | LAN address advertised in the startup banner | none |

## Supported backends

<details>
<summary><b>DevEco Code</b></summary>

The gateway proxies requests to the local `deveco serve` (default `127.0.0.1:4096`); sessions and messages come from its SQLite database.

</details>

<details>
<summary><b>Hermes</b></summary>

Reads the local `~/.hermes/state.db` (read-only); point `--hermes-ws` at `hermes serve` to send instructions from the phone.

</details>

<details>
<summary><b>Claude Code</b></summary>

Reads `~/.claude/projects/<project>/<sessionId>.jsonl` on this machine.

- Displays text, reasoning and tool calls read-only
- Subagent sessions (`~/.claude/projects/<project>/<sessionId>/subagents/agent-*.jsonl`) are listed separately and tagged, never mixed into the main stream
- Sending requires the local `claude` CLI, resolved in order: `--claude-cli` > `claudeCli` in `config/agents.json` > auto-detection (PATH, `~/.claude/local`, npm global directory); you can also set `CLAUDE_CLI`
- Send mode: `claude -p "<text>" --resume <id> --output-format text`, synchronous, up to 180 seconds
- Remote devices: the same path is read over SSH; sending works there too when `~/.local/bin/claude` exists

</details>

## Security boundaries

- The phone only holds revocable, expiring pairing tokens (at most 8)
- Upstream passwords and model credentials exist only in the gateway process or on the computer — never sent to the phone, never logged
- Claude Code session files are scanned read-only; the CLI is invoked only when sending
- Remote devices rely on key-based SSH — manage your keys and access scope yourself
- Leaving pairing disabled is recommended only on trusted networks (LAN / ZeroTier / home WiFi); on public networks enable `--pairing`
- `/__gw/info` responds before authentication, so anyone on the same LAN can read the hostname, upstream URL and token count (it powers the phone's pre-pairing self-check); if that bothers you, bind the listener to an internal interface
- The repository ships a security gate: `npm run gate` rejects hardcoded addresses, secrets, absolute paths and credential directories, plus scanning/scraping/exfiltration code; CI enforces it — rules in [docs/gate.md](docs/gate.md)

## Troubleshooting

At startup the terminal prints three "environment check" lines — look there first:

| Symptom | Cause | Fix |
|---|---|---|
| `UPSTREAM_PASSWORD_MISSING` on startup | No upstream password set | `export DEVECO_SERVER_PASSWORD=...` (PowerShell: `$env:DEVECO_SERVER_PASSWORD="..."`) |
| `agent 配置 : ...（未找到，用内置默认）` | `config/agents.json` missing | `cp config/agents.example.json config/agents.json`; remote devices are only added in that file |
| `Claude CLI : 未找到` | `claude` not found on PATH or in common locations | Start with `--claude-cli <path>`, or fill `claudeCli` in your local config |
| A node shows "只读" (read-only) on the phone | Remote node unreachable, or no claude CLI on it | Check key-based SSH and `~/.local/bin/claude` on the remote side |
| Hermes tab says the session database is missing | hermes has never run on this machine | Run hermes once to create `~/.hermes/state.db` |
| The phone cannot open the page | Different LAN / port in use | Use the address printed in the banner; change `--port` if needed |
| Pairing code expired | 10-minute validity | Generate a new code from the phone's settings page, or restart the gateway |

## Development

```bash
npm test          # security gate + pairing/token, proxy/SSE and end-to-end smoke tests
npm run gate      # security gate only
npm run stamp     # bump module import version stamps after editing web/
npm run icons     # regenerate all icon PNGs (web 2 sizes + Android 5 densities)
```

> `scripts/make-icons.py` is only a thin shim that shells out to `scripts/make-icons.mjs`; it needs both python and node locally. Usually just use `npm run icons`.

Release conventions: keep `version` in `package.json` aligned with Android `versionName`, bump `versionCode` on every release, and record changes in [CHANGELOG.md](CHANGELOG.md). See [CONTRIBUTING.md](CONTRIBUTING.md) for collaboration details.

Layout:

```
agent-remote/
├── server/        gateway: config / app-config / auth / proxy / routes / static / hub / claude / claude-remote
├── web/           PWA: index.html / app.css / sw.js / src/{state,api,segments,views,ui}
├── android-app/   WebView shell
├── config/        agents.example.json (repo) / agents.json (local, ignored)
├── scripts/       stamp.mjs / build-apk.sh / make-icons.py / gate.mjs
├── docs/          landing page, screenshots and logo sources (docs/logo/*.svg)
├── test/          auth / proxy / hermes / smoke
├── .github/       CI workflow and Issue/PR templates
├── CONTRIBUTING.md  contribution and commit conventions
└── CHANGELOG.md     changelog
```

## License

[MIT](LICENSE)
