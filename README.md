<div align="center">

# feishu-ai-writer

**在 AI 对话里写飞书文档、给指定段落配图，也能更新多维表格**

把会议讨论整理成飞书周报，下次只改「项目进展」一节。<br>
你还可以在文档里画流程图，把行动项写进多维表格，再把定稿导出为 PDF 或 Word。

<br>

[![License](https://img.shields.io/badge/License-MIT-3b82f6?style=flat-square)](LICENSE)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Node.js](https://img.shields.io/badge/Node.js-22+-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Feishu](https://img.shields.io/badge/Feishu%2FLark-Open%20Platform-00D6B9?style=flat-square)](https://open.feishu.cn/)
[![Stars](https://img.shields.io/github/stars/djgdhx/feishu-ai-writer?style=flat-square&color=eab308)](https://github.com/djgdhx/feishu-ai-writer/stargazers)
[![Last commit](https://img.shields.io/github/last-commit/djgdhx/feishu-ai-writer?style=flat-square&color=8b5cf6)](https://github.com/djgdhx/feishu-ai-writer/commits/main)

<br>

[快速开始](#-快速开始) · [能做什么](#-能做什么) · [安全说明](#-安全说明) · [接口](#-接口) · [常见问题](#-常见问题)

</div>

---

```
┌──────────────────┐    ┌─────────────────────┐    ┌───────────────────────┐
│ 你的 AI 助手     │    │ Cloudflare Worker   │    │ 飞书                  │
│ 接入项目技能     │───▶│ 按标题编辑文档      │───▶│ 周报、评论与画板      │
│ 输入操作要求     │    │ 读写表格记录        │    │ 多维表格              │
└──────────────────┘    └─────────────────────┘    └───────────────────────┘

Gemini 网页显示图片  ──▶  浏览器脚本匹配编号  ──▶  插入飞书对应配图位
```

例如，周报里有一行「配图位 2」。在 Gemini 网页中给生成图或搜到的截图标上同一编号，另行安装的浏览器脚本就能根据回复中的飞书文档链接，把图片插到那一行下方。

## ✨ 能做什么

| 分类 | action | 说明 |
|:---|:---|:---|
| 📝 **文档** | `create` `append` `replace` `delete` `read` | 新建、追加、覆盖、删除、读回 Markdown。覆盖（`replace`）先写新内容、再从后往前删旧内容，写入失败时原文不动 |
| 🎯 **定点编辑** | `insert_after` `delete_range` `replace_range` | 插到指定标题下方、删某段或某节、把某段（或整节）换成新内容。**找不到锚点会拒绝**，不会悄悄改成文末追加或整篇覆盖；替换时先插新内容再删旧内容，图片和画板不受影响 |
| 🕘 **历史版本** | `history_list` `history_revert` `history_revert_status` | 查看历史版本，恢复到某个版本；恢复本身会生成新版本，可以再恢复回去 |
| 💬 **评论** | `comment_list` `comment_add` `comment_reply` | 读取评论、添加全文评论或挂在某一段上的评论、回复评论 |
| 📁 **文件夹与移动** | `folder_create` `move` `move_status` | 新建文件夹，把文档或文件夹移到另一个文件夹 |
| 📤 **导出** | `doc_export` `doc_export_status` `doc_export_download` | 把文档导出为 PDF 或 Word 并下载（单个文件最大 8 MB） |
| 🔍 **查找** | `search` `list` | 按文档名搜索、列出云盘文件 |
| 🖼️ **画板** | `board_create` `board_update` `board_read` | 用 Mermaid / PlantUML / SVG 画流程图、架构图、时序图 |
| 🏞️ **文档配图** | 专用接口 `POST /image-insert` | 按「配图位 1」等编号定位，插入图片或替换该编号下的旧图。Gemini 网页自动配图需另装浏览器脚本，并为接口配置 `IMAGE_KEY` |
| 📊 **多维表格** | `base_create` `base_list` `base_*` | 创建、查找和定位多维表格，管理数据表、字段、视图与记录，导入和导出文件。详见[功能说明与验收标准](docs/base-feature.md) |

**排版能力**

- **Markdown**：标题 1–9 级、有序/无序列表、代码块、引用、待办、表格
- **HTML**（`format=html`）：图片（base64 截图或网络图自动上传）、可拖列宽的表格、文字颜色/背景色、高亮框 callout、分割线、待办框

用你的飞书账号授权后，新建文档归你本人。若启用应用代写，个人授权失效时由应用创建文档。管理权限的配置见下方「部署 Worker」。

---

## 🚀 快速开始

> 整套下来约 20 分钟，只需配置一次。

**前置条件**

| | |
|:---|:---|
| Node.js | 22 或更高，先执行 `node --version` 核对 |
| Cloudflare | 账号一个，免费版够用 |
| 飞书 | 账号一个，能创建企业自建应用 |

### 1️⃣ 配置飞书应用

首次部署先完成[飞书配置第 1 至 2 步](docs/feishu-setup.md)，创建应用，保存应用凭据并按[权限清单](docs/permissions.json)申请权限。拿到服务域名后再做第 3 至 5 步。

> ⚠️ 权限那步别省。漏了 `docx:document.block:convert` 一定报 `99991679`。

### 2️⃣ 部署 Worker

首次部署示例使用 PowerShell。已有仓库直接进入其 `worker` 目录。已有线上服务保留原来的存储编号和密钥，跳过新建配置。部署前核对当前账号和 `wrangler.toml` 中的服务名。

```powershell
git clone https://github.com/djgdhx/feishu-ai-writer.git
Set-Location -LiteralPath .\feishu-ai-writer\worker
npm.cmd install
npx.cmd wrangler whoami
```

尚未登录时运行 `npx.cmd wrangler login`，再核对账号。首次部署运行 `npx.cmd wrangler kv namespace create FEISHU_USER_TOKEN`，将返回的编号填入 `wrangler.toml` 对应的 `id`，再检查打包结果。

```powershell
npx.cmd wrangler deploy --dry-run
```

确认发布后，在同一目录单独运行 `npx.cmd wrangler deploy`。

部署成功会输出你的 Worker 地址，形如 `https://ai-feishu-writer.你的子域.workers.dev`。**记下它，后面好几步都要用。**

首次配置先设置调用密钥，再录入飞书凭据。以下流程先关闭应用代写，`ALLOW_APP_FALLBACK` 按提示输入 `false`。逐条执行，已有服务无需重置密钥。

```powershell
npx.cmd wrangler secret put API_KEY
npx.cmd wrangler secret put ALLOW_APP_FALLBACK
npx.cmd wrangler secret put FEISHU_APP_ID
npx.cmd wrangler secret put FEISHU_APP_SECRET
npx.cmd wrangler secret put DOC_URL_PREFIX
```

如需应用代写，先用 `npx.cmd wrangler secret put OWNER_OPEN_ID` 设置自己在当前飞书应用中的用户编号，再把 `ALLOW_APP_FALLBACK` 设为 `true`。公开版不内置个人编号。未设置此项时，应用创建的文档不会自动为你授予管理权限。浏览器插图另需 `IMAGE_KEY`，未配置时专用入口关闭。

<details>
<summary><b>让返回的链接能点开（最容易踩的坑）</b></summary>

<br>

接口返回的文档链接默认拼成 `https://feishu.cn/docx/<id>`，这个地址**打不开**。要换成你自己租户的域名。

随便打开一篇你的飞书文档，看浏览器地址栏，形如：

```
https://abc123xyz.feishu.cn/docx/XXXXXXXXXX
└────────── 取这前半截 ──────────┘
```

设进去：

```bash
npx wrangler secret put DOC_URL_PREFIX
# 输入：https://abc123xyz.feishu.cn/docx/
```

不设也能用，只是每次返回的链接要自己手动改域名才能打开。

</details>

**完成授权**

回到[飞书配置第 3 至 5 步](docs/feishu-setup.md)，添加 `https://你的Worker域名/auth/callback` 作为重定向地址，发布应用版本，等待审批通过后用浏览器打开以下地址。

```
https://你的Worker域名/auth/start
```

同意授权后访问 `/auth/status`，核对 `authorized` 和实际所需权限。授权失效时访问 `/auth/start`。代码默认允许应用代写，按上面的首次配置显式关闭后，未授权请求会返回 `USER_AUTH_REQUIRED`。

### 3️⃣ 生成你的技能文件

仓库里的 `skills/` 是模板，地址和密钥写的是 `{{WORKER_URL}}` / `{{API_KEY}}` 占位符。填好 `.env` 后一条命令生成可直接用的版本：

从 `worker` 目录返回仓库根目录。仅在没有 `.env` 时复制模板。

```powershell
Set-Location -LiteralPath ..
if (-not (Test-Path -LiteralPath '.env')) {
    Copy-Item -LiteralPath '.env.example' -Destination '.env'
}
```

用编辑器填写 `WORKER_URL` 和 `API_KEY`，保存后执行 `npm.cmd run gen`。生成结果位于 `dist/skills/`，包含私密配置。再次生成会覆盖同名成品，请在 `skills/` 中维护模板。

### 4️⃣ 安装技能

| 平台 | 安装方式 |
|:---|:---|
| **Claude Code** | 复制 `dist/skills/claude/SKILL.md` → `~/.claude/skills/feishu-doc-writer/SKILL.md` |
| **Codex** | 复制 `dist/skills/codex/SKILL.md` 到 `~/.codex/skills/feishu-doc-writer/SKILL.md` |
| **Grok** | Grok App →「创建技能」→ 上传 `dist/skills/grok/SKILL.md` |
| **ChatGPT** | GPTs → Create a GPT → Actions → 粘贴 `dist/skills/chatgpt/openapi.yaml`，鉴权选 API Key / Custom / Header `x-api-key`。详见 [`skills/chatgpt/instructions.md`](skills/chatgpt/instructions.md) |

### 5️⃣ 试一下

对你的 AI 说：

```
把这次讨论整理成飞书周报，在「发布流程」一节画一张流程图。
找到《项目周报》，把「本周进展」这一节换成下面的内容，保留其他章节。
在《发布跟踪》多维表格里，列出状态为「待验收」的记录。
把《项目周报》导出为 PDF，给我下载链接。
```

---

## 🔒 安全说明

> **这个 Worker 是你私人的。任何拿到你 Worker 地址 + API_KEY 的人，都能对你的飞书云盘增删改查。**

| | |
|:---|:---|
| ✅ **一定要设 `API_KEY`** | 不设的话接口裸奔。生成一串随机值：<br>`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| ✅ **别提交 `dist/` 和 `.env`** | 里面是填好真实密钥的技能文件。`.gitignore` 已经排除，别手动加回来 |
| ✅ **ChatGPT 的 GPT 设 Only me** | 设成 Public 等于把你的云盘写权限公开给所有人 |
| 换密钥 | 在 `worker` 目录更新 `API_KEY`，再回仓库根目录更新 `.env` 并重新生成技能。同步更新实际客户端的鉴权设置和已连接服务的后端密钥 |

---

## 📁 仓库结构

```
feishu-ai-writer/
├── worker/
│   ├── worker.js            Worker 主入口
│   ├── base.js              多维表格功能
│   ├── docs-extra.js        历史版本、评论、文件夹与移动、导出 PDF/Word
│   ├── image-insert.js      浏览器插图和换图接口，浏览器脚本需另外安装
│   ├── wrangler.toml        部署配置，KV id 需自己填
│   └── package.json
├── skills/                  技能模板（含 {{占位符}}）
│   ├── claude/SKILL.md
│   ├── codex/SKILL.md
│   ├── grok/SKILL.md
│   └── chatgpt/             SKILL.md + openapi.yaml + instructions.md
├── scripts/
│   └── gen-skills.mjs       读 .env 生成 dist/skills/
├── docs/
│   ├── feishu-setup.md      飞书应用配置全流程 + 错误码表
│   ├── permissions.json     权限批量导入 JSON
│   └── base-feature.md      多维表格使用说明与验收标准
├── test/
│   ├── test-smoke.mjs       文档、画板、定点编辑测试（模拟飞书接口）140 个断言
│   ├── test-base.mjs        多维表格测试（模拟飞书接口）35 个断言
│   ├── test-extra.mjs       历史版本、评论、文件夹与移动、导出测试（模拟飞书接口）33 个断言
│   └── test-replace.mjs     替换全文的长文档测试（模拟飞书真实删除效果）22 个断言
└── .env.example
```

---

## 🔌 接口

`POST /`，请求头 `Content-Type: application/json` + `x-api-key: 你的密钥`。

```bash
curl -X POST "https://你的Worker域名/" \
  -H "Content-Type: application/json" \
  -H "x-api-key: 你的密钥" \
  -d '{"action":"create","title":"会议总结","content":"# 会议总结\n\n- 讨论了方案A"}'
```

<details>
<summary><b>返回示例</b></summary>

<br>

```json
{
  "success": true,
  "action": "create",
  "document_id": "Vbxxxxxxxxxxxxxxxxxxxx",
  "url": "https://xxx.feishu.cn/docx/Vbxxxxxxxxxxxxxxxxxxxx",
  "block_count": 12,
  "identity": "user",
  "message": "已创建并写入文档「会议总结」"
}
```

`identity` 表示本次操作使用的身份。`user` 为用户，`app` 为应用。应用代写时新建的文档归应用，只有 `permission_granted=true` 才能确认管理权限已授予指定用户。若 `image_failed` 大于 0，按 `image_errors` 核对缺图，避免重复写入已成功的正文。

</details>

**原有文档操作的字段说明**见任一 [`SKILL.md`](skills/claude/SKILL.md)。定点替换、历史版本、评论、文件夹与移动、导出的参数见 `SKILL.md` 里的「扩展功能」一节。

**多维表格的 action、参数、导入导出流程和验收标准**见 [`docs/base-feature.md`](docs/base-feature.md)。

知识库插图使用与普通文档相同的插图密钥。若需要支持 `/wiki/` 链接，在飞书应用开通并发布用户权限 `wiki:wiki:readonly`，再访问本服务的 `/auth/start?wiki=1` 授权。插图服务只接受指向新版文档的节点。普通 `/docx/` 链接可继续使用原授权。

**授权相关接口**

| 路径 | 作用 |
|:---|:---|
| `/auth/start` | 跳转飞书授权页 |
| `/auth/status` | 查看授权状态 + 权限检查 |
| `POST /auth/reset` | 带 `x-api-key` 才能清除授权；GET 不能清除，正常重新授权无需调用 |

---

## ❓ 常见问题

<details>
<summary><b><code>99991679</code> — 用户授权缺权限</b></summary>

<br>

最常见是少了 `docx:document.block:convert`。飞书后台补权限 → **发布版本** → 访问 `/auth/start` 重新授权。

改过权限一定要重新发布版本 + 重新授权，否则拿到的还是旧权限的 token。

</details>

<details>
<summary><b><code>99991672</code> 权限不足</b></summary>

<br>

先核对实际调用身份、错误中列出的权限和目标文档访问权。新增权限后发布应用版本，涉及用户权限时重新授权。

</details>

<details>
<summary><b>HTTP 401</b></summary>

<br>

先检查返回内容。`USER_AUTH_REQUIRED` 表示需要重新授权。若提示调用密钥不匹配，核对客户端的 `x-api-key` 和主服务的 `API_KEY`。

</details>

<details>
<summary><b>返回的文档链接点不开</b></summary>

<br>

没设 `DOC_URL_PREFIX`，默认的 `https://feishu.cn/docx/` 打不开。设成你自己租户的域名，见快速开始里的「让返回的链接能点开」。

</details>

<details>
<summary><b><code>wrangler secret put</code> 报找不到 Worker</b></summary>

<br>

先 `npx wrangler deploy` 把 Worker 创建出来，再写密钥。

</details>

<details>
<summary><b><code>npm install</code> 报 <code>ECONNREFUSED 127.0.0.1:10808</code></b></summary>

<br>

npm 配了代理但代理软件没开。打开代理，或者绕过：

```bash
npm install --proxy= --https-proxy=
```

</details>

<details>
<summary><b>用的是 Lark 国际版</b></summary>

<br>

额外设一个环境变量：

```bash
npx wrangler secret put FEISHU_BASE_URL
# 输入：https://open.larksuite.com
```

开放平台后台也换成 https://open.larksuite.com。

</details>

---

## 📄 License

[MIT](LICENSE)

<div align="center">
<br>
<sub>觉得有用的话，点个 ⭐ 支持一下</sub>
</div>
