/* 小笔记 — 零依赖本地笔记应用 */
(function () {
  'use strict';

  /* ============ 常量 ============ */
  var STORE_KEY = 'qb_note_app_v1';
  var SEED_KEY = 'qb_note_seeded_v1';
  var DRAFT_PREFIX = 'qb_note_draft_';
  var EXPORT_W = 375;
  var EXPORT_PAD = 24;
  var EXPORT_SCALE = 2;
  var HL_RGB = 'rgb(255, 243, 176)';
  var HL_HEX = '#fff3b0';
  var BAR_BLUE = '#2f7cf6';
  var SOFT_BLUE = '#eaf1fe';
  var FONT_FAMILY = '-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';

  /* ============ 工具函数 ============ */
  function $(id) { return document.getElementById(id); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function plainText(html) {
    var d = document.createElement('div');
    d.innerHTML = html || '';
    var t = d.innerText || d.textContent || '';
    /* 移除零宽空格（U+200B），用 fromCharCode 避免源码中的不可见字符 */
    t = t.split(String.fromCharCode(8203)).join('');
    return t.replace(/\n{3,}/g, '\n\n').trim();
  }
  function deriveTitle(text) {
    var lines = (text || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    return (lines[0] || '无标题笔记').slice(0, 20);
  }

  /* ============ 存储 ============ */
  function loadStore() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && s.notes) return s;
    } catch (e) {}
    return { notes: {} };
  }
  var store = loadStore();
  function persist() { localStorage.setItem(STORE_KEY, JSON.stringify(store)); }

  function seedNotes() {
    if (localStorage.getItem(SEED_KEY)) return;
    var now = Date.now();
    var n1 = {
      id: uid(),
      title: '欢迎使用小笔记',
      pinned: true,
      createdAt: now - 2000,
      updatedAt: now - 2000,
      html: '<h3>欢迎使用小笔记</h3>' +
        '<p>这是一款轻量的<b>富文本笔记</b>应用，所有数据保存在本地浏览器中，无需联网。</p>' +
        '<p>你可以用 <mark>高亮标记</mark> 标出重点内容，主要功能包括：</p>' +
        '<ul><li>编辑自动保存，无需担心内容丢失</li><li>支持置顶、搜索、分享与复制</li><li>可将笔记导出为精美图片</li></ul>' +
        '<blockquote>提示：在列表页长按笔记卡片，可以唤出更多操作。</blockquote>',
      text: ''
    };
    n1.text = plainText(n1.html);
    var n2 = {
      id: uid(),
      title: '测试笔记',
      pinned: false,
      createdAt: now - 1000,
      updatedAt: now - 1000,
      html: '<p>这是一条用于验证样式的<b>测试笔记</b>。</p>' +
        '<p>高亮文字：<span style="background-color: rgb(255, 243, 176);">黄色荧光笔效果</span></p>',
      text: ''
    };
    n2.text = plainText(n2.html);
    store.notes[n1.id] = n1;
    store.notes[n2.id] = n2;
    localStorage.setItem(SEED_KEY, '1');
    persist();
  }

  /* ============ Toast / 弹窗 / 遮罩 ============ */
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 1800);
  }
  function hideMasks() {
    ['sheetMask', 'moreMask', 'confirmMask'].forEach(function (id) { $(id).hidden = true; });
  }
  var confirmCb = null;
  function askConfirm(text, cb) {
    $('confirmText').textContent = text;
    confirmCb = cb;
    $('confirmMask').hidden = false;
  }

  /* ============ 路由与页面 ============ */
  var currentId = null;
  function switchPage(name) {
    $('pageList').classList.toggle('active', name === 'list');
    $('pageEditor').classList.toggle('active', name === 'editor');
  }
  function route() {
    var h = location.hash || '';
    if (h.indexOf('#/edit/') === 0) {
      openEditor(h.slice('#/edit/'.length));
    } else {
      currentId = null;
      switchPage('list');
      renderList($('searchInput').value);
    }
  }
  window.addEventListener('hashchange', route);

  /* ============ 列表页 ============ */
  function sortedNotes(kw) {
    var arr = Object.keys(store.notes).map(function (k) { return store.notes[k]; });
    arr.sort(function (a, b) {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
    if (kw) {
      kw = kw.toLowerCase();
      arr = arr.filter(function (n) {
        return (n.title + ' ' + n.text).toLowerCase().indexOf(kw) >= 0;
      });
    }
    return arr;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function renderList(kw) {
    var arr = sortedNotes(kw);
    var html = '';
    arr.forEach(function (n) {
      var snippet = (n.text || '').replace(/\n+/g, ' ').slice(0, 80);
      html += '<div class="note-card" data-id="' + n.id + '">' +
        (n.pinned ? '<span class="pin-flag">📌 置顶</span>' : '') +
        '<div class="card-title">' + esc(n.title) + '</div>' +
        '<div class="card-snippet">' + esc(snippet) + '</div>' +
        '<div class="card-meta">' +
        (n.pinned ? '<span class="pin-badge">置顶</span>' : '') +
        '<span>' + fmtTime(n.updatedAt) + '</span></div></div>';
    });
    $('noteList').innerHTML = html;
    $('emptyState').hidden = arr.length > 0;
  }

  $('searchInput').addEventListener('input', function () {
    renderList(this.value);
  });
  $('btnAdd').addEventListener('click', function () {
    var now = Date.now();
    var note = {
      id: uid(), title: '', html: '', text: '', pinned: false,
      createdAt: now, updatedAt: now
    };
    store.notes[note.id] = note;
    persist();
    location.hash = '#/edit/' + note.id;
  });

  /* ---- 长按 ---- */
  var lpTimer = null, lpStart = null, lpId = null, suppressClick = false;
  $('noteList').addEventListener('pointerdown', function (e) {
    var card = e.target.closest('.note-card');
    if (!card) return;
    lpId = card.getAttribute('data-id');
    lpStart = { x: e.clientX, y: e.clientY };
    lpTimer = setTimeout(function () {
      lpTimer = null;
      if (navigator.vibrate) navigator.vibrate(15);
      suppressClick = true;
      setTimeout(function () { suppressClick = false; }, 350);
      openSheet(lpId);
    }, 480);
  });
  $('noteList').addEventListener('pointermove', function (e) {
    if (lpTimer && lpStart &&
      (Math.abs(e.clientX - lpStart.x) > 10 || Math.abs(e.clientY - lpStart.y) > 10)) {
      clearTimeout(lpTimer);
      lpTimer = null;
    }
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
    $('noteList').addEventListener(ev, function () {
      if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
    });
  });
  $('noteList').addEventListener('click', function (e) {
    var card = e.target.closest('.note-card');
    if (!card || suppressClick) return;
    location.hash = '#/edit/' + card.getAttribute('data-id');
  });

  /* ============ 长按操作面板 ============ */
  var sheetNoteId = null;
  function openSheet(id) {
    var n = store.notes[id];
    if (!n) return;
    sheetNoteId = id;
    $('sheetTitle').textContent = n.title;
    $('sheetPin').textContent = n.pinned ? '取消置顶' : '置顶';
    $('sheetMask').hidden = false;
  }
  $('sheetCancel').addEventListener('click', hideMasks);
  $('sheetMask').addEventListener('click', function (e) {
    if (e.target === this) hideMasks();
  });
  $('sheetPin').addEventListener('click', function () {
    var n = store.notes[sheetNoteId];
    if (!n) return;
    n.pinned = !n.pinned;
    n.updatedAt = Date.now();
    persist();
    hideMasks();
    renderList($('searchInput').value);
    toast(n.pinned ? '已置顶' : '已取消置顶');
  });
  $('sheetShare').addEventListener('click', function () {
    hideMasks();
    shareNote(store.notes[sheetNoteId]);
  });
  $('sheetExport').addEventListener('click', function () {
    hideMasks();
    doExport(store.notes[sheetNoteId]);
  });
  $('sheetCopy').addEventListener('click', function () {
    hideMasks();
    copyText((store.notes[sheetNoteId] || {}).text || '');
  });
  $('sheetDelete').addEventListener('click', function () {
    var id = sheetNoteId;
    hideMasks();
    askConfirm('确定删除这条笔记吗？', function () {
      delete store.notes[id];
      localStorage.removeItem(DRAFT_PREFIX + id);
      persist();
      renderList($('searchInput').value);
      toast('已删除');
    });
  });

  /* ============ 更多菜单 ============ */
  function openMore(mode) {
    var editorMode = mode === 'editor';
    $('moreExport').hidden = editorMode;
    $('moreClear').hidden = editorMode;
    $('moreShare').hidden = !editorMode;
    $('moreImg').hidden = !editorMode;
    $('moreCopy').hidden = !editorMode;
    $('moreMask').hidden = false;
  }
  $('btnMore').addEventListener('click', function () { openMore('list'); });
  $('btnEditorMore').addEventListener('click', function () { openMore('editor'); });
  $('moreCancel').addEventListener('click', hideMasks);
  $('moreMask').addEventListener('click', function (e) {
    if (e.target === this) hideMasks();
  });
  $('moreExport').addEventListener('click', function () {
    hideMasks();
    var blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' });
    downloadBlob(blob, '小笔记备份-' + fmtTime(Date.now()).replace(/[\s:]/g, '-') + '.json');
    toast('备份已导出');
  });
  $('moreClear').addEventListener('click', function () {
    hideMasks();
    askConfirm('确定清空全部笔记吗？此操作不可恢复。', function () {
      store.notes = {};
      persist();
      renderList('');
      toast('已清空');
    });
  });
  $('moreShare').addEventListener('click', function () {
    hideMasks();
    shareNote(store.notes[currentId]);
  });
  $('moreImg').addEventListener('click', function () {
    hideMasks();
    doExport(store.notes[currentId]);
  });
  $('moreCopy').addEventListener('click', function () {
    hideMasks();
    copyText((store.notes[currentId] || {}).text || '');
  });

  /* ============ 确认弹窗 ============ */
  $('confirmCancel').addEventListener('click', function () {
    confirmCb = null;
    hideMasks();
  });
  $('confirmOk').addEventListener('click', function () {
    var cb = confirmCb;
    confirmCb = null;
    hideMasks();
    if (cb) cb();
  });
  $('confirmMask').addEventListener('click', function (e) {
    if (e.target === this) { confirmCb = null; hideMasks(); }
  });

  /* ============ 复制 / 分享 / 下载 ============ */
  function copyText(text) {
    if (!text) { toast('内容为空'); return; }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('已复制到剪贴板'); }
      catch (e) { toast('复制失败'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast('已复制到剪贴板');
      }, fallback);
    } else {
      fallback();
    }
  }
  function shareNote(n) {
    if (!n) return;
    if (navigator.share) {
      navigator.share({ title: n.title, text: n.text }).catch(function () {});
    } else {
      copyText(n.text);
    }
  }
  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
  }

  /* ============ 编辑器 ============ */
  var saveTimer = null, draftTimer = null;
  var editor = $('editor');

  function openEditor(id) {
    var note = store.notes[id];
    if (!note) { location.hash = '#/list'; return; }
    currentId = id;
    var draft = null;
    try { draft = JSON.parse(localStorage.getItem(DRAFT_PREFIX + id)); } catch (e) {}
    editor.innerHTML = (draft && typeof draft.html === 'string') ? draft.html : note.html;
    if (draft) toast('已恢复未保存的草稿');
    $('saveStatus').textContent = '已保存';
    switchPage('editor');
    setTimeout(function () { editor.focus(); }, 60);
  }
  function saveNote() {
    var note = store.notes[currentId];
    if (!note) return;
    var html = editor.innerHTML;
    var text = plainText(html);
    note.html = html;
    note.text = text;
    note.title = deriveTitle(text);
    note.updatedAt = Date.now();
    persist();
    localStorage.removeItem(DRAFT_PREFIX + currentId);
    $('saveStatus').textContent = '已保存';
  }
  function backToList() {
    clearTimeout(saveTimer);
    clearTimeout(draftTimer);
    var note = store.notes[currentId];
    if (note) {
      var text = plainText(editor.innerHTML);
      if (!text) {
        delete store.notes[currentId];
        localStorage.removeItem(DRAFT_PREFIX + currentId);
        persist();
      } else {
        saveNote();
      }
    }
    currentId = null;
    location.hash = '#/list';
  }
  $('btnBack').addEventListener('click', backToList);

  editor.addEventListener('input', function () {
    $('saveStatus').textContent = '保存中…';
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      if (!currentId) return;
      localStorage.setItem(DRAFT_PREFIX + currentId, JSON.stringify({ html: editor.innerHTML }));
    }, 200);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNote, 700);
  });

  /* ---- 富文本工具栏 ---- */
  function triggerInput() {
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function execCmd(cmd) {
    editor.focus();
    if (cmd === 'h3') {
      document.execCommand('formatBlock', false, 'h3');
    } else if (cmd === 'quote') {
      document.execCommand('formatBlock', false, 'blockquote');
    } else if (cmd === 'hilite') {
      var ok = false;
      try { ok = document.execCommand('hiliteColor', false, HL_RGB); } catch (e) {}
      if (!ok) {
        try { document.execCommand('backColor', false, HL_RGB); } catch (e2) {}
      }
    } else if (cmd === 'image') {
      $('imgInput').click();
      return;
    } else if (cmd === 'link') {
      var url = prompt('输入链接地址', 'https://');
      if (url) document.execCommand('createLink', false, url);
    } else {
      document.execCommand(cmd, false, null);
    }
    triggerInput();
  }
  $('toolbar').addEventListener('mousedown', function (e) {
    if (e.target.closest('button')) e.preventDefault();
  });
  $('toolbar').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-cmd]');
    if (btn) execCmd(btn.getAttribute('data-cmd'));
  });
  $('imgInput').addEventListener('change', function () {
    var file = this.files && this.files[0];
    this.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast('图片不能超过 5MB');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      editor.focus();
      document.execCommand('insertImage', false, reader.result);
      triggerInput();
    };
    reader.readAsDataURL(file);
  });

  function doExport(note) {
    if (!note) return;
    toast('正在生成图片…');
    exportNoteImage(note).then(function () {
      toast('图片已导出');
    }).catch(function () {
      toast('导出失败，请重试');
    });
  }

  /* ============ 纯 Canvas 导出 PNG ============ */
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = reject;
      im.src = src;
    });
  }
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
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
    var ir = img.naturalWidth / img.naturalHeight;
    var br = w / h;
    var dw, dh, dx, dy;
    if (ir > br) {
      dh = h; dw = h * ir; dx = x - (dw - w) / 2; dy = y;
    } else {
      dw = w; dh = w / ir; dx = x; dy = y - (dh - h) / 2;
    }
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }
  function fontStr(st) {
    return (st.i ? 'italic ' : '') + (st.b ? 'bold ' : '') + st.fs + 'px ' + FONT_FAMILY;
  }
  /* 标签无关的高亮识别：mark 标签或任意带 background 样式的标签 */
  function styleForElement(el, st) {
    var ns = { b: st.b, i: st.i, u: st.u, s: st.s, color: st.color, hl: st.hl, fs: st.fs };
    var tag = el.tagName;
    if (tag === 'B' || tag === 'STRONG' || el.style.fontWeight === 'bold' || parseInt(el.style.fontWeight, 10) >= 600) ns.b = true;
    if (tag === 'I' || tag === 'EM' || el.style.fontStyle === 'italic') ns.i = true;
    if (tag === 'U') ns.u = true;
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') ns.s = true;
    if (tag === 'MARK') ns.hl = true;
    var styleAttr = el.getAttribute('style') || '';
    if (/background-color|background:/.test(styleAttr)) ns.hl = true;
    if (el.style.color) ns.color = el.style.color;
    if (tag === 'H1' || tag === 'H2' || tag === 'H3') {
      ns.b = true;
      ns.fs = tag === 'H3' ? 18 : 20;
    }
    if (tag === 'BLOCKQUOTE') ns.color = '#333';
    return ns;
  }
  function blockBase(b) {
    if (b.type === 'h3') {
      return { b: true, i: false, u: false, s: false, color: '#1a1a1a', hl: false, fs: 18 };
    }
    return { b: false, i: false, u: false, s: false, color: '#333', hl: false, fs: 15 };
  }
  function collectRuns(el, base) {
    var runs = [];
    (function walk(node, st) {
      Array.prototype.forEach.call(node.childNodes, function (n) {
        if (n.nodeType === 3) {
          if (n.textContent) runs.push({ text: n.textContent, st: st });
        } else if (n.nodeType === 1) {
          if (n.tagName === 'BR') { runs.push({ text: '\n', st: st }); return; }
          if (n.tagName === 'IMG') { runs.push({ img: n.getAttribute('src'), st: st }); return; }
          walk(n, styleForElement(n, st));
        }
      });
    })(el, base);
    return runs;
  }
  function buildBlocks(root) {
    var blocks = [];
    Array.prototype.forEach.call(root.childNodes, function (n) {
      if (n.nodeType === 3) {
        if (n.textContent.trim()) blocks.push({ type: 'p', textNode: n });
      } else if (n.nodeType === 1) {
        var tag = n.tagName;
        if (tag === 'IMG') {
          blocks.push({ type: 'img', src: n.getAttribute('src') });
        } else if (tag === 'BLOCKQUOTE') {
          blocks.push({ type: 'quote', el: n });
        } else if (tag === 'UL' || tag === 'OL') {
          var ordered = tag === 'OL';
          var idx = 1;
          Array.prototype.forEach.call(n.children, function (li) {
            if (li.tagName === 'LI') {
              blocks.push({ type: 'li', el: li, prefix: ordered ? (idx++) + '.  ' : '•  ' });
            }
          });
        } else if (/^H[1-6]$/.test(tag)) {
          blocks.push({ type: 'h3', el: n });
        } else if (tag === 'BR') {
          /* 忽略孤立换行 */
        } else if (n.textContent.trim()) {
          blocks.push({ type: 'p', el: n });
        }
      }
    });
    return blocks;
  }
  /* CJK 逐字、拉丁词整体的换行排版 */
  function wrapRuns(runs, ctx, maxW) {
    var tokens = [];
    runs.forEach(function (r) {
      if (r.img) { tokens.push({ img: r.img, st: r.st }); return; }
      var parts = r.text.match(/[一-鿿㐀-䶿　-〿＀-￯]|[A-Za-z0-9]+|\s+|./g);
      if (!parts) return;
      parts.forEach(function (p) { tokens.push({ text: p, st: r.st }); });
    });
    var lines = [], cur = [], curW = 0;
    function flush() { if (cur.length) lines.push(cur); cur = []; curW = 0; }
    tokens.forEach(function (t) {
      if (t.img) { flush(); lines.push([t]); return; }
      if (t.text === '\n') { flush(); return; }
      ctx.font = fontStr(t.st);
      var w = ctx.measureText(t.text).width;
      if (curW + w > maxW && cur.length) flush();
      cur.push(t);
      curW += w;
    });
    flush();
    return lines;
  }
  function exportNoteImage(note) {
    return new Promise(function (resolve, reject) {
      try {
        var tmp = document.createElement('div');
        tmp.innerHTML = note.html || '';
        var blocks = buildBlocks(tmp);
        var srcMap = {};
        blocks.forEach(function (b) { if (b.src) srcMap[b.src] = 1; });
        Array.prototype.forEach.call(tmp.querySelectorAll('img'), function (im) {
          srcMap[im.getAttribute('src')] = 1;
        });
        var jobs = Object.keys(srcMap).map(function (s) {
          return loadImage(s).then(function (im) { return [s, im]; }).catch(function () { return null; });
        });
        Promise.all(jobs).then(function (pairs) {
          var imgMap = {};
          pairs.forEach(function (p) { if (p) imgMap[p[0]] = p[1]; });
          drawExport(note, blocks, imgMap, resolve, reject);
        });
      } catch (err) {
        reject(err);
      }
    });
  }
  function drawExport(note, blocks, imgMap, resolve, reject) {
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d');
    var maxW = EXPORT_W - EXPORT_PAD * 2;
    var layoutLines = [];
    var blockRange = {};
    var y = EXPORT_PAD + 26 + 20 + 16;

    blocks.forEach(function (b, bi) {
      var base = blockBase(b);
      if (b.type === 'img') {
        var im0 = imgMap[b.src];
        var ih = 120;
        if (im0) ih = Math.min(320, im0.naturalHeight * maxW / im0.naturalWidth);
        y += bi ? 10 : 4;
        blockRange[bi] = { top: y, bottom: y + ih, type: b.type };
        layoutLines.push({ img: b.src, h: ih, block: bi, y: y, quote: false });
        y += ih + 10;
        return;
      }
      var runs;
      if (b.textNode) {
        runs = [{ text: b.textNode.textContent, st: base }];
      } else if (b.type === 'li') {
        runs = [{ text: b.prefix, st: base }].concat(collectRuns(b.el, base));
      } else {
        runs = collectRuns(b.el, base);
      }
      var isQ = b.type === 'quote';
      var wrapped = wrapRuns(runs, ctx, maxW - (isQ ? 12 : 0));
      if (isQ) y += 10;
      if (bi && !isQ) y += 8;
      var start = y;
      wrapped.forEach(function (tokens) {
        var lh = 26;
        tokens.forEach(function (t) { if (t.st && t.st.fs >= 18) lh = 30; });
        layoutLines.push({ tokens: tokens, lh: lh, block: bi, y: y, quote: isQ });
        y += lh;
      });
      if (isQ) y += 10;
      blockRange[bi] = {
        top: start - (isQ ? 10 : 0),
        bottom: y - (isQ ? 10 : 0),
        type: b.type
      };
    });

    var H = Math.ceil(y + EXPORT_PAD);
    canvas.width = EXPORT_W * EXPORT_SCALE;
    canvas.height = H * EXPORT_SCALE;
    ctx.scale(EXPORT_SCALE, EXPORT_SCALE);

    /* 背景 */
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, EXPORT_W, H);

    /* 标题与日期 */
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#1a1a1a';
    ctx.font = 'bold 17px ' + FONT_FAMILY;
    ctx.fillText(note.title || '无标题笔记', EXPORT_PAD, EXPORT_PAD + 18);
    ctx.fillStyle = '#999';
    ctx.font = '12px ' + FONT_FAMILY;
    ctx.fillText(fmtTime(note.updatedAt), EXPORT_PAD, EXPORT_PAD + 40);

    /* 引用块底色与蓝条 */
    blocks.forEach(function (b, bi) {
      if (b.type !== 'quote') return;
      var r = blockRange[bi];
      ctx.fillStyle = SOFT_BLUE;
      roundRect(ctx, EXPORT_PAD, r.top - 6, maxW, r.bottom - r.top + 12, 8);
      ctx.fill();
      ctx.fillStyle = BAR_BLUE;
      roundRect(ctx, EXPORT_PAD, r.top - 6, 4, r.bottom - r.top + 12, 2);
      ctx.fill();
    });

    /* 正文 */
    layoutLines.forEach(function (line) {
      var x = EXPORT_PAD + (line.quote ? 12 : 0);
      if (line.img) {
        var im = imgMap[line.img];
        if (im) roundRectImage(ctx, im, x, line.y, maxW, line.h, 6);
        return;
      }
      var textY = line.y + line.lh - 7;
      line.tokens.forEach(function (t) {
        ctx.font = fontStr(t.st);
        var w = ctx.measureText(t.text).width;
        if (t.st.hl) {
          ctx.fillStyle = HL_HEX;
          roundRect(ctx, x - 2, line.y + 3, w + 4, line.lh - 6, 4);
          ctx.fill();
        }
        ctx.fillStyle = t.st.color || '#333';
        ctx.fillText(t.text, x, textY);
        if (t.st.u || t.st.s) {
          ctx.strokeStyle = t.st.color || '#333';
          ctx.lineWidth = 1;
          ctx.beginPath();
          var ly = t.st.u ? textY + 2 : line.y + line.lh / 2;
          ctx.moveTo(x, ly);
          ctx.lineTo(x + w, ly);
          ctx.stroke();
        }
        x += w;
      });
    });

    canvas.toBlob(function (blob) {
      if (!blob) { reject(new Error('toBlob failed')); return; }
      downloadBlob(blob, (note.title || '笔记') + '.png');
      resolve(blob);
    }, 'image/png');
  }

  /* ============ 启动 ============ */
  seedNotes();
  if (!location.hash) location.hash = '#/list';
  route();
})();
