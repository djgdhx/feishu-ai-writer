---
name: feishu-doc-writer
description: 调用 HTTP API 操作飞书在线文档、画板与多维表格：新建/追加/替换/删除/读取文档，定点插入、删除、替换指定段落，按名字搜索或列出云盘文档，创建/更新/读取画板（Mermaid/PlantUML/SVG），读取和添加评论，新建文件夹与移动文档，导出 PDF/Word，查看与恢复历史版本，以及多维表格的创建、查找、记录筛选和文件导入导出。当用户要把内容写入飞书、按文档名查找、修改文档某一段、处理评论、整理文件夹、导出文件或恢复旧版本时使用。这是工具技能，必须实际发送 HTTP 请求。
---

## 删除记录与内部数据表

删除单行用 `base_record_delete`，传 `app_token`、`table_id`、`record_id` 和相同的 `confirm_record_id`。删除内部数据表及其记录用 `base_table_delete`，传 `app_token`、`table_id` 和相同的 `confirm_table_id`。`base_delete` 删除整个多维表格文件。先查询核对用户指定的目标，不得混淆三种删除。新增权限为 `base:record:delete`、`base:table:delete`。

# 飞书文档写入技能（HTTP 工具）

## 调用前提

执行本技能需要当前会话已提供可发送 HTTP 请求的工具，或已配置本项目的 GPT Actions。仅上传本文件作为项目资料，不会自动安装这些工具。若会话没有对应工具，应明确说明缺少调用入口，并指导用户按 instructions.md 配置；不得声称已执行，也不得把工具不可用误报成飞书权限不足。

本技能是一个 **HTTP 工具技能**：当用户要求操作飞书文档、画板或多维表格时，**必须实际调用下面的接口**，不要只输出说明文字。

## 触发场景

用户说「写入飞书」「保存到飞书」「查找飞书文档」「找叫某某的文档」「列出我的飞书文档」「读取这篇文档」「往这篇追加」「画流程图/架构图到飞书画板」「更新画板」「看看画板」等。

用户要求创建、查找、查询飞书多维表格，或导入、导出多维表格文件时，也使用本接口。

## 多维表格操作

同一 `POST /` 接口通过 `action` 调用。创建用 `base_create`（`name`，可选 `folder_token`；不填则在当前身份的云盘根目录），查找用 `base_list`（`query`、`with_location:true`、分页参数），查看用 `base_get`（`app_token`）。列表中的 `location_status=unresolved` 表示位置未确认，不表示文件不存在。

用 `base_table_list/create`、`base_field_list/create`、`base_view_list/create` 管理数据表、字段和视图；用 `base_record_list/search/create/update` 查询和修改记录。记录操作要传 `app_token`、`table_id`；筛选传 `filter` 对象；写入传按字段名组织的 `fields` 对象。写入前应先查字段类型。

导入用 `base_import`，传 `file_extension`（xlsx/csv/base）、`file_name`、`file_base64`，可选 `app_token` 或 `folder_token`；返回 `ticket` 后用 `base_import_status` 查询到 `ready=true`。导出用 `base_export`（`app_token`、`file_extension`；CSV 还需 `table_id`），再用 `base_export_status`（`ticket` 和原 `app_token`），最后用 `base_export_download`（`file_token`）获取 Base64 文件。单次导入与在线下载上限为 8 MB。删除用 `base_delete`，须传完全一致的 `app_token` 和 `confirm_app_token`。完整示例见项目 `docs/base-feature.md`。

## 通用接口（POST /）

- 地址：`{{WORKER_URL}}/`
- 方法：`POST`
- 请求头：
  - `Content-Type: application/json`
  - `User-Agent: Feishu-Doc-Writer/1.0`（调用工具支持自定义请求头时设置；避免 Python urllib 默认标识触发 Cloudflare 403 / 1010）
  - `x-api-key: {{API_KEY}}`（必填，缺少或错误返回 401）

`User-Agent` 是客户端标识，不是接口密钥；Worker 不要求必须使用上述特定值。如果调用入口不允许设置该请求头，应如实说明，不能声称已设置。工作区要求确认外部传输时，按界面完成确认；不得绕过审核。请求超时或没有响应时，先查找是否已创建，再决定是否重试，避免重复创建。

### 请求体字段

