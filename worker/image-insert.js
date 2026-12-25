/**
 * 图片插入入口：POST /image-insert（multipart/form-data）
 *
 * 给浏览器脚本使用。用单独的密钥 IMAGE_KEY（请求头 x-image-key），只能做两件事：
 *   mode=locate  查位置：返回文档标题、匹配到的位置、可选位置列表，不改文档
 *   mode=insert  插图片：在该位置下方新增一张图片；replace=true 时，再删掉该编号正下方的那一张旧图。其他内容不改动、不删除
 *
 * 字段：document 文档链接或 ID；marker 编号（如“配图位 2”）；after 原文或标题；
 *       block_id 直接指定位置；image 图片文件；width、height 原图宽高；force=true 时允许在已有图片处再插一张；
 *       replace=true 时换掉旧图（只对写了“配图位 N”一类编号的段落有效）。
 */

const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 飞书单次上传素材的上限
const TYPE_IMAGE = 27;
const PAGE_WIDTH = 820; // 飞书正文的大致宽度，更宽的图按比例缩小显示，不影响原图
const MARKER_RE = /(配图位|配图|插图|图片|图)(\d+)/;

const fail = (code, message, extra = {}) => ({ success: false, code, message, ...extra });

// 去掉空白、表情和括号，只留下用于比较编号的文字
const compact = (s) => String(s || '').replace(/[\s【】\[\]（）()「」]/g, '').replace(/^[^\p{L}\p{N}]+/u, '');

/** “配图位 2” 只匹配以该编号开头的段落，且不会误中“配图位 20” */
export function matchesMarker(text, marker) {
  const m = compact(marker).match(MARKER_RE);
  if (!m) return false;
  const t = compact(text);
  const head = m[1] + m[2];
  return t.startsWith(head) && !/^\d/.test(t.slice(head.length));
}

// 段落是不是以编号开头
const isMark = (text) => /^(配图位|配图|插图|图片|图)\d+/.test(compact(text));

/** 高亮框、表格、分栏里的文字：图片放到整个框的下方，避免塞进框里 */
function topLevelOf(byId, block, documentId) {
  let b = block;
  while (b && b.parent_id && b.parent_id !== documentId && byId.has(b.parent_id)) {
    const parent = byId.get(b.parent_id);
    if (parent.block_type === 1) break;
    b = parent;
  }
  return b;
}

function detectImage(u8) {
  if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return 'image/png';
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'image/jpeg';
  const s = String.fromCharCode(...u8.slice(0, 12));
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'image/webp';
  if (s.startsWith('GIF8')) return 'image/gif';
  return null;
}

/**
 * ctx 由 worker.js 提供：token、documentId、url、api、listAllBlocks、listChildIds、
 * deleteChildRange、findAnchor、blockPlainText、headingLevel、uploadImage
 */
