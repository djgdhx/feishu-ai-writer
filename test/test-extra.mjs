// 历史版本、评论、文件夹与移动、导出 PDF/Word 的本地测试（模拟飞书接口，不真正调用飞书）
import assert from 'node:assert/strict';
import worker from '../worker/worker.js';

const calls = [];
const now = Math.floor(Date.now() / 1000);
const env = {
  API_KEY: 'test-key',
  FEISHU_APP_ID: 'test-app',
  FEISHU_USER_TOKEN: {
    async get() { return { access_token: 'user-token', expires_at: now + 3600, refresh_token: 'r', refresh_expires_at: now + 86400 }; },
  },
};
const reply = (data, code = 0) => new Response(JSON.stringify({ code, msg: code ? 'mock error' : 'ok', data }), { headers: { 'content-type': 'application/json' } });

globalThis.fetch = async (url, init = {}) => {
  const a = String(url);
  const method = init.method || 'GET';
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
  calls.push({ a, method, body, headers: init.headers || {} });
  if (a.includes('/docs_ai/v1/documents/DOC1/histories')) return reply({ entries: [{ history_version_id: '2048', revision_id: 6, edit_time: 't2', editor_ids: ['u'], type: 2 }, { history_version_id: '1024', revision_id: 1, edit_time: 't1', type: 1 }], has_more: false, page_token: '' });
  if (a.endsWith('/docs_ai/v1/documents/DOC1/history/revert') && method === 'POST') return reply({ task_id: 'task9', status: 'success' });
  if (a.includes('/docs_ai/v1/documents/DOC1/history/revert_status')) return reply({ status: 'success' });
  if (a.includes('/drive/v1/files/DOC1/comments?') && method === 'GET') return reply({ items: [{ comment_id: 'c1', is_whole: false, is_solved: false, quote: '原文', reply_list: { replies: [{ reply_id: 'r1', user_id: 'u1', content: { elements: [{ type: 'text_run', text_run: { text: '请改这里' } }] } }] } }], has_more: false });
  if (a.endsWith('/drive/v1/files/DOC1/new_comments') && method === 'POST') return reply({ comment_id: 'c2' });
  if (a.includes('/drive/v1/files/DOC1/comments/c1/replies') && method === 'POST') return reply({ reply_id: 'r2' });
  if (a.includes('/docx/v1/documents/DOC1/blocks?')) return reply({ items: [
    { block_id: 'DOC1', block_type: 1, children: ['b1', 'b2'] },
    { block_id: 'b1', block_type: 3, parent_id: 'DOC1', heading1: { elements: [{ text_run: { content: '第一章' } }] } },
    { block_id: 'b2', block_type: 2, parent_id: 'DOC1', text: { elements: [{ text_run: { content: '第一章正文' } }] } },
  ], has_more: false });
  if (a.endsWith('/drive/explorer/v2/root_folder/meta')) return reply({ token: 'ROOT1' });
  if (a.endsWith('/drive/v1/files/create_folder') && method === 'POST') return reply({ token: 'FLD9', url: 'https://feishu.cn/drive/folder/FLD9' });
  if (a.endsWith('/drive/v1/files/DOC1/move') && method === 'POST') return reply({});
  if (a.endsWith('/drive/v1/files/FLDX/move') && method === 'POST') return reply({ task_id: 'mv1' });
  if (a.includes('/drive/v1/files/task_check?task_id=mv1')) return reply({ status: 'success' });
  if (a.endsWith('/drive/v1/export_tasks') && method === 'POST') return reply({ ticket: 'tk1' });
  if (a.endsWith('/drive/v1/export_tasks/tk1?token=DOC1')) return reply({ result: { job_status: 0, file_token: 'ef1', file_name: '测试', file_extension: 'pdf', file_size: 3 } });
  if (a.endsWith('/drive/v1/export_tasks/tk2?token=DOC1')) return reply({ result: { job_status: 2 } });
  if (a.endsWith('/drive/v1/export_tasks/file/ef1/download')) return new Response(new Uint8Array([37, 80, 68]), { headers: { 'content-type': 'application/pdf', 'content-length': '3' } });
  if (a.includes('/FAIL')) return reply({}, 99991672);
  return reply({});
};

async function request(action, data = {}) {
  const r = await worker.fetch(new Request('https://test.example/', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'test-key' },
    body: JSON.stringify({ action, ...data }),
  }), env);
  return r.json();
}
let checks = 0;
const verify = (cond, msg) => { assert.ok(cond, msg); checks++; };
const last = () => calls.at(-1);

// ---- 历史版本 ----
let out = await request('history_list', { document_id: 'https://x.feishu.cn/docx/DOC1?from=a' });
verify(out.success && out.count === 2 && out.entries[0].history_version_id === '2048', '列出历史版本（支持完整链接）');
verify(last().headers.Authorization === 'Bearer user-token', '历史版本用用户身份');
out = await request('history_revert', { document_id: 'DOC1', history_version_id: '1024' });
verify(out.success && last().body.history_version_id === '1024' && last().method === 'POST', '恢复到指定版本');
out = await request('history_revert', { document_id: 'DOC1' });
verify(!out.success && /history_version_id/.test(out.message), '缺版本号拒绝恢复');
calls.length = 0;
out = await request('history_revert', { document_id: 'DOC1', history_version_id: 'abc' });
verify(!out.success && !calls.some((c) => c.a.includes('/revert')), '非法版本号不发请求');
out = await request('history_revert_status', { document_id: 'DOC1', task_id: 'task9' });
verify(out.success && out.status === 'success', '查询恢复进度');

