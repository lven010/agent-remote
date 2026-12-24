# 安全门禁

仓库自带一个静态门禁，保证代码里不会出现收集本机信息、扫描网络或爬取内容的逻辑。`npm test` 会先跑门禁，CI 也会单独跑一次。

```bash
npm run gate          # 人类可读输出
node scripts/gate.mjs --json   # CI 用
```

## 拦什么

| 规则 | 说明 |
|---|---|
| `no-private-ip` | 硬编码内网地址 |
| `no-public-ip` | 硬编码公网地址 |
| `no-abs-path` | 本机绝对路径（盘符、`/Users`、`/home`，含用 path.join 拼盘符的写法） |
| `no-credential-path` | 凭据或隐私目录（密钥目录、浏览器数据、`.env`） |
| `no-secret` | 疑似密钥、口令、长令牌 |
| `no-hardcoded-account` | 写死的默认用户名（应来自配置或环境变量） |
| `no-scan` | 主机探测、端口探测 |
| `no-scrape` | 网页爬取、批量抓取 |
| `no-eval` | `eval` / `new Function` 执行外部内容 |
| `no-external-host` | 代码里硬编码的外部主机 |
| `no-home-scan` | 遍历用户主目录（只允许 agent 自身数据目录） |
| `no-exfil` | 同一文件里既读凭据又向外发请求 |

允许的范围是明确的：回环地址、RFC 5737 文档示例段（`192.0.2.0/24`、`198.51.100.0/24`、`203.0.113.0/24`），以及 `.claude`、`.hermes`、`.ssh`、`.local` 这几个 agent 自身目录。

## 豁免

行内注释最精确：

```js
const host = '192.0.2.10'; // gate-allow: no-private-ip
```

整文件豁免写在 `scripts/gate.allow.json`，每条都要写原因：

```json
{
  "files": { "test/proxy.test.mjs": ["no-external-host"] },
  "reasons": { "test/proxy.test.mjs": "断言里需要一个非法域名作反例" }
}
```

## 在 CI 里

`.github/workflows/ci.yml` 在 push 与 PR 时先跑 `npm run gate`，再跑测试；门禁不过就不会合并。