- `action`（必填）：
  - 文档：`create` / `append` / `replace` / `delete` / `read`
  - 定点：`insert_after`（插到指定位置下方）/ `delete_range`（删除指定段或节）
  - 查找：`search`（按名字/关键词找文档）/ `list`（列出云盘文件）
  - 画板：`board_create` / `board_update` / `board_read`
  - 扩展：`replace_range`（定点替换）/ `history_list` / `history_revert` / `history_revert_status` / `comment_list` / `comment_add` / `comment_reply` / `folder_create` / `move` / `move_status` / `doc_export` / `doc_export_status` / `doc_export_download`（参数见下方「扩展功能」）
- `after`：`insert_after` 的锚点原文（标题或段落全文）；也可用于 `delete_range`
- `target`：`delete_range` 要删的标题/段落原文
- `block_id` / `after_block_id`：已知块 ID 时直接定位
- `occurrence`：原文出现多次时取第几处（从 1 起）；不传则多处匹配会失败，不会猜
- `mode`：`delete_range` 用 `block`（只删这一块）/ `section`（从标题删到下一同级标题前）；默认标题按节、段落按块
- `format`（可选）：
  - 文档写入：`markdown`（默认）/ `html`
  - 画板写入：`mermaid`（默认）/ `plantuml` / `svg` / `raw`
- `content`：文档正文，或画板的 Mermaid/PlantUML/SVG 源码。`delete` / `read` / `search` / `list` / `board_read` 不需要；`board_create` 可省略（空白画板）
- `title`：新建文档标题（`create` / 无 `document_id` 的 `board_create`）
- `document_id`：文档 ID 或完整链接（`append` / `replace` / `delete` / `read` 必填；画板操作可用来定位文档内画板）
- `query`：`search` 的名字/关键词（可空=浏览；最长 30 字）
- `only_title`：`search` 是否只搜标题，默认 `true`（按文档名查找时保持 true）
- `doc_types`：可选，如 `docx,sheet,bitable,wiki`
- `folder_token`：`list` / `search` 限定文件夹；空=云盘根目录
- `page_size` / `page_token`：分页
- `recursive`：`list` 时是否有限递归子文件夹（默认 false）
- `whiteboard_id`：画板 token（`board_update` / `board_read`；也可只给 `document_id` 自动定位）
- `overwrite`：`board_update` 是否先清空再写，默认 true
- `width` / `height`：`board_create` 画板尺寸，默认 800×450

## 扩展功能（2026-11-28 新增）

同一个 `POST /` 接口，换 `action` 即可，请求头与上面相同。`document_id` 可传完整文档链接。

### 定点替换
- `replace_range`：把指定段落换成新内容，其余内容（包括图片、画板）不动。传 `document_id`、`content`，以及 `target`（要替换的标题或段落原文）或 `block_id`；可选 `occurrence`（原文出现多处时取第几处）、`format`（`markdown` 默认 / `html`）、`mode`（`block` 默认只换这一块 / `section` 换从标题到下一同级标题前的整节）。
- 先插入新内容、再删除旧内容；找不到目标直接拒绝，文档不改。
- 用户说「把某段改成……」「改掉这句话」时必须用它，**禁止**用 `replace` 整篇覆盖。

### 历史版本
- `history_list`：传 `document_id`，可选 `page_size`（最多 20）。返回 `entries`，最新的在前，每项带 `history_version_id`。
- `history_revert`：传 `document_id` 和 `history_version_id`。恢复本身会生成新版本，可以再恢复回去。**恢复前必须向用户确认要恢复到哪个版本。**
- `history_revert_status`：传 `document_id` 和 `task_id`；`history_revert` 返回 `finished=false` 时用它查进度。

### 评论
- `comment_list`：传 `document_id`，可选 `solved`（`false` 默认只看未解决 / `true` 已解决 / `all` 全部）、`whole`（`true` 只看全文评论 / `false` 只看划词评论）。
- `comment_add`：传 `document_id` 和 `content`（评论文字）。带 `target`（段落原文）或 `block_id` 时评论挂在那一段上，否则是全文评论。
- `comment_reply`：传 `document_id`、`comment_id`（先用 `comment_list` 查）和 `content`。

### 文件夹与移动
- `folder_create`：传 `name`，可选 `folder_token`（父文件夹 token 或链接；不填为云盘根目录）。
- `move`：传 `document_id`（或 `file_token`）和 `folder_token`（目标文件夹；填 `root` 表示云盘根目录），可选 `type`（默认 `docx`；移动文件夹填 `folder`）。移动文件夹会返回 `task_id`，用 `move_status` 查进度。
- 用户没有明确要求时，不要移动文档。

