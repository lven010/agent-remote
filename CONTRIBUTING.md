# 参与贡献

感谢关注 AgentRemote。先跑通本地环境再动手：

```bash
cp config/agents.example.json config/agents.json   # 按需修改，此文件不入库
export DEVECO_SERVER_PASSWORD="<deveco serve 的口令>"
npm start
```

## 提交前必过

```bash
npm run gate      # 安全门禁：硬编码地址/密钥/绝对路径、扫描爬取、凭据外发等 12 条规则
npm test          # 门禁 + 单元测试 + 端到端冒烟
```

CI 会先跑门禁再跑测试，两者不过无法合并。豁免只允许写在 `scripts/gate.allow.json` 或行内 `gate-allow: <规则>`，且必须写原因。

## 代码约定

- 文本文件 CRLF、UTF-8 无 BOM（仓库已配 `.gitattributes`）
- commit message 用 Conventional Commits（`feat:` / `fix:` / `docs:` / `chore:` …），正文说清「为什么」
- 不提交 `config/agents.json`、keystore、APK、日志；本机信息只放被忽略的文件里
- 新增 `src/` 或 `web/src/` 文件后，改完执行 `npm run stamp` 更新模块版本戳

## 发版约定

- `package.json` 的 `version` 与安卓 `versionName` 保持一致；每次发版 `versionCode` +1
- 变更记录写入 [CHANGELOG.md](CHANGELOG.md)

## PR

1. 从最新 main 拉分支，一个 PR 只做一件事
2. 描述里写清动机、改动点、验证方式（贴门禁/测试结果）
3. 涉及面较大的改动（协议、消息结构、门禁规则）先在 Issue 里讨论
