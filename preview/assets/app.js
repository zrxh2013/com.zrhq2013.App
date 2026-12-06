/* ============================================================
 * 小笔记 · 零依赖单页应用
 * 数据保存在 localStorage，支持富文本/自动保存/搜索/置顶/导出
 * ============================================================ */
(function () {
  'use strict';

  /* ---------------- 常量 ---------------- */
  var STORE_KEY = 'qb_note_app_v1';
  var DRAFT_PREFIX = 'qb_note_draft_';
  var SEED_KEY = 'qb_note_seeded_v1';

  /* 导出 PNG 画布参数 */
  var EXPORT_W = 375;
  var EXPORT_PAD = 24;
  var EXPORT_SCALE = 2;
  var FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif';

  /* ---------------- DOM 快捷方式 ---------------- */
  function $(sel) { return document.querySelector(sel); }

  var pageList = $('#pageList'), pageEditor = $('#pageEditor');
  var noteListEl = $('#noteList'), noteCountEl = $('#noteCount');
  var searchInput = $('#searchInput'), searchClear = $('#searchClear');
  var emptyState = $('#emptyState'), emptyTitle = $('#emptyTitle'), emptyDesc = $('#emptyDesc');
  var saveStatus = $('#saveStatus');
  var noteTitleEl = $('#noteTitle'), noteBodyEl = $('#noteBody');
  var recoverBanner = $('#recoverBanner');

  /* ---------------- 存储 ---------------- */
  function loadStore() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : null;
      if (data && data.notes && typeof data.notes === 'object') return data;
    } catch (e) { /* 损坏数据则重建 */ }
    return { notes: {} };
  }
  var store = loadStore();
  function persist() { localStorage.setItem(STORE_KEY, JSON.stringify(store)); }

  function genId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /* 草稿：输入过程中临时保存，异常退出后可恢复 */
  function saveDraft(id, data) { localStorage.setItem(DRAFT_PREFIX + id, JSON.stringify(data)); }
  function loadDraft(id) {
    try {
      var raw = localStorage.getItem(DRAFT_PREFIX + id);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function clearDraft(id) { localStorage.removeItem(DRAFT_PREFIX + id); }

  /* ---------------- 工具函数 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function plainText(html) {
    var d = document.createElement('div');
    d.innerHTML = html || '';
    return (d.innerText || d.textContent || '').replace(/\u200b/g, '').trim();
  }
  function pad2(x) { return (x < 10 ? '0' : '') + x; }
  function fullTime(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function timeAgo(ts) {
    var diff = Date.now() - ts;
    var min = 60 * 1000, hour = 60 * min, day = 24 * hour;
    if (diff < min) return '刚刚';
    if (diff < hour) return Math.floor(diff / min) + ' 分钟前';
    if (diff < day) return Math.floor(diff / hour) + ' 小时前';
    if (diff < 30 * day) return Math.floor(diff / day) + ' 天前';
    return fullTime(ts).slice(0, 10);
  }

  /* ---------------- Toast ---------------- */
  var toastEl = $('#toast'), toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 2200);
  }

  /* ============================================================
   * 列表：搜索 / 排序 / 渲染 / 长按
   * ============================================================ */
  function sortedNotes(keyword) {
    var list = Object.keys(store.notes).map(function (k) { return store.notes[k]; });
    if (keyword) {
      var kw = keyword.toLowerCase();
      list = list.filter(function (n) {
        return (n.title || '').toLowerCase().indexOf(kw) > -1 ||
               (n.text || '').toLowerCase().indexOf(kw) > -1;
      });
    }
    list.sort(function (a, b) {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
    return list;
  }

  function renderList() {
    var keyword = searchInput.value.trim();
    var list = sortedNotes(keyword);
    noteCountEl.textContent = keyword ? '' : ('共 ' + Object.keys(store.notes).length + ' 篇');
    searchClear.hidden = !keyword;

    noteListEl.innerHTML = '';
    if (!list.length) {
      emptyState.hidden = false;
      if (keyword) {
        emptyTitle.textContent = '没有找到相关笔记';
        emptyDesc.textContent = '换个关键词试试';
      } else {
        emptyTitle.textContent = '还没有笔记';
        emptyDesc.textContent = '点击右下角 + 号，记录第一个灵感';
      }
      return;
    }
    emptyState.hidden = true;

    list.forEach(function (n) {
      var card = document.createElement('div');
      card.className = 'note-card' + (n.pinned ? ' pinned' : '');
      card.dataset.id = n.id;
      var title = n.title || '无标题笔记';
      var excerpt = n.text || '暂无内容';
      card.innerHTML =
        '<div class="note-card-head">' +
          '<span class="note-card-title' + (n.title ? '' : ' untitled') + '">' + esc(title) + '</span>' +
          (n.pinned ? '<svg class="pin-badge" viewBox="0 0 24 24"><path d="M14 2l8 8-3 1-3 3-1 5-2-2-4 4-1.5-1.5L13 14l-2-2 4-4 5-1z"/></svg>' : '') +
        '</div>' +
        '<p class="note-card-excerpt">' + esc(excerpt) + '</p>' +
        '<div class="note-card-meta"><span>' + timeAgo(n.updatedAt) + '</span>' +
        (n.pinned ? '<span class="note-card-mark">已置顶</span>' : '<span></span>') + '</div>';
      bindCardEvents(card, n.id);
      noteListEl.appendChild(card);
    });
  }

  /* 单击进入编辑；长按弹出操作菜单 */
  function bindCardEvents(card, id) {
    var pressTimer = null, longPressed = false, startX = 0, startY = 0;

    function clearPress() {
      clearTimeout(pressTimer);
      card.classList.remove('pressing');
    }
    card.addEventListener('pointerdown', function (e) {
      startX = e.clientX; startY = e.clientY; longPressed = false;
      card.classList.add('pressing');
      pressTimer = setTimeout(function () {
        longPressed = true;
        card.classList.remove('pressing');
        if (navigator.vibrate) navigator.vibrate(15);
        openActionSheet(id);
      }, 480);
    });
    card.addEventListener('pointermove', function (e) {
      if (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10) clearPress();
    });
    card.addEventListener('pointerup', clearPress);
    card.addEventListener('pointerleave', clearPress);
    card.addEventListener('pointercancel', clearPress);
    card.addEventListener('click', function () {
      if (longPressed) { longPressed = false; return; }
      location.hash = '#/edit/' + id;
    });
  }

  searchInput.addEventListener('input', renderList);
  searchClear.addEventListener('click', function () {
    searchInput.value = '';
    renderList();
    searchInput.focus();
  });

  /* ---------------- 新建笔记 ---------------- */
  $('#fabNew').addEventListener('click', function () {
    var id = genId(), now = Date.now();
    store.notes[id] = {
      id: id, title: '', html: '', text: '',
      pinned: false, createdAt: now, updatedAt: now
    };
    persist();
    location.hash = '#/edit/' + id;
  });

  /* ============================================================
   * 长按操作菜单
   * ============================================================ */
  var sheetMask = $('#sheetMask'), sheetTitle = $('#sheetTitle');
  var sheetPin = $('#sheetPin'), sheetExport = $('#sheetExport'),
      sheetDelete = $('#sheetDelete'), sheetCancel = $('#sheetCancel');

  function openActionSheet(id) {
    var n = store.notes[id];
    if (!n) return;
    sheetTitle.textContent = n.title || '无标题笔记';
    sheetPin.textContent = n.pinned ? '取消置顶' : '置顶';
    sheetMask.hidden = false;
    sheetMask._id = id;
  }
  function closeSheet() { sheetMask.hidden = true; }
  sheetCancel.addEventListener('click', closeSheet);
  sheetMask.addEventListener('click', function (e) { if (e.target === sheetMask) closeSheet(); });

  sheetPin.addEventListener('click', function () {
    var id = sheetMask._id, n = store.notes[id];
    if (!n) return closeSheet();
    n.pinned = !n.pinned;
    persist();
    closeSheet();
    renderList();
    toast(n.pinned ? '已置顶' : '已取消置顶');
  });

  sheetExport.addEventListener('click', function () {
    var id = sheetMask._id;
    closeSheet();
    openMoreOnEnter = true;
    location.hash = '#/edit/' + id;
  });

  sheetDelete.addEventListener('click', function () {
    var id = sheetMask._id;
    closeSheet();
    confirmDialog('确认删除这篇笔记？', '删除后无法恢复', function () {
      delete store.notes[id];
      clearDraft(id);
      persist();
      renderList();
      toast('已删除');
    });
  });

  /* ============================================================
   * 确认弹窗
   * ============================================================ */
  var confirmMask = $('#confirmMask'),
      confirmTitle = $('#confirmTitle'), confirmDesc = $('#confirmDesc'),
      confirmCancel = $('#confirmCancel'), confirmOk = $('#confirmOk');
  function confirmDialog(title, desc, onOk) {
    confirmTitle.textContent = title;
    confirmDesc.textContent = desc;
    confirmMask.hidden = false;
    confirmOk.onclick = function () {
      confirmMask.hidden = true;
      if (typeof onOk === 'function') onOk();
    };
  }
  confirmCancel.addEventListener('click', function () { confirmMask.hidden = true; });
  confirmMask.addEventListener('click', function (e) { if (e.target === confirmMask) confirmMask.hidden = true; });

  /* ============================================================
   * 编辑器
   * ============================================================ */
  var currentId = null, dirty = false;
  var saveTimer = null, draftTimer = null;
  var openMoreOnEnter = false;

  function normalizeEmpty(el) {
    if (el.innerHTML.trim() === '<br>' || el.innerHTML.trim() === '') el.innerHTML = '';
  }

  function markDirty() {
    dirty = true;
    saveStatus.textContent = '保存中…';
    saveStatus.classList.add('saving');

    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      if (!currentId) return;
      saveDraft(currentId, {
        title: noteTitleEl.innerText.trim(),
        html: noteBodyEl.innerHTML
      });
    }, 200);

    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 700);
  }

  function flushSave() {
    if (!currentId || !dirty) return;
    var n = store.notes[currentId];
    if (!n) return;
    normalizeEmpty(noteTitleEl);
    normalizeEmpty(noteBodyEl);
    n.title = noteTitleEl.innerText.trim();
    n.html = noteBodyEl.innerHTML;
    n.text = plainText(n.html);
    n.updatedAt = Date.now();
    persist();
    dirty = false;
    clearDraft(currentId);
    var d = new Date();
    saveStatus.textContent = '已保存 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    saveStatus.classList.remove('saving');
  }

  noteTitleEl.addEventListener('input', markDirty);
  noteBodyEl.addEventListener('input', markDirty);

  /* 回车在标题中跳到正文 */
  noteTitleEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      noteBodyEl.focus();
      document.execCommand('insertParagraph');
    }
  });

  function openEditor(id) {
    currentId = id;
    var n = store.notes[id];
    if (!n) { location.hash = '#/list'; return; }
    pageList.hidden = true;
    pageEditor.hidden = false;

    noteTitleEl.textContent = n.title || '';
    noteBodyEl.innerHTML = n.html || '';
    dirty = false;
    saveStatus.classList.remove('saving');
    saveStatus.textContent = '已保存';

    /* 草稿恢复提示 */
    var draft = loadDraft(id);
    if (draft && (draft.title || draft.html) &&
        (draft.title !== (n.title || '') || draft.html !== (n.html || ''))) {
      recoverBanner.hidden = false;
    } else {
      recoverBanner.hidden = true;
    }

    if (openMoreOnEnter) {
      openMoreOnEnter = false;
      setTimeout(openMoreMenu, 350);
    }
    setTimeout(function () { noteTitleEl.focus(); }, 50);
  }

  $('#btnRecover').addEventListener('click', function () {
    var draft = loadDraft(currentId);
    if (draft) {
      noteTitleEl.textContent = draft.title || '';
      noteBodyEl.innerHTML = draft.html || '';
      markDirty();
      flushSave();
    }
    recoverBanner.hidden = true;
    toast('已恢复上次内容');
  });
  $('#btnDiscard').addEventListener('click', function () {
    clearDraft(currentId);
    recoverBanner.hidden = true;
  });

  /* 返回：先保存，清理空白新笔记 */
  $('#btnBack').addEventListener('click', function () {
    flushSave();
    if (currentId) {
      var n = store.notes[currentId];
      if (n && !n.title && !plainText(n.html) && !n.text) {
        delete store.notes[currentId];
        clearDraft(currentId);
        persist();
      }
    }
    currentId = null;
    location.hash = '#/list';
  });

  /* ---------------- 富文本工具条 ---------------- */
  function exec(cmd, value) {
    noteBodyEl.focus();
    document.execCommand(cmd, false, value);
    markDirty();
    normalizeEmpty(noteBodyEl);
  }
  function toggleBlock(tag) {
    noteBodyEl.focus();
    var sel = window.getSelection();
    var block = sel && sel.anchorNode ? sel.anchorNode.parentNode : null;
    var already = false;
    while (block && block !== noteBodyEl) {
      if (block.tagName && block.tagName.toLowerCase() === tag) { already = true; break; }
      block = block.parentNode;
    }
    document.execCommand('formatBlock', false, already ? '<p>' : '<' + tag + '>');
    markDirty();
    normalizeEmpty(noteBodyEl);
  }

  Array.prototype.forEach.call(document.querySelectorAll('.tool-btn'), function (btn) {
    btn.addEventListener('click', function () {
      var cmd = btn.dataset.cmd;
      if (cmd === 'formatBlock:h3') return toggleBlock('h3');
      if (cmd === 'formatBlock:blockquote') return toggleBlock('blockquote');
      if (cmd === 'hilite') {
        noteBodyEl.focus();
        var ok = document.execCommand('hiliteColor', false, 'rgb(255, 243, 176)');
        if (!ok) document.execCommand('backColor', false, 'rgb(255, 243, 176)');
        markDirty();
        normalizeEmpty(noteBodyEl);
        return;
      }
      if (cmd === 'insertImage') { $('#imageInput').click(); return; }
      exec(cmd);
    });
  });

  /* ---------------- 插入图片（转 dataURL 内嵌，保证本地存储可持久化） ---------------- */
  $('#imageInput').addEventListener('change', function () {
    var file = this.files && this.files[0];
    this.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('图片不能超过 5MB'); return; }
    var reader = new FileReader();
    reader.onload = function (e) {
      noteBodyEl.focus();
      document.execCommand('insertImage', false, e.target.result);
      markDirty();
    };
    reader.readAsDataURL(file);
  });

  /* ============================================================
   * 更多菜单：复制 / 导出图片 / 打印 / 分享 / 删除
   * ============================================================ */
  var moreMask = $('#moreMask'), moreSheetTitle = $('#moreSheetTitle');
  function openMoreMenu() {
    if (!currentId) return;
    var n = store.notes[currentId];
    moreSheetTitle.textContent = n.title || '无标题笔记';
    moreMask.hidden = false;
  }
  function closeMore() { moreMask.hidden = true; }
  $('#btnMore').addEventListener('click', openMoreMenu);
  $('#moreCancel').addEventListener('click', closeMore);
  moreMask.addEventListener('click', function (e) { if (e.target === moreMask) closeMore(); });

  function fallbackCopy(text, okMsg) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast(okMsg || '已复制全文');
    } catch (e) {
      toast('复制失败，请手动选择文本');
    }
    document.body.removeChild(ta);
  }
  function copyText(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast(okMsg || '已复制全文');
      }).catch(function () { fallbackCopy(text, okMsg); });
    } else {
      fallbackCopy(text, okMsg);
    }
  }

  $('#moreCopy').addEventListener('click', function () {
    closeMore();
    flushSave();
    var n = store.notes[currentId];
    if (!n) return;
    copyText((n.title ? n.title + '\n\n' : '') + (n.text || ''));
  });

  $('#moreImage').addEventListener('click', function () {
    closeMore();
    flushSave();
    exportImage(store.notes[currentId]);
  });

  $('#morePrint').addEventListener('click', function () {
    closeMore();
    flushSave();
    setTimeout(function () { window.print(); }, 100);
  });

  $('#moreShare').addEventListener('click', function () {
    closeMore();
    flushSave();
    var n = store.notes[currentId];
    if (!n) return;
    var text = (n.title ? n.title + '\n\n' : '') + (n.text || '');
    if (navigator.share) {
      navigator.share({ title: n.title || '小笔记', text: text }).catch(function () {});
    } else {
      copyText(text, '当前环境不支持系统分享，已复制全文');
    }
  });

  $('#moreDelete').addEventListener('click', function () {
    closeMore();
    var id = currentId;
    confirmDialog('确认删除这篇笔记？', '删除后无法恢复', function () {
      delete store.notes[id];
      clearDraft(id);
      persist();
      currentId = null;
      location.hash = '#/list';
      toast('已删除');
    });
  });

  /* ============================================================
   * 纯 Canvas 导出 PNG（手动排版，规避 foreignObject 画布污染）
   * ============================================================ */
  function baseBodyStyle() {
    return { bold: false, italic: false, underline: false, strike: false, highlight: false, color: '#1c1f24', size: 16 };
  }
  function fontStr(st) {
    return (st.italic ? 'italic ' : '') + (st.bold ? '700 ' : '400 ') + st.size + 'px ' + FONT_FAMILY;
  }
  /* CJK 逐字、拉丁词整体、空白单独成 token，兼顾中英文换行 */
  function tokenize(text) {
    return text.match(/[A-Za-z0-9_'-]+|\s+|[^\sA-Za-z0-9_'-]/g) || [];
  }
  /* 根据元素标签计算叠加后的行内样式 */
  function styleForElement(el, base) {
    var st = Object.assign({}, base);
    var tag = el.tagName.toLowerCase();
    if (tag === 'b' || tag === 'strong') st.bold = true;
    else if (tag === 'i' || tag === 'em') st.italic = true;
    else if (tag === 'u') st.underline = true;
    else if (tag === 's' || tag === 'strike' || tag === 'del') st.strike = true;
    else if (tag === 'mark') st.highlight = true;
    else if (tag === 'a') st.color = '#2f7cf6';
    /* hiliteColor 可能落在任意标签的内联样式上（如 b/span），不限标签统一识别 */
    if (/background-color|background:/.test(el.getAttribute('style') || '')) st.highlight = true;
    return st;
  }
  /* 处理单个节点：文本直接成 run，元素先叠加自身标签样式再向下递归 */
  function collectNode(node, baseStyle, out) {
    if (node.nodeType === 3) {
      if (node.textContent) out.push({ text: node.textContent, style: Object.assign({}, baseStyle) });
      return;
    }
    if (node.nodeType !== 1) return;
    var st = styleForElement(node, baseStyle);
    if (node.tagName.toLowerCase() === 'br') { out.push({ text: '\n', style: st }); return; }
    collectRuns(node, st, out);
  }
  /* 递归收集行内 run 及其样式 */
  function collectRuns(node, baseStyle, out) {
    Array.prototype.forEach.call(node.childNodes, function (child) {
      collectNode(child, baseStyle, out);
    });
  }
  /* 把 DOM 转成块级描述 */
  function buildBlocks(container) {
    var blocks = [];
    function walkList(listEl, depth) {
      var ordered = listEl.tagName.toLowerCase() === 'ol';
      var idx = 0;
      Array.prototype.forEach.call(listEl.children, function (li) {
        if (li.tagName.toLowerCase() !== 'li') return;
        idx++;
        var runs = [];
        Array.prototype.forEach.call(li.childNodes, function (ch) {
          if (ch.nodeType === 1 && /^(ul|ol)$/.test(ch.tagName.toLowerCase())) return;
          collectNode(ch, baseBodyStyle(), runs);
        });
        blocks.push({ kind: 'text', runs: runs, depth: depth, marker: ordered ? idx + '.' : '•', quote: false, size: 16, spaceAfter: 6 });
        Array.prototype.forEach.call(li.children, function (ch) {
          if (ch.nodeType === 1 && /^(ul|ol)$/.test(ch.tagName.toLowerCase())) walkList(ch, depth + 1);
        });
      });
    }
    Array.prototype.forEach.call(container.childNodes, function (node) {
      if (node.nodeType === 3) {
        if (node.textContent.trim()) {
          blocks.push({ kind: 'text', runs: [{ text: node.textContent, style: baseBodyStyle() }], depth: 0, marker: null, quote: false, size: 16, spaceAfter: 8 });
        }
      } else if (node.nodeType === 1) {
        var tag = node.tagName.toLowerCase();
        if (tag === 'img') {
          blocks.push({ kind: 'img', el: node, spaceAfter: 8 });
        } else if (tag === 'ul' || tag === 'ol') {
          walkList(node, 0);
        } else if (tag === 'blockquote') {
          var qr = [];
          collectRuns(node, Object.assign(baseBodyStyle(), { color: '#5b6270' }), qr);
          blocks.push({ kind: 'text', runs: qr, depth: 0, marker: null, quote: true, size: 16, spaceAfter: 8 });
        } else if (tag === 'h3') {
          var hr = [];
          collectRuns(node, Object.assign(baseBodyStyle(), { bold: true, size: 18 }), hr);
          blocks.push({ kind: 'text', runs: hr, depth: 0, marker: null, quote: false, size: 18, bold: true, spaceBefore: 10, spaceAfter: 6 });
        } else {
          var pr = [];
          collectNode(node, baseBodyStyle(), pr);
          if (pr.length) blocks.push({ kind: 'text', runs: pr, depth: 0, marker: null, quote: false, size: 16, spaceAfter: 8 });
        }
      }
    });
    return blocks;
  }
  /* 按宽度把一个块的 runs 折成多行 */
  function wrapBlock(ctx, block, contentW) {
    var lines = [], cur = { runs: [], width: 0 };
    var lineH = (block.size || 16) + 12;
    block.runs.forEach(function (run) {
      ctx.font = fontStr(run.style);
      tokenize(run.text).forEach(function (tok) {
        if (tok === '\n') { lines.push(cur); cur = { runs: [], width: 0 }; return; }
        var w = ctx.measureText(tok).width;
        if (/^\s+$/.test(tok)) {
          if (cur.width > 0) { cur.runs.push({ text: tok, style: run.style, w: w }); cur.width += w; }
          return;
        }
        if (cur.width + w > contentW && cur.runs.length) {
          lines.push(cur); cur = { runs: [], width: 0 };
        }
        cur.runs.push({ text: tok, style: run.style, w: w });
        cur.width += w;
      });
    });
    if (cur.runs.length) lines.push(cur);
    if (!lines.length) lines.push({ runs: [], width: 0 });
    lines.forEach(function (l) { l.lineH = lineH; });
    return lines;
  }

  function exportImage(n) {
    if (!n) return;
    var container = document.createElement('div');
    container.innerHTML = n.html || '';
    var imgEls = Array.prototype.slice.call(container.querySelectorAll('img'));

    Promise.all(imgEls.map(function (im) {
      return new Promise(function (resolve) {
        var im2 = new Image();
        im2.onload = function () { im._loaded = im2; resolve(); };
        im2.onerror = function () { resolve(); };
        im2.src = im.src;
      });
    })).then(function () {
      var canvas = document.createElement('canvas');
      var ctx = canvas.getContext('2d');
      var contentW = EXPORT_W - EXPORT_PAD * 2;

      /* 标题折行 */
      var titleStyle = { bold: true, italic: false, underline: false, strike: false, highlight: false, color: '#1c1f24', size: 22 };
      var titleBlock = { runs: [{ text: n.title || '无标题笔记', style: titleStyle }], size: 22 };
      var titleLines = wrapBlock(ctx, titleBlock, contentW);
      titleLines.forEach(function (l) { l.lineH = 31; });

      var blocks = buildBlocks(container);
      if (!blocks.length) {
        blocks = [{ kind: 'text', runs: [{ text: '暂无内容', style: Object.assign(baseBodyStyle(), { color: '#9aa1ad' }) }], depth: 0, marker: null, quote: false, size: 16, spaceAfter: 8 }];
      }

      /* 布局：计算每块高度与总行高 */
      var y = 28;
      var layout = [];
      y += titleLines.length * 31 + 16;
      blocks.forEach(function (b) {
        if (b.spaceBefore) y += b.spaceBefore;
        if (b.kind === 'img') {
          var im = b.el._loaded;
          if (im) {
            var drawW = contentW;
            var drawH = drawW * im.naturalHeight / im.naturalWidth;
            b._w = drawW; b._h = drawH;
            layout.push({ block: b, y: y, h: drawH });
            y += drawH + b.spaceAfter;
          }
        } else {
          var lines = wrapBlock(ctx, b, contentW - b.depth * 22 - (b.marker ? 20 : 0) - (b.quote ? 12 : 0));
          var blockH = lines.length * lines[0].lineH + (b.quote ? 16 : 0);
          layout.push({ block: b, lines: lines, y: y, h: blockH });
          y += blockH + b.spaceAfter;
        }
      });
      var footerTop = y + 14;
      var totalH = footerTop + 34;

      /* 渲染 */
      canvas.width = EXPORT_W * EXPORT_SCALE;
      canvas.height = totalH * EXPORT_SCALE;
      ctx.scale(EXPORT_SCALE, EXPORT_SCALE);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, EXPORT_W, totalH);
      ctx.textBaseline = 'alphabetic';

      /* 标题 */
      var ty = 28;
      titleLines.forEach(function (line) {
        ty += line.lineH;
        drawRuns(ctx, line.runs, EXPORT_PAD, ty, titleStyle);
      });

      /* 正文 */
      layout.forEach(function (item) {
        var b = item.block;
        if (b.kind === 'img') {
          var im = b.el._loaded;
          if (im) {
            roundRectImage(ctx, im, EXPORT_PAD, item.y, b._w, b._h, 10);
          }
          return;
        }
        var xText = EXPORT_PAD + b.depth * 22 + (b.marker ? 20 : 0) + (b.quote ? 12 : 0);
        var cy = item.y;
        if (b.quote) {
          cy += 8;
          ctx.fillStyle = '#eaf1fe';
          ctx.fillRect(EXPORT_PAD, item.y, contentW, item.h);
          ctx.fillStyle = '#2f7cf6';
          ctx.fillRect(EXPORT_PAD, item.y, 3, item.h);
        }
        if (b.marker) {
          ctx.font = fontStr({ bold: false, italic: false, size: 16 });
          ctx.fillStyle = '#5b6270';
          ctx.textAlign = 'right';
          ctx.fillText(b.marker, EXPORT_PAD + b.depth * 22 + 14, cy + item.lines[0].lineH - 7);
          ctx.textAlign = 'left';
        }
        item.lines.forEach(function (line) {
          cy += line.lineH;
          drawRuns(ctx, line.runs, xText, cy, Object.assign(baseBodyStyle(), { size: b.size || 16, bold: !!b.bold }));
        });
      });

      /* 页脚 */
      ctx.strokeStyle = '#eceef2';
      ctx.beginPath();
      ctx.moveTo(EXPORT_PAD, footerTop);
      ctx.lineTo(EXPORT_W - EXPORT_PAD, footerTop);
      ctx.stroke();
      ctx.font = '400 12px ' + FONT_FAMILY;
      ctx.fillStyle = '#9aa1ad';
      ctx.textAlign = 'right';
      ctx.fillText('小笔记 · ' + fullTime(n.updatedAt), EXPORT_W - EXPORT_PAD, footerTop + 20);
      ctx.textAlign = 'left';

      try {
        canvas.toBlob(function (pngBlob) {
          if (!pngBlob) return toast('导出失败，请改用打印/PDF');
          var a = document.createElement('a');
          a.href = URL.createObjectURL(pngBlob);
          a.download = (n.title || '小笔记') + '.png';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
          toast('图片已保存');
        }, 'image/png');
      } catch (e) {
        console.error('exportImage toBlob failed:', e);
        toast('导出失败，请改用打印/PDF');
      }
    }).catch(function (err) {
      console.error('exportImage failed:', err);
      toast('导出失败，请改用打印/PDF');
    });
  }

  /* 绘制一行 runs，处理高亮、下划线、删除线 */
  function drawRuns(ctx, runs, x, baselineY, fallback) {
    var xCursor = x;
    runs.forEach(function (r) {
      var st = r.style || fallback;
      ctx.font = fontStr(st);
      ctx.fillStyle = st.color || '#1c1f24';
      if (st.highlight) {
        var hH = st.size + 7;
        ctx.fillStyle = '#fff3b0';
        roundRect(ctx, xCursor - 1, baselineY - st.size - 3, r.w + 2, hH, 3);
        ctx.fill();
        ctx.fillStyle = st.color || '#1c1f24';
      }
      ctx.fillText(r.text, xCursor, baselineY);
      if (st.underline) {
        ctx.strokeStyle = st.color || '#1c1f24';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(xCursor, baselineY + 3);
        ctx.lineTo(xCursor + r.w, baselineY + 3);
        ctx.stroke();
      }
      if (st.strike) {
        ctx.strokeStyle = st.color || '#1c1f24';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(xCursor, baselineY - st.size / 2 + 2);
        ctx.lineTo(xCursor + r.w, baselineY - st.size / 2 + 2);
        ctx.stroke();
      }
      xCursor += r.w;
    });
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function roundRectImage(ctx, img, x, y, w, h, r) {
    ctx.save();
    roundRect(ctx, x, y, w, h, r);
    ctx.clip();
    ctx.drawImage(img, x, y, w, h);
    ctx.restore();
  }

  /* ============================================================
   * 首次启动写入示例笔记
   * ============================================================ */
  function seed() {
    if (localStorage.getItem(SEED_KEY)) return;
    if (Object.keys(store.notes).length) { localStorage.setItem(SEED_KEY, '1'); return; }
    var now = Date.now();

    var welcomeId = genId();
    store.notes[welcomeId] = {
      id: welcomeId,
      title: '欢迎使用小笔记',
      html:
        '<p>这是一个开箱即用的移动端笔记应用，你的所有数据都保存在本机浏览器中，无需联网。</p>' +
        '<h3>你可以这样使用</h3>' +
        '<ul>' +
          '<li>点击右下角 <b>+</b> 新建笔记，输入会<b>自动保存</b></li>' +
          '<li>在列表中<b>长按笔记卡片</b>，可以置顶、导出或删除</li>' +
          '<li>编辑时使用底部工具条：加粗、列表、引用、<mark>高亮</mark>、插入图片</li>' +
          '<li>点击右上角菜单，可复制全文、保存为图片或打印成 PDF</li>' +
        '</ul>' +
        '<blockquote>小提示：顶部搜索框可以按标题和正文快速查找笔记。</blockquote>',
      text: '',
      pinned: true,
      createdAt: now - 1000,
      updatedAt: now - 1000
    };
    store.notes[welcomeId].text = plainText(store.notes[welcomeId].html);

    var demoId = genId();
    store.notes[demoId] = {
      id: demoId,
      title: '测试笔记',
      html: '<p>普通文字 <b>加粗内容</b> <span style="background-color: rgb(255, 243, 176);">高亮内容</span></p>',
      text: '',
      pinned: false,
      createdAt: now - 2000,
      updatedAt: now - 2000
    };
    store.notes[demoId].text = plainText(store.notes[demoId].html);

    persist();
    localStorage.setItem(SEED_KEY, '1');
  }

  /* ============================================================
   * 路由与初始化
   * ============================================================ */
  function route() {
    var hash = location.hash || '';
    var m = hash.match(/^#\/edit\/(.+)$/);
    if (m) {
      openEditor(m[1]);
    } else {
      currentId = null;
      pageEditor.hidden = true;
      pageList.hidden = false;
      renderList();
    }
  }
  window.addEventListener('hashchange', route);

  seed();
  if (!location.hash) location.hash = '#/list';
  route();
})();