### 导出 PDF / Word
1. `doc_export`：传 `document_id` 和 `file_extension`（`pdf` 默认 / `docx` 即 Word），返回 `ticket`。
2. `doc_export_status`：传 `document_id` 和 `ticket`，直到 `ready=true`，拿到 `file_token`。
3. `doc_export_download`：传 `file_token`，返回 `file_base64`（Base64 编码的文件，最大 8 MB）。

### 请求体示例

```
{"action":"replace_range","document_id":"https://xxx.feishu.cn/docx/Abc123","target":"要改的这一段原文","content":"改好的新内容"}
{"action":"comment_add","document_id":"https://xxx.feishu.cn/docx/Abc123","target":"第一章","content":"这里需要补数据"}
{"action":"folder_create","name":"2026 归档"}
{"action":"move","document_id":"https://xxx.feishu.cn/docx/Abc123","folder_token":"文件夹token"}
{"action":"doc_export","document_id":"https://xxx.feishu.cn/docx/Abc123","file_extension":"pdf"}
{"action":"history_list","document_id":"https://xxx.feishu.cn/docx/Abc123"}
```

## 身份原则

默认使用飞书用户身份：成功响应里 `identity` 为 `user`，文档落在用户自己的云盘。

用户授权失效时，服务端可能改用应用身份兜底，响应会带 `identity=app` 和 `fallback=true`，`permission_granted` 表示是否已把用户加成「可管理」。遇到 `identity=app` 时：
- 新建文档归应用所有，只有 `permission_granted=true` 才表示指定用户已获得管理权限。更新已有文档不改变所有者。
- 必须把响应里的 `auth_url` 交给用户，请他重新授权，之后新建的文档才会归他本人；
- 不得擅自改用飞书 CLI 或其他写入工具重试。

若返回 `code=USER_AUTH_REQUIRED`（说明服务端关闭了兜底），把 `auth_url` 交给用户，等他授权后再重试。

## 使用规则

1. 用户**只给了文档名字、没给链接**（「追加到《周报》」「读一下方案文档」）→ 先 `action=search`，`query` 用文档名，`only_title=true`。
   - 命中 1 篇：用返回的 `token`/`url` 作为 `document_id` 继续 `read` / `append` / `replace` / `delete`
   - 命中多篇：把标题 + 链接列给用户选，不要猜
   - 0 篇：说明没找到，问要不要新建
2. 用户说「列出我的飞书文档 / 看看云盘里有什么」→ `action=list`（根目录）或 `action=search` 且不传 query
3. 用户没有提供文档链接、也不是在找已有文档 → 默认 `action=create`
4. 只有用户要求追加时才用 `append`。链接仅用于确定目标，先区分读取、追加、局部编辑与整篇操作。
5. 仅明确替换全文或删除整篇文档时使用 `replace` 或 `delete`。局部修改用 `replace_range`，删段落或章节用 `delete_range`。只读用 `read`。
6. 图片/表格列宽/高亮框/待办等富排版 → 文档 `format=html`
7. 用户要流程图、架构图、时序图、组织图、画板 → `board_create`（无文档则自动新建一篇），`format=mermaid`（思维导图/时序/流程图优先 Mermaid；复杂自定义图用 `svg`）
8. 更新已有画板 → `board_update`；只看画板 → `board_read`（可只传文档链接，接口会列出文档内画板）
9. 调用成功后展示 `url`；`search`/`list` 展示标题+链接；`read` 展示正文；`board_read` 说明节点数量
10. 失败时说明错误原因。用户授权失效且关闭代写时按 `auth_url` 重新授权。没有收到响应时先查找或读回，再决定是否重试。不要用旧的 GET `/auth/reset`。
11. 用户说「插到某某下面 / 写到那个位置 / 删这一段 / 删这一节」→ 必须用 `insert_after` 或 `delete_range`，带上 `after`/`target`（或 `block_id`）。**禁止**因为插不准就 `append` 到文末，**禁止**因为插不准就 `replace` 整篇覆盖。找不到锚点就把 `message` 原样告诉用户，停止写入。

## 调用示例（Bash）

正文写入后核对 `image_failed` 和 `image_errors`。有图片失败时，说明哪些图片未插入，读回后只补缺图，不要重复追加正文。

### 按名字查找文档

