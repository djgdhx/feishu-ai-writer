/**
 * replace（替换全文）长文档测试：模拟飞书真实的删除效果
 * - batch_delete 删完一批，后面的块整体前移（真实行为）
 * - 区间超出当前段数、或单批超过 50 段 → 报 1770001 invalid param（与飞书一致）
 * 2026-11-28 新增：原测试的模拟接口一律回成功，没发现「从前往后删导致错位」的问题
 * 运行：node test/test-replace.mjs
 */
import worker from '../worker/worker.js';

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
}

// ---- 有状态的模拟文档 ----
let doc = [];            // 根块下第一层 block_id，按顺序
let deletes = [];        // 每次删除的区间
let failDeleteAt = -1;   // 第几次删除时模拟失败（-1 不失败）
let onAfterInsert = null; // 写入新内容后执行（模拟期间有人改文档）
let seq = 0;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const method = init.method || 'GET';
  let body = null;
  try { body = init.body ? JSON.parse(init.body) : null; } catch { body = init.body; }

  if (u.endsWith('/auth/v3/tenant_access_token/internal')) return json({ code: 0, tenant_access_token: 't', expire: 7200 });
  if (u.endsWith('/docx/v1/documents/blocks/convert')) {
    const n = Number((String(body.content).match(/^NEW(\d+)$/) || [])[1] || 3);
    const blocks = Array.from({ length: n }, (_, i) => ({ block_id: `tmp${i}`, block_type: 2, text: { elements: [{ text_run: { content: `新${i}` } }] } }));
    return json({ code: 0, data: { blocks, first_level_block_ids: blocks.map((b) => b.block_id) } });
  }
  if (u.includes('/children/batch_delete') && method === 'DELETE') {
    deletes.push([body.start_index, body.end_index]);
    if (deletes.length - 1 === failDeleteAt) return json({ code: 99991400, msg: 'request trigger frequency limit' }, 429);
    const { start_index: s, end_index: e } = body;
    if (!(s >= 0 && e > s && e <= doc.length && e - s <= 50)) return json({ code: 1770001, msg: 'invalid param' }, 400);
    doc.splice(s, e - s);
    return json({ code: 0, data: {} });
  }
  if (u.includes('/descendant') && method === 'POST') {
    const ids = body.children_id.map(() => `new${seq++}`);
    if (body.index === -1 || body.index === undefined) doc.push(...ids); else doc.splice(body.index, 0, ...ids);
    if (onAfterInsert) { onAfterInsert(); onAfterInsert = null; }
    return json({ code: 0, data: {} });
  }
  if (u.includes('/children') && method === 'GET') {
    return json({ code: 0, data: { items: doc.map((id) => ({ block_id: id, block_type: 2 })), has_more: false } });
  }
  return json({ code: 0, data: {} });
};

const env = { FEISHU_APP_ID: 'app', FEISHU_APP_SECRET: 'secret' };
const replace = async (content) => {
  const res = await worker.fetch(new Request('https://test/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'replace', document_id: 'doc_long', content }),
  }), env);
  return res.json();
};
const reset = (n) => { doc = Array.from({ length: n }, (_, i) => `old${i}`); deletes = []; failDeleteAt = -1; seq = 0; };

console.log('1) 第一层 603 段（与实际受损文档相同）替换为 5 段');
{
  reset(603);
  const t0 = Date.now();
  const d = await replace('NEW5');
  check('返回 success', d.success === true, JSON.stringify(d).slice(0, 200));
  check('文档只剩 5 段新内容', doc.length === 5 && doc.every((id) => id.startsWith('new')), `实际 ${doc.length} 段`);
  check('旧内容一段不剩', !doc.some((id) => id.startsWith('old')));
  check('共删 13 批（603 段、每批最多 50 段）', deletes.length === 13, `实际 ${deletes.length}`);
  check('每批都不超过 50 段', deletes.every(([s, e]) => e - s <= 50));
  check('第一批删的是 [553,603)，从后往前删', deletes[0][0] === 553 && deletes[0][1] === 603, JSON.stringify(deletes[0]));
  check('最后一批删的是 [0,3)', deletes.at(-1)[0] === 0 && deletes.at(-1)[1] === 3, JSON.stringify(deletes.at(-1)));
  check('批与批之间有等待（12 次间隔 ≥ 4.5 秒）', Date.now() - t0 >= 4500, `${Date.now() - t0}ms`);
}

console.log('2) 恰好 50 段、51 段的边界');
{
  reset(50);
  let d = await replace('NEW2');
  check('50 段：一批删完，只剩新内容', d.success === true && deletes.length === 1 && doc.join() === 'new0,new1');
  reset(51);
  d = await replace('NEW2');
  check('51 段：两批 [1,51) 和 [0,1)', d.success === true && JSON.stringify(deletes) === '[[1,51],[0,1]]', JSON.stringify(deletes));
  check('51 段：只剩新内容', doc.join() === 'new0,new1');
}

console.log('3) 空文档替换');
{
  reset(0);
  const d = await replace('NEW3');
  check('返回 success，不调用删除', d.success === true && deletes.length === 0 && doc.length === 3);
}

console.log('4) 写入新内容期间有人改了开头 → 停止删除，不误删');
{
  reset(120);
  onAfterInsert = () => doc.unshift('someone_else');
  const d = await replace('NEW3');
  check('返回失败', d.success === false);
  check('一次都没删', deletes.length === 0);
  check('旧内容、别人加的段、新内容都还在', doc.length === 124 && doc.includes('someone_else'));
  check('提示新内容已写入、需手动处理', d.inserted === true && d.message.includes('已停止删除'));
}

console.log('5) 删到一半飞书报错 → 返回失败并说明还剩多少旧内容');
{
  reset(120);
  failDeleteAt = 1; // 第 2 批失败
  const d = await replace('NEW3');
  check('返回失败', d.success === false);
  check('新内容已写入', d.inserted === true && doc.filter((id) => id.startsWith('new')).length === 3);
  check('报告旧内容还剩 70 段', d.old_remaining === 70, `实际 ${d.old_remaining}`);
  check('剩下的确实是旧内容开头 70 段，没有删错', doc.slice(0, 70).join() === Array.from({ length: 70 }, (_, i) => `old${i}`).join());
}

console.log('6) 新内容写入失败 → 旧内容一段不删');
{
  reset(80);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('/descendant')) return json({ code: 1770001, msg: 'invalid param' }, 400);
    return realFetch(url, init);
  };
  const d = await replace('NEW3');
  globalThis.fetch = realFetch;
  check('返回失败', d.success === false);
  check('旧内容 80 段全在，一次都没删', doc.length === 80 && deletes.length === 0);
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail > 0) process.exit(1);
