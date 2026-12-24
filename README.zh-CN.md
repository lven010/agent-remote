<div align="center">

# AgentRemote

**把电脑上的 AI 编程 agent 装进口袋**

手机只做收发与控制，agent 仍在你的电脑上运行。

[![License: MIT](https://img.shields.io/badge/license-MIT-07c160.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-339933.svg)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/platform-Web%20%C2%B7%20Android-1f6feb.svg)](#安装)
[![PRs](https://img.shields.io/badge/PRs-welcome-07c160.svg)](https://github.com/lven010/agent-remote)
[![CI](https://github.com/lven010/agent-remote/actions/workflows/ci.yml/badge.svg)](https://github.com/lven010/agent-remote/actions/workflows/ci.yml)

</div>

<p align="center">
  <img src="docs/logo/agent-remote.svg" width="128" alt="AgentRemote logo" />
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <img src="docs/images/screenshot-list.png" width="300" alt="会话列表：多 agent 页签与多设备切换" />
  <img src="docs/images/screenshot-chat.png" width="300" alt="聊天页：流式回复、思考过程与审批" />
</p>

<p align="center"><sub>左：多 agent 页签与设备切换　右：聊天、思考过程与流式进度</sub></p>

---

## 为什么

长任务跑在电脑上，人却离开了键盘。AgentRemote 给你一个手机端控制台：

- 看会话列表、聊天记录、思考过程与工具调用
- 发指令、批权限、中断任务
- 顶部随时看到剩余额度

**它不是把 agent 搬到手机**：网关只负责代理与转发，模型调用和代码执行仍在你自己的电脑上。

## 子代理不再是黑盒

把 `claude` 当子代理调用时，任务跑在独立进程里，主会话只留下一句结论：它读了哪些文件、跑了哪些命令、在哪一步卡住，全看不到。

AgentRemote 把子代理会话当成一等会话列出来：

<p align="center">
  <img src="docs/images/screenshot-subagent.png" width="300" alt="子代理会话：思考过程、工具调用与「子代理」标记" />
</p>

- 会话列表直接列出 `subagents/agent-*.jsonl`，带「子代理」标签，和主会话分开
- 点进去是完整时间线：思考过程、每一次工具调用（Bash / Read / Edit）、参数与结果摘要
- 子代理会话只读：不会误在子会话里续写，要接着做就回主会话
- 一条消息、一个页签的代价，不需要改 agent 本身

## 特性

| | |
|---|---|
| **多 agent 一屏** | DevEco Code、Hermes、Claude Code 用页签切换，会话与历史各自独立 |
| **子代理可见** | Claude Code 的子代理会话单独列出，思考与工具调用逐条可查 |
| **多设备接入** | 本机直接读；远程机器走免密 SSH，只读或可发送 |
| **手机上批权限** | 访问项目外目录、执行命令时，卡片直接弹在聊天页：拒绝 / 始终允许 / 允许 |
| **实时进度** | SSE 推送思考与工具调用，最新消息底部有进度条，断线重连后自动补齐 |
| **额度可见** | 顶部常驻当日剩余额度，低于 10% 变红 |
| **本地优先** | 不保存模型 API Key，不写 agent 数据；手机只持可撤销的配对令牌 |
| **两种安装** | 浏览器打开即用的 PWA，或 WebView 壳打包的 APK |

## 架构

```mermaid
flowchart LR
  Phone["手机 PWA / APK"] -->|"HTTPS + SSE"| GW["AgentRemote 网关"]
  GW -->|"本地代理"| DevEco["DevEco Code<br/>deveco serve"]
  GW -->|"WebSocket"| Hermes["Hermes<br/>hermes serve"]
  GW -->|"CLI"| Claude["Claude Code<br/>本机"]
  GW -->|"SSH"| Remote["Claude Code<br/>远程设备"]
```

- 网关：Node 22+，零依赖，托管 PWA 并把请求代理给各 agent
- 事件：网关统一订阅上游再广播，多台手机同时在线都能收到
- 令牌：手机只持配对令牌；上游口令与模型凭据不出电脑

### 统一消息结构

三个平台各有自己的转换器，输出同一种消息结构；`server/message-shape.mjs` 是这套结构的唯一真源。

| 平台 | 转换器 |
|---|---|
| DevEco（OpenCode） | `server/routes.mjs` 的 `normalizeSessionList` / `normalizeMessageList` |
| Hermes | `server/hermes.mjs` 的 `toSession` / `toMessage` |
| Claude Code | `server/claude.mjs` 的 `toSession` / `parse` |

消息统一为 `{ id, role, type, created, completed, parts[], text }`，parts 的规范类型是 `text / reasoning / tool`；前端再用 `segmentsFromParts` 折成渲染片段。`test/shape.test.mjs` 用三端 fixture 做契约测试，字段改名漏改一处就会失败。

## 安装

### 前置条件

- Node.js ≥ 22
- 电脑上已装好 DevEco Code，且 `deveco serve` 在跑（默认 `127.0.0.1:4096`）
- **设置上游口令**（不设置网关会报 `UPSTREAM_PASSWORD_MISSING`）：

```bash
export DEVECO_SERVER_PASSWORD="<deveco serve 的口令>"   # Windows PowerShell: $env:DEVECO_SERVER_PASSWORD="..."
```

- 手机与电脑连同一个局域网
- 可选：Hermes / Claude Code 未安装不影响启动，只是对应页签不可用

### 从源码运行

```bash
git clone https://github.com/lven010/agent-remote.git
cd agent-remote
cp config/agents.example.json config/agents.json   # 按需修改
npm start
```

终端会打印手机访问地址。手机与电脑在同一局域网时，浏览器直接打开即可，也可以「添加到主屏幕」。

> `npm start` 带 `--no-pairing`（手机打开即连，适合家里/公司局域网）。想每次都要配对码，用 `npm run start:plain`。

### 打包 APK（可选）

```bash
ANDROID_SDK=/path/to/android-sdk ./scripts/build-apk.sh
# 产物：android-app/dist/agent-remote.apk
```

APK 是 WebView 壳：页面从网关远程加载，改网页不必重装 APK。

签名口令从环境变量 `AGENT_REMOTE_KS_PASS` 读取；未设置且密钥库不存在时脚本会随机生成，并写入 `android-app/keystore/agent-remote.pass`（该目录不入库，请自行备份——丢了就只能重新签名）。

## 配置

`config/agents.json`（不提交到仓库，仓库里只有 `agents.example.json`）：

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

- `agents[].type`：`deveco` / `hermes` / `claude`
- `agents[].enabled: false`：隐藏该页签
- `devices[].type`：`local` 或 `ssh`；`ssh` 设备用于 Claude Code 的远程节点
- `claudeCli`：本机 Claude Code CLI 路径（可选）。只写在本机这份配置里，仓库只有空值示例；不填则按 PATH / 常见安装位置自动探测
- 覆盖路径：`--config <file>` 或环境变量 `AGENT_REMOTE_CONFIG`

常用启动参数：

| 参数 | 说明 | 默认 |
|---|---|---|
| `--port` | 监听端口 | `8787` |
| `--host` | 监听地址 | `0.0.0.0` |
| `--upstream` | DevEco Code 上游地址 | `http://127.0.0.1:4096` |
| `--config` | agent/设备配置文件 | `config/agents.json` |
| `--no-pairing` | 关闭配对码，手机打开即连 | `npm start` 脚本已带；直连 `server/index.mjs` 时开启 |
| `--announce` | 启动横幅推荐的局域网地址 | 无 |

## 支持的后端

<details>
<summary><b>DevEco Code</b></summary>

网关把请求代理给本机 `deveco serve`（默认 `127.0.0.1:4096`），会话与消息来自它的 SQLite 库。

</details>

<details>
<summary><b>Hermes</b></summary>

读取本机 `~/.hermes/state.db`（只读）；`--hermes-ws` 指向 `hermes serve` 时可从手机发指令。

</details>

<details>
<summary><b>Claude Code</b></summary>

读取本机 `~/.claude/projects/<项目>/<sessionId>.jsonl`。

- 只读展示文本、思考与工具调用
- 子代理会话（`~/.claude/projects/<项目>/<sessionId>/subagents/agent-*.jsonl`）单独列出并标记「子代理」，不会和主会话混在一条流里
- 发送需要本机 `claude` CLI，按 `--claude-cli` > `config/agents.json` 的 `claudeCli` > 自动探测（PATH、`~/.claude/local`、npm 全局目录）的顺序解析；也可用环境变量 `CLAUDE_CLI` 指定
- 发送方式：`claude -p "<文本>" --resume <id> --output-format text`，同步等待，最长 180 秒
- 远程设备：通过 SSH 读取同一路径；远程有 `~/.local/bin/claude` 时同样支持发送

</details>

## 安全边界

- 手机只持有可撤销、可过期的配对令牌（最多 8 个）
- 上游口令与模型凭据只存在于网关进程或电脑本机，不下发手机、不写日志
- Claude Code 默认只读扫描会话文件，发送时才调用 CLI
- 远程设备依赖免密 SSH，请自行管理密钥与访问范围
- 默认关闭配对码仅建议在可信网络（局域网 / ZeroTier / 家庭 WiFi）使用；公共网络请开启 `--pairing`
- `/__gw/info` 在鉴权之前返回，同局域网可拿到主机名、上游地址与令牌数量（用于手机配对页自检）；不需要配对码的场景下它仍在，介意的话把监听地址限制到内网网卡
- 仓库自带安全门禁：`npm run gate` 检查硬编码地址、密钥、绝对路径与凭据目录，也拦截探测、抓取、外发类代码；CI 强制通过，规则见 [docs/gate.md](docs/gate.md)

## 故障排查

启动时终端会打印「环境检查」三行，大部分问题先看那里：

| 现象 | 原因 | 处理 |
|---|---|---|
| 启动即报 `UPSTREAM_PASSWORD_MISSING` | 没设上游口令 | `export DEVECO_SERVER_PASSWORD=...`（PowerShell：`$env:DEVECO_SERVER_PASSWORD="..."`） |
| `agent 配置 : ...（未找到，用内置默认）` | 缺 `config/agents.json` | `cp config/agents.example.json config/agents.json`；远程设备只在这份配置里加 |
| `Claude CLI : 未找到` | PATH 与常见安装位置里没有 claude | 启动加 `--claude-cli <路径>`，或在本机配置的 `claudeCli` 填路径 |
| 手机上节点显示「只读」 | 远程节点连不上，或远端没装 claude CLI | 检查 SSH 免密与远端 `~/.local/bin/claude` |
| Hermes 页签提示找不到会话库 | 本机没运行过 hermes | 先跑一次 hermes，生成 `~/.hermes/state.db` |
| 手机打不开页面 | 不在同一局域网 / 端口被占用 | 以横幅打印的地址为准；必要时 `--port` 换端口 |
| 配对码过期 | 有效期 10 分钟 | 手机设置页「生成新配对码」，或重启网关 |

## 开发

```bash
npm test          # 安全门禁 + 配对/令牌、代理与 SSE、端到端冒烟
npm run gate      # 只跑安全门禁
npm run stamp     # 改完 web/ 后给模块 import 打版本戳
npm run icons     # 按 docs/logo 几何重出全部图标 PNG（web 两档 + 安卓五档）
```

> `scripts/make-icons.py` 只是转调 `scripts/make-icons.mjs` 的兼容入口，需要本机同时有 python 和 node；一般直接用 `npm run icons` 即可。

发版约定：`package.json` 的 `version` 与安卓 `versionName` 保持一致，每次发版 `versionCode` +1，变更写入 [CHANGELOG.md](CHANGELOG.md)。协作细节见 [CONTRIBUTING.md](CONTRIBUTING.md)。

目录：

```
agent-remote/
├── server/        网关：config / app-config / auth / proxy / routes / static / hub / claude / claude-remote
├── web/           PWA：index.html / app.css / sw.js / src/{state,api,segments,views,ui}
├── android-app/   WebView 壳
├── config/        agents.example.json（仓库）/ agents.json（本地，忽略）
├── scripts/       stamp.mjs / build-apk.sh / make-icons.py / gate.mjs
├── docs/          介绍页、截图与 logo 源文件（docs/logo/*.svg）
├── test/          auth / proxy / hermes / smoke
├── .github/      CI 工作流与 Issue/PR 模板
├── CONTRIBUTING.md  协作与提交约定
└── CHANGELOG.md     变更记录
```

## License

[MIT](LICENSE)
