// 文档扩展能力：历史版本、评论、文件夹与移动、导出 PDF/Word。
// 所有操作沿用主 Worker 的身份选择（优先用户身份）与 API_KEY 鉴权；接口路径以飞书官方 lark-cli 的请求为准。
export const EXTRA_ACTIONS = [
  'history_list', 'history_revert', 'history_revert_status',
  'comment_list', 'comment_add', 'comment_reply',
  'folder_create', 'move', 'move_status',
  'doc_export', 'doc_export_status', 'doc_export_download',
];

const MAX_DOWNLOAD = 8 * 1024 * 1024;
const MOVE_TYPES = ['file', 'docx', 'bitable', 'doc', 'sheet', 'mindnote', 'folder', 'slides'];
const EXPORT_TYPES = ['pdf', 'docx'];

const invalid = (action, message) => ({ success: false, action, message });
const safeId = (value, label) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value.trim())) {
    throw new Error(`${label} 不是有效的飞书标识`);
  }
  return encodeURIComponent(value.trim());
};
const folderFromInput = (input) => {
  if (typeof input !== 'string' || !input.trim()) return '';
  const m = input.match(/\/folder\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : input.trim().split(/[?#]/)[0];
};
const pageSize = (value, max, fallback) => Math.max(1, Math.min(max, Number(value) || fallback));
const qs = (params) => {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') out.set(k, String(v));
  const s = out.toString();
  return s ? `?${s}` : '';
};

function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(out);
}

// 评论的回复内容：飞书结构 → 纯文本
function replyText(reply) {
  const els = reply?.content?.elements || [];
  return els.map((e) => e.text_run?.text ?? e.docs_link?.url ?? (e.person ? `@${e.person.user_id}` : '')).join('');
}

async function rootFolderToken(api, token) {
  const data = await api('/open-apis/drive/explorer/v2/root_folder/meta', { token });
  const t = data?.data?.token;
  if (!t) throw new Error('无法获取云盘根目录');
  return t;
}

/**
 * deps: { token, identity, api(path, {method, body, token}), docId(input), docUrl(id),
 *         locateBlock(documentId, {target, block_id, occurrence}) -> {ok, block_id, text, message, matches},
 *         download(path, token) -> Response }
 */
export async function handleExtraAction(env, body, deps) {
  const { action } = body;
  const { token, identity, api } = deps;
  const ok = (data) => ({ success: true, action, identity, ...data });
  const needDoc = () => {
    const id = deps.docId(body.document_id || '');
    if (!id) throw new Error(`${action} 必须提供 document_id 或文档链接`);
    safeId(id, 'document_id');
    return id;
  };

  try {
    switch (action) {
      // ---------- 历史版本 ----------
      case 'history_list': {
        const doc = needDoc();
        const data = await api(`/open-apis/docs_ai/v1/documents/${doc}/histories${qs({
          page_size: pageSize(body.page_size, 20, 20), page_token: body.page_token,
        })}`, { token });
        const entries = (data.data?.entries || []).map((e) => ({
          history_version_id: e.history_version_id,
          revision_id: e.revision_id,
          edit_time: e.edit_time,
          editor_ids: e.editor_ids,
          type: e.type,
        }));
        return ok({
          document_id: doc, url: deps.docUrl(doc), count: entries.length, entries,
          has_more: !!data.data?.has_more, page_token: data.data?.page_token || '',
          message: `已列出 ${entries.length} 个历史版本（最新的在前）。恢复时把 history_version_id 传给 history_revert`,
        });
      }
      case 'history_revert': {
        const doc = needDoc();
        const vid = String(body.history_version_id ?? '').trim();
        if (!/^\d+$/.test(vid)) return invalid(action, 'history_revert 必须提供 history_version_id（先用 history_list 查）');
        const data = await api(`/open-apis/docs_ai/v1/documents/${doc}/history/revert`, {
          method: 'POST', token,
          body: { history_version_id: vid, wait_timeout_ms: Math.max(0, Math.min(25000, Number(body.wait_timeout_ms) || 20000)) },
        });
        const d = data.data || {};
        const finished = d.done === true || ['done', 'success', 'succeeded'].includes(String(d.status || '').toLowerCase());
        return ok({
          document_id: doc, url: deps.docUrl(doc), history_version_id: vid, ...d, finished,
          message: !finished
            ? `已提交恢复到版本 ${vid}；若未完成，用 history_revert_status 和 task_id 查询。恢复本身会生成新版本，可再次恢复回去`
            : `已恢复到版本 ${vid}。恢复本身会生成新版本，可再次恢复回去`,
        });
      }
      case 'history_revert_status': {
        const doc = needDoc();
        if (!body.task_id) return invalid(action, 'history_revert_status 必须提供 task_id');
        const data = await api(`/open-apis/docs_ai/v1/documents/${doc}/history/revert_status${qs({ task_id: body.task_id })}`, { token });
        return ok({ document_id: doc, ...(data.data || {}), message: '已查询恢复进度' });
      }

      // ---------- 评论 ----------
      case 'comment_list': {
        const doc = needDoc();
        const solved = body.solved === undefined ? 'false' : String(body.solved);
        if (!['true', 'false', 'all'].includes(solved)) return invalid(action, 'solved 只能是 false（未解决，默认）/ true（已解决）/ all');
        const data = await api(`/open-apis/drive/v1/files/${doc}/comments${qs({
          file_type: 'docx',
          is_solved: solved === 'all' ? undefined : solved,
          is_whole: body.whole === undefined ? undefined : String(!!body.whole),
          page_size: pageSize(body.page_size, 100, 50),
          page_token: body.page_token,
        })}`, { token });
        const comments = (data.data?.items || []).map((c) => ({
          comment_id: c.comment_id,
          is_whole: c.is_whole,
          is_solved: c.is_solved,
          quote: c.quote || '',
          create_time: c.create_time,
          replies: (c.reply_list?.replies || []).map((r) => ({
            reply_id: r.reply_id, user_id: r.user_id, create_time: r.create_time, text: replyText(r),
          })),
        }));
        return ok({
          document_id: doc, url: deps.docUrl(doc), count: comments.length, comments,
          has_more: !!data.data?.has_more, page_token: data.data?.page_token || '',
          message: `已读取 ${comments.length} 条评论`,
        });
      }
      case 'comment_add': {
        const doc = needDoc();
        const text = typeof body.content === 'string' ? body.content.trim() : '';
        if (!text) return invalid(action, 'comment_add 必须提供 content（评论文字）');
        if (text.length > 5000) return invalid(action, '评论文字不能超过 5000 字');
        const payload = { file_type: 'docx', reply_elements: [{ type: 'text', text }] };
        let anchor = null;
        if (body.block_id || body.target) {
          const found = await deps.locateBlock(doc, { block_id: body.block_id, target: body.target, occurrence: body.occurrence });
          if (!found.ok) return { success: false, action, identity, document_id: doc, message: found.message, matches: found.matches };
          payload.anchor = { block_id: found.block_id };
          anchor = { block_id: found.block_id, text: found.text };
        }
        const data = await api(`/open-apis/drive/v1/files/${doc}/new_comments`, { method: 'POST', token, body: payload });
        return ok({
          document_id: doc, url: deps.docUrl(doc), comment_id: data.data?.comment_id, anchor,
          message: anchor ? `已在「${anchor.text}」上添加评论` : '已添加全文评论',
        });
      }
      case 'comment_reply': {
        const doc = needDoc();
        const text = typeof body.content === 'string' ? body.content.trim() : '';
        if (!body.comment_id) return invalid(action, 'comment_reply 必须提供 comment_id（先用 comment_list 查）');
        if (!text) return invalid(action, 'comment_reply 必须提供 content（回复文字）');
        const data = await api(`/open-apis/drive/v1/files/${doc}/comments/${safeId(String(body.comment_id), 'comment_id')}/replies${qs({ file_type: 'docx' })}`, {
          method: 'POST', token, body: { content: { elements: [{ type: 'text_run', text_run: { text } }] } },
        });
        return ok({ document_id: doc, comment_id: String(body.comment_id), reply_id: data.data?.reply_id, message: '已回复评论' });
      }

      // ---------- 文件夹与移动 ----------
      case 'folder_create': {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name) return invalid(action, 'folder_create 必须提供 name（文件夹名）');
        if (name.length > 256) return invalid(action, '文件夹名过长');
        const parent = folderFromInput(body.folder_token) || await rootFolderToken(api, token);
        safeId(parent, 'folder_token');
        const data = await api('/open-apis/drive/v1/files/create_folder', { method: 'POST', token, body: { name, folder_token: parent } });
        return ok({
          folder_token: data.data?.token, url: data.data?.url, parent_folder_token: parent,
          message: `已新建文件夹「${name}」`,
        });
      }
      case 'move': {
        const type = body.type || 'docx';
        if (!MOVE_TYPES.includes(type)) return invalid(action, `type 必须是 ${MOVE_TYPES.join(' / ')} 之一`);
        const fileToken = type === 'folder' ? folderFromInput(body.file_token || '') : deps.docId(body.file_token || body.document_id || '');
        if (!fileToken) return invalid(action, 'move 必须提供 file_token 或 document_id（要移动的文件）');
        safeId(fileToken, 'file_token');
        if (!body.folder_token) return invalid(action, 'move 必须提供 folder_token（目标文件夹）；移到云盘根目录请传 "root"');
        const target = body.folder_token === 'root' ? await rootFolderToken(api, token) : folderFromInput(body.folder_token);
        safeId(target, 'folder_token');
        const data = await api(`/open-apis/drive/v1/files/${fileToken}/move`, { method: 'POST', token, body: { type, folder_token: target } });
        const taskId = data.data?.task_id || '';
        return ok({
          file_token: fileToken, type, folder_token: target, task_id: taskId,
          message: taskId ? '已提交移动文件夹任务；用 move_status 和 task_id 查询进度' : '已移动到目标文件夹',
        });
      }
      case 'move_status': {
        if (!body.task_id) return invalid(action, 'move_status 必须提供 task_id');
        const data = await api(`/open-apis/drive/v1/files/task_check${qs({ task_id: body.task_id })}`, { token });
        return ok({ task_id: body.task_id, status: data.data?.status, message: `移动任务状态：${data.data?.status}` });
      }

      // ---------- 导出 PDF / Word ----------
      case 'doc_export': {
        const doc = needDoc();
        const ext = String(body.file_extension || 'pdf').replace(/^\./, '').toLowerCase();
        if (!EXPORT_TYPES.includes(ext)) return invalid(action, 'file_extension 只支持 pdf 或 docx（Word）');
        const data = await api('/open-apis/drive/v1/export_tasks', { method: 'POST', token, body: { file_extension: ext, token: doc, type: 'docx' } });
        return ok({
          document_id: doc, file_extension: ext, ticket: data.data?.ticket,
          message: '已提交导出任务；用 doc_export_status（ticket + document_id）查询，完成后用 doc_export_download 下载',
        });
      }
      case 'doc_export_status': {
        const doc = needDoc();
        if (!body.ticket) return invalid(action, 'doc_export_status 必须提供 ticket');
        const data = await api(`/open-apis/drive/v1/export_tasks/${safeId(String(body.ticket), 'ticket')}${qs({ token: doc })}`, { token });
        const r = data.data?.result || {};
        const ready = r.job_status === 0 && !!r.file_token;
        return ok({
          document_id: doc, ticket: body.ticket, ready, job_status: r.job_status, job_error_msg: r.job_error_msg,
          file_token: r.file_token, file_name: r.file_name, file_extension: r.file_extension, file_size: r.file_size,
          message: ready ? '导出完成；用 doc_export_download 和 file_token 下载' : (r.job_error_msg || '导出处理中，请稍后再查'),
        });
      }
      case 'doc_export_download': {
        if (!body.file_token) return invalid(action, 'doc_export_download 必须提供 file_token');
        const resp = await deps.download(`/open-apis/drive/v1/export_tasks/file/${safeId(String(body.file_token), 'file_token')}/download`, token);
        if (!resp.ok) throw new Error(`下载导出文件失败：HTTP ${resp.status}`);
        const size = Number(resp.headers.get('content-length')) || 0;
        if (size > MAX_DOWNLOAD) throw new Error('导出文件超过 8 MB；请到飞书网页导出下载');
        const bytes = new Uint8Array(await resp.arrayBuffer());
        if (bytes.length > MAX_DOWNLOAD) throw new Error('导出文件超过 8 MB；请到飞书网页导出下载');
        return ok({
          file_token: body.file_token, size: bytes.length,
          content_type: resp.headers.get('content-type') || 'application/octet-stream',
          file_base64: bytesToBase64(bytes),
          message: `已下载导出文件（${bytes.length} 字节，Base64 编码）`,
        });
      }
      default:
        return invalid(action, `未知操作：${action}`);
    }
  } catch (err) {
    return { success: false, action, identity, message: err.message || String(err) };
  }
}
