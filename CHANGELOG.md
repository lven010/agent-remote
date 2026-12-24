# Changelog

本项目所有重要变更都记录在此。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.1.0] - 2026-12-24

首个可用版本（初始导入）。

### 新增

- 网关：统一 DevEco Code / Hermes / Claude Code 三后端的消息结构，配对令牌（最多 8 个、可过期可撤销）、SSE 实时推送与断线重连
- PWA：会话列表、聊天、思考过程与工具调用展示、手机批权限、额度显示、设置与诊断、首次使用引导
- 子代理可见：Claude Code 的子代理会话单独列出（只读）
- Android：WebView 壳工程，含自适应图标（Android 8+）与主题单色图标（Android 13+）
- 品牌：`>_A` 标志（深色渐变底 / 透明品牌绿 / 透明单色三个变体，五档安卓密度 + PWA 两档）
- 工程治理：安全门禁 12 条规则（硬编码地址、密钥、绝对路径、凭据目录、扫描爬取、动态执行等）+ CI

[Unreleased]: https://github.com/<your-name>/agent-remote/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/<your-name>/agent-remote/releases/tag/v0.1.0
