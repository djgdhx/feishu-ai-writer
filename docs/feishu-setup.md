# 飞书侧配置（一次性，约 10 分钟）

## 1. 创建自建应用

1. 打开 [飞书开放平台](https://open.feishu.cn/app) → **创建企业自建应用**
2. 填名称、图标 → 创建
3. 进入应用 → **凭证与基础信息** → 记下 **App ID** 和 **App Secret**（部署 Worker 时要用）

> Lark 国际版在 https://open.larksuite.com ，同时要给 Worker 设 `FEISHU_BASE_URL=https://open.larksuite.com`。

## 2. 批量导入权限

这一步是**关键**，漏权限会直接报错。导入清单同时包含两类权限：**用户身份权限**用于正常写入；**应用身份（tenant）权限**只在「用户授权失效、走应用身份兜底」时使用，其中 `docs:permission.member:create` 是兜底后把你加成可管理所必需的。若现有飞书应用还服务于其他工具，请先核对它们所需权限，不要据此清单撤销已有权限。

打开应用 → **开发配置 → 权限管理 → 批量导入/导出权限 → 导入**，把 [`permissions.json`](./permissions.json) 的全部内容粘进去 → **申请开通**（已有的会自动跳过）。

权限清单及用途：

| 权限 | 用途 |
|---|---|
| `docx:document` / `:create` / `:write_only` | 创建及编辑新版文档 |
| `docx:document.block:convert` | Markdown 转文档块 — **缺它必报 99991679** |
| `drive:drive` | 云空间管理：删除文档、列出文件 |
| `drive:file:upload` | 上传图片等素材（`format=html` 插图用） |
| `search:docs:read` | 按名字搜索文档 |
| `board:whiteboard:node:read` / `create` / `update` / `delete` | 画板读写与覆盖 |
| `base:app:create` / `read` | 创建和查找多维表格 |
| `base:table:create` / `read`、`base:field:create` / `read` | 创建与查看数据表和字段 |
| `base:view:write_only` / `read`、`base:record:create` / `read` / `retrieve` / `update` | 创建和查看视图，筛选查询和写入记录；筛选查询需要 `retrieve` |
| `base:record:delete`、`base:table:delete` | 分别用于删除一行记录和删除内部数据表 |
| `docs:document.media:upload`、`docs:document:import` | 上传 CSV、XLSX、`.base` 并导入多维表格 |
| `docs:document:export`、`docs:document.content:read`、`drive:drive.metadata:readonly` | 导出并下载多维表格文件 |
| `offline_access`（user） | 拿 refresh_token，免得天天重新授权 |

## 3. 配置重定向 URL

左侧 **开发配置 → 安全设置 → 重定向 URL** → 添加（**末尾不要斜杠**）：

```
https://你的Worker域名/auth/callback
```

Worker 域名在 `npx wrangler deploy` 成功后终端会输出，形如 `https://ai-feishu-writer.你的子域.workers.dev`。

> 顺序上可以先部署 Worker 拿到域名，再回来填这一项。

## 4. 发布版本（权限生效的前提）

1. 左侧 **应用发布 → 版本管理与发布** → **创建版本**
2. 填版本号（如 1.0.0）→ **申请发布** → 在审批里同意

**每次改权限或配置后都必须重新发布版本**，否则不生效。

## 5. 用户授权（让文档落进你自己的云盘）

部署完 Worker 后，浏览器打开：

```
https://你的Worker域名/auth/start
```

跳转飞书授权页 → 同意 → 回调自动存 token 到 KV。

验证：打开 `https://你的Worker域名/auth/status`，期望看到

```json
{
  "authorized": true,
  "has_convert_scope": true,
  "has_search_scope": true,
  "has_board_scope": true
}
```

> `scope_preview` 只显示前 30 个权限名，里面看不到 search/board **不代表**没开，以 `has_*_scope` 为准。

用户授权失效时，代码默认允许应用代写。按照公开版 README 首次部署并设置 `ALLOW_APP_FALLBACK=false` 后，未授权操作会被拒绝。启用代写前请显式设置自己在该应用下的 `OWNER_OPEN_ID`。应用新建的文档归应用，只有 `permission_granted=true` 才表示授予管理权限成功。

> 以授权状态、令牌有效期和刷新结果为准。权限变化后需重新发布并授权。

## 6. 授权相关接口

| 路径 | 作用 |
|---|---|
| `/auth/start` | 跳转飞书授权页 |
| `/auth/callback` | 授权回调（自动，无需手动访问） |
| `/auth/status` | 查看授权状态 + scope 检查 |
| `POST /auth/reset` | 清除授权，必须带有效 `x-api-key`；GET 不会清除 |

**改过权限后发布应用版本，再访问 `/auth/start` 重新授权**。正常重新授权无需先清除旧令牌。

## 常见错误码

| 错误码 | 原因 | 处理 |
|---|---|---|
| `99991672` | 本次调用权限不足 | 核对实际身份、错误所列权限及目标文档访问权。新增权限后发布应用版本，涉及用户权限时重新授权 |
| `99991679` | 用户授权缺权限（最常见是少了 `docx:document.block:convert`） | 补权限 → 发布版本 → `/auth/start` |
| HTTP 401 + `USER_AUTH_REQUIRED` | 飞书用户授权缺失/过期，且兜底已关闭（`ALLOW_APP_FALLBACK=false`） | 打开响应中的 `auth_url`，完成授权后再操作；本次没有写入 |
| 响应 `identity: "app"` | 本次操作使用应用身份 | 核对 `permission_granted` 和 `auth_url`，不要重复提交已经成功的写入 |
| HTTP 401 | `x-api-key` 缺失或错误 | 检查技能里的 key 和 `wrangler secret put API_KEY` 设的是否一致 |