```bash
curl -X POST "{{WORKER_URL}}/" \
  -H "Content-Type: application/json" \
  -H "x-api-key: {{API_KEY}}" \
  -d '{"action":"search","query":"Q3 复盘","only_title":true}'
```

### 列出云盘根目录

```bash
curl -X POST "{{WORKER_URL}}/" \
  -H "Content-Type: application/json" \
  -H "x-api-key: {{API_KEY}}" \
  -d '{"action":"list","page_size":50}'
```

### 新建文档（markdown）

```bash
curl -X POST "{{WORKER_URL}}/" \
  -H "Content-Type: application/json" \
  -H "x-api-key: {{API_KEY}}" \
  -d '{"action":"create","title":"会议总结","content":"# 会议总结\n\n- 讨论了方案A\n- 决定下周上线"}'
```

### 读取

```bash
curl -X POST "{{WORKER_URL}}/" \
  -H "Content-Type: application/json" \
  -H "x-api-key: {{API_KEY}}" \
  -d '{"action":"read","document_id":"https://xxx.feishu.cn/docx/Abc123"}'
```

### 插到指定标题下方

```bash
curl -X POST "{{WORKER_URL}}/" \
  -H "Content-Type: application/json" \
  -H "x-api-key: {{API_KEY}}" \
  -d '{"action":"insert_after","document_id":"https://xxx.feishu.cn/docx/Abc123","after":"第一章","content":"插在第一章下面的内容"}'
```

### 删除指定段落

```bash
curl -X POST "{{WORKER_URL}}/" \
  -H "Content-Type: application/json" \
  -H "x-api-key: {{API_KEY}}" \
  -d '{"action":"delete_range","document_id":"https://xxx.feishu.cn/docx/Abc123","target":"要删的这一段"}'
```

### 在文档中创建流程图画板

```bash
curl -X POST "{{WORKER_URL}}/" \
  -H "Content-Type: application/json" \
  -H "x-api-key: {{API_KEY}}" \
  -d '{"action":"board_create","document_id":"https://xxx.feishu.cn/docx/Abc123","format":"mermaid","content":"graph TD; A[开始]-->B{判断}; B-->C[处理]"}'
```

### 读取画板

```bash
curl -X POST "{{WORKER_URL}}/" \
  -H "Content-Type: application/json" \
  -H "x-api-key: {{API_KEY}}" \
  -d '{"action":"board_read","document_id":"https://xxx.feishu.cn/docx/Abc123"}'
```

## 成功响应要点

- `search` / `list`：`items[]` 含 `title`、`type`、`token`、`url`；把这些展示给用户，后续读写用 `token` 或 `url` 当 `document_id`
- `board_create` / `board_update`：返回 `whiteboard_id` 和文档 `url`
- `board_read`：一张画板时返回 `nodes`；文档内多张时返回 `boards[]`，再按 `whiteboard_id` 读一次
- `read` 遇到文档内画板时，正文里会出现 `[画板 whiteboard_id=xxx]`，可接着 `board_read`

## HTML 富内容（文档 `format=html`）

- **图片**：`<img src="data:image/png;base64,xxx" width="300"/>` 或 `<img src="https://...png" width="300"/>`
- **表格（可拖列宽）**：`<table><colgroup><col width="120"/><col width="300"/></colgroup>...`
- **字饰**：`<b>` `<em>` `<u>` `<del>` `<span text-color="red">` `<span background-color="light-yellow">`
- **分割线**：`<hr/>`
- **高亮框**：`<callout background-color="light-yellow" border-color="yellow" emoji="💡"><p>内容</p></callout>`
- **待办**：`<checkbox done="false">未完成</checkbox>`

颜色：文字 `red/orange/yellow/green/blue/purple/gray`；背景另支持 `light-{色}`、`medium-gray`、`light-gray`。书签/分栏暂以文本呈现。

## 错误处理

- HTTP 401：可能是 `x-api-key` 缺失或错误；若响应 `code=USER_AUTH_REQUIRED`，则是飞书用户授权失效且兜底关闭，按 `auth_url` 重新授权；`identity=app` 表示本次由应用身份兜底代写
- `99991672`：权限不足/文档未分享给应用
- `99991679`：用户授权缺权限——发布应用版本后访问 `{{WORKER_URL}}/auth/start` 重新授权
- `content` 超 100000 字符：精简或分段 append
- `search` 的 `query` 超过 30 字会被截断，只传核心文档名