export async function handleImageInsert(form, ctx) {
  let { documentId, url } = ctx;
  const { token } = ctx;
  const field = (k) => { const v = form.get(k); return typeof v === 'string' ? v.trim() : ''; };
  const mode = field('mode') || 'insert';
  if (!['locate', 'insert', 'resolve'].includes(mode)) return fail('BAD_REQUEST', '不支持的插图操作');
  const input = String(form.get('document') || '').trim();
  if (/^https?:/i.test(input)) {
    let link;
    try { link = new URL(input); } catch { return fail('BAD_REQUEST', '请复制完整的飞书文档链接'); }
    const path = link.pathname.match(/^\/(docx|wiki)\/([A-Za-z0-9]+)\/?$/);
    if (!path || !/(^|\.)(feishu\.cn|larksuite\.com)$/i.test(link.hostname)) return fail('BAD_REQUEST', '请使用具体文档的 docx 或 wiki 链接');
    documentId = path[2];
    if (path[1] === 'wiki') {
      let node;
      try {
        const result = await ctx.api('/open-apis/wiki/v2/spaces/get_node?token=' + encodeURIComponent(documentId), { token });
        node = result.data?.node;
      } catch (err) {
        return fail('WIKI_LOOKUP_FAILED', '知识库链接解析失败。请核对访问权限，或粘贴正文的 /docx/ 链接。' + err.message);
      }
      if (node?.obj_type !== 'docx' || !/^[A-Za-z0-9]+$/.test(node.obj_token || '')) return fail('NOT_DOCX', '这个知识库节点没有指向可插图的新版文档');
      documentId = node.obj_token;
    }
    url = link.origin + '/docx/' + documentId;
  }
  if (mode === 'resolve') return { success: true, document_id: documentId, url };

  // 先检查图片，再碰文档
  let image = null;
  if (mode === 'insert') {
    const file = form.get('image');
    if (!file || typeof file === 'string') return fail('BAD_REQUEST', '没有收到 image');
    if (file.size > MAX_IMAGE_BYTES) return fail('IMAGE_TOO_LARGE', 'image 超过 20 MB，飞书不接收');
    const bytes = await file.arrayBuffer();
    const type = detectImage(new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength)));
    if (!type) return fail('NOT_IMAGE', '收到的文件不是 PNG、JPG、WEBP 或 GIF 格式的 image');
    image = { bytes, type };
  }
  // 不告诉飞书宽高时，它会按 100×100 显示
  const w = Number(field('width'));
  const h = Number(field('height'));
  const size = w > 0 && h > 0
    ? { width: Math.round(Math.min(w, PAGE_WIDTH)), height: Math.max(1, Math.round(h * Math.min(1, PAGE_WIDTH / w))) }
    : {};

  const byId = await ctx.listAllBlocks(documentId);
  const root = byId.get(documentId) || [...byId.values()].find((b) => b.block_type === 1);
  const rootId = root ? root.block_id : documentId;
  const title = root && root.page ? (root.page.elements || []).map((e) => (e.text_run ? e.text_run.content : '')).join('') : '';
  const childIds = await ctx.listChildIds(documentId, rootId);

  const describe = (block) => {
    const top = topLevelOf(byId, block, rootId);
    const idx = childIds.indexOf(top.block_id);
    const next = byId.get(childIds[idx + 1]);
    const hasImage = !!(next && next.block_type === TYPE_IMAGE);
    return {
      block_id: block.block_id,
      text: ctx.blockPlainText(block).slice(0, 120),
      has_image: hasImage,
      can_replace: hasImage && isMark(ctx.blockPlainText(block)),
      old_image_id: hasImage ? next.block_id : '',
      idx,
    };
  };
  const publicPlace = ({ idx, old_image_id, ...p }) => p;

  // 可选位置：写了编号的段落排前面，其次是各级标题
  const places = () => {
    const marks = [];
    const heads = [];
    const walk = (id) => {
      const b = byId.get(id);
      if (!b) return;
      const text = ctx.blockPlainText(b);
      if (isMark(text)) marks.push(b);
      else if (ctx.headingLevel(b.block_type) && text.trim()) heads.push(b);
      (b.children || []).forEach(walk);
    };
    childIds.forEach(walk);
    return [...marks, ...heads].map(describe).filter((p) => p.idx >= 0).map(publicPlace);
  };
  const base = { document_id: documentId, title, url };

  // 依次尝试：指定位置 → 编号 → 原文或标题
  const blockId = field('block_id');
  const marker = field('marker');
  const after = field('after');
  let block = null;
  let reason = '没有提供插入位置';
  if (blockId) {
    block = byId.get(blockId) || null;
    if (!block) reason = '选择的位置已不在文档中';
  } else {
    if (marker) {
      const hits = [...byId.values()].filter((b) => matchesMarker(ctx.blockPlainText(b), marker));
      if (hits.length === 1) block = hits[0];
      else reason = hits.length ? `文档里有 ${hits.length} 处“${marker}”` : `文档里没有“${marker}”`;
    }
    if (!block && after) {
      const found = ctx.findAnchor(byId, rootId, { text: after });
      if (found.ok) block = found.block;
      else reason = marker ? `${reason}，也无法用“${after}”确定位置` : found.message;
    }
  }

  const place = block ? describe(block) : null;
  if (!place || place.idx < 0) {
    return fail('PLACE_NOT_FOUND', `${reason}，文档未改动`, { ...base, places: places() });
  }
  if (mode === 'locate') {
    return { success: true, mode, ...base, place: publicPlace(place), places: places() };
  }
  const replace = field('replace') === 'true' && place.has_image;
  if (replace && !place.can_replace) {
    return fail('CANNOT_REPLACE', '只能替换“配图位”编号下方的 image，文档未改动', { ...base, place: publicPlace(place) });
  }
  if (place.has_image && !replace && field('force') !== 'true') {
    return fail('ALREADY_HAS_IMAGE', '这个位置下方已经有 image，文档未改动', { ...base, place: publicPlace(place) });
  }

  // 飞书要求：先建空图片块 → 上传图片 → 把图片填进去
  const index = place.idx + 1;
  const created = await ctx.api(`/open-apis/docx/v1/documents/${documentId}/blocks/${rootId}/children`, {
    method: 'POST', token, body: { index, children: [{ block_type: TYPE_IMAGE, image: {} }] },
  });
  const newId = created.data.children[0].block_id;
  try {
    const fileToken = await ctx.uploadImage(image.bytes, image.type, newId);
    await ctx.api(`/open-apis/docx/v1/documents/${documentId}/blocks/${newId}`, {
      method: 'PATCH', token, body: { replace_image: { token: fileToken, ...size } },
    });
  } catch (err) {
    // 失败时收回刚建的空图框；按块编号重新定位，避免误删别的内容
    let cleaned = false;
    try {
      const at = (await ctx.listChildIds(documentId, rootId)).indexOf(newId);
      if (at >= 0) await ctx.deleteChildRange(documentId, rootId, at, at + 1);
      cleaned = true;
    } catch { /* 下面如实告知 */ }
    return fail('UPLOAD_FAILED', `image 没有插入成功：${err.message}。${cleaned ? '文档已恢复原样' : '文档里可能留下一个空图框，请手动删除'}`, base);
  }
  const done = { success: true, mode, ...base, place: publicPlace(place), image_block_id: newId };
  if (!replace) return { ...done, message: `image 已插入到“${place.text}”下方` };

  // 新图放好后才删旧图；按块编号重新定位，只删这一个块
  try {
    const at = (await ctx.listChildIds(documentId, rootId)).indexOf(place.old_image_id);
    if (at >= 0) await ctx.deleteChildRange(documentId, rootId, at, at + 1);
    return { ...done, replaced: true, message: `已换掉“${place.text}”下方的旧 image` };
  } catch (err) {
    return { ...done, replaced: false, message: `新 image 已放好，但旧 image 没有删掉，请手动删除：${err.message}` };
  }
}