// ---- 评论 ----
out = await request('comment_list', { document_id: 'DOC1' });
verify(out.success && out.count === 1 && out.comments[0].replies[0].text === '请改这里', '读取评论并转成纯文本');
verify(last().a.includes('file_type=docx') && last().a.includes('is_solved=false'), '默认只读未解决评论');
await request('comment_list', { document_id: 'DOC1', solved: 'all' });
verify(!last().a.includes('is_solved'), 'solved=all 时不过滤');
out = await request('comment_list', { document_id: 'DOC1', solved: 'maybe' });
verify(!out.success, 'solved 非法值被拒');
out = await request('comment_add', { document_id: 'DOC1', content: '全文意见' });
verify(out.success && out.comment_id === 'c2' && !last().body.anchor && last().body.reply_elements[0].text === '全文意见', '添加全文评论');
out = await request('comment_add', { document_id: 'DOC1', content: '这段要改', target: '第一章正文' });
verify(out.success && last().body.anchor.block_id === 'b2' && out.anchor.text === '第一章正文', '按原文定位添加局部评论');
calls.length = 0;
out = await request('comment_add', { document_id: 'DOC1', content: 'x', target: '不存在的段落' });
verify(!out.success && !calls.some((c) => c.a.includes('new_comments')), '找不到段落时不添加评论');
out = await request('comment_add', { document_id: 'DOC1', content: '  ' });
verify(!out.success, '空评论被拒');
out = await request('comment_reply', { document_id: 'DOC1', comment_id: 'c1', content: '已修改' });
verify(out.success && out.reply_id === 'r2' && last().body.content.elements[0].text_run.text === '已修改' && last().a.includes('file_type=docx'), '回复评论');
out = await request('comment_reply', { document_id: 'DOC1', content: '已修改' });
verify(!out.success, '缺 comment_id 被拒');

// ---- 文件夹与移动 ----
out = await request('folder_create', { name: '归档' });
verify(out.success && out.folder_token === 'FLD9' && last().body.folder_token === 'ROOT1', '不填父文件夹时建在根目录');
out = await request('folder_create', { name: '子目录', folder_token: 'https://x.feishu.cn/drive/folder/FLD9' });
verify(out.success && last().body.folder_token === 'FLD9', '父文件夹支持完整链接');
out = await request('folder_create', {});
verify(!out.success, '缺文件夹名被拒');
out = await request('move', { document_id: 'https://x.feishu.cn/docx/DOC1', folder_token: 'FLD9' });
verify(out.success && !out.task_id && last().body.type === 'docx' && last().body.folder_token === 'FLD9', '移动文档');
out = await request('move', { document_id: 'DOC1', folder_token: 'root' });
verify(out.success && last().body.folder_token === 'ROOT1', '移回根目录');
out = await request('move', { file_token: 'FLDX', type: 'folder', folder_token: 'FLD9' });
verify(out.success && out.task_id === 'mv1', '移动文件夹返回任务号');
out = await request('move_status', { task_id: 'mv1' });
verify(out.success && out.status === 'success', '查询移动进度');
out = await request('move', { document_id: 'DOC1' });
verify(!out.success && /folder_token/.test(out.message), '缺目标文件夹被拒');
out = await request('move', { document_id: 'DOC1', folder_token: 'FLD9', type: 'exe' });
verify(!out.success, '非法类型被拒');

// ---- 导出 PDF / Word ----
out = await request('doc_export', { document_id: 'DOC1', file_extension: 'pdf' });
verify(out.success && out.ticket === 'tk1' && last().body.type === 'docx' && last().body.file_extension === 'pdf', '提交导出 PDF');
await request('doc_export', { document_id: 'DOC1', file_extension: 'docx' });
verify(last().body.file_extension === 'docx', '提交导出 Word');
out = await request('doc_export', { document_id: 'DOC1', file_extension: 'xlsx' });
verify(!out.success, '文档不支持导出 xlsx');
out = await request('doc_export_status', { document_id: 'DOC1', ticket: 'tk1' });
verify(out.success && out.ready && out.file_token === 'ef1', '导出完成可下载');
out = await request('doc_export_status', { document_id: 'DOC1', ticket: 'tk2' });
verify(out.success && !out.ready, '导出处理中');
out = await request('doc_export_download', { file_token: 'ef1' });
verify(out.success && out.file_base64 === 'JVBE' && out.size === 3, '下载导出文件为 Base64');

// ---- 通用 ----
out = await request('history_list', {});
verify(!out.success && /document_id/.test(out.message), '缺文档报错');
out = await request('history_list', { document_id: 'FAIL' });
verify(!out.success && /99991672/.test(out.message), '飞书报错原样返回');

console.log(`扩展功能测试：${checks} 项通过`);
