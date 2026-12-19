// 看板交互：复制地址、姓名查询（首页默认）、memo 看板（搜索/排序）、交易总表（筛选/搜索/memo 展开）
(function () {
  var D = window.DASH_DATA;
  var ADDR = D.meta.address;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtAmt(n) {
    return Number(n).toLocaleString('en-US', { maximumFractionDigits: 6 });
  }
  function fmtClaim(n) {
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function shortAddr(a) { return a.slice(0, 8) + '…' + a.slice(-6); }
  function shortHash(h) { return h.slice(0, 10) + '…' + h.slice(-8); }
  function txUrl(h) { return 'https://tronscan.org/#/transaction/' + h; }
  function addrUrl(a) { return 'https://tronscan.org/#/address/' + a; }

  // --- 复制地址 ---
  var copyBtn = document.getElementById('copy-addr');
  copyBtn.addEventListener('click', function () {
    function done() {
      copyBtn.textContent = '已复制 ✓';
      setTimeout(function () { copyBtn.textContent = '复制'; }, 1600);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ADDR).then(done).catch(function () { fallback(); });
    } else { fallback(); }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = ADDR; document.body.appendChild(ta);
      ta.select(); document.execCommand('copy');
      document.body.removeChild(ta); done();
    }
  });

  // --- Memo 看板 ---
  var memoRows = D.rows.filter(function (r) { return r.memo; }).map(function (r) {
    return {
      name: r.name, claim: r.claim, cp: r.cp, amt: r.amt, token: r.token,
      ts: r.ts, hash: r.hash, dir: r.dir, memo: r.memo
    };
  });
  var memoSort = 'claim';
  var memoQuery = '';

  function renderMemo() {
    var q = memoQuery.trim().toLowerCase();
    var list = memoRows.filter(function (r) {
      if (!q) return true;
      return (r.name || '').toLowerCase().indexOf(q) >= 0 ||
        r.cp.toLowerCase().indexOf(q) >= 0 ||
        r.memo.toLowerCase().indexOf(q) >= 0;
    });
    list.sort(function (a, b) {
      if (memoSort === 'claim') {
        var ca = a.claim == null ? -1 : a.claim;
        var cb = b.claim == null ? -1 : b.claim;
        return cb - ca;
      }
      return a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0;
    });
    var html = list.map(function (r, i) {
      var nameCell = r.name
        ? '<span class="name-cell">' + esc(r.name) + '</span>'
        : '<span class="badge warn">转入 memo</span>';
      var claimCell = r.claim != null
        ? '<span class="claim-val">' + fmtClaim(r.claim) + '</span>'
        : '<span class="memo-empty">—</span>';
      var cpTitle = r.dir === 'OUT' ? '接收地址' : '发送地址';
      return '<tr>' +
        '<td class="mono" style="color:var(--muted)">' + (i + 1) + '</td>' +
        '<td>' + nameCell + '</td>' +
        '<td class="num">' + claimCell + '</td>' +
        '<td class="addr-cell"><a href="' + addrUrl(r.cp) + '" target="_blank" rel="noopener" title="' + cpTitle + '：' + esc(r.cp) + '">' + esc(r.cp) + '</a></td>' +
        '<td class="num">' + fmtAmt(r.amt) + ' <span style="color:var(--muted)">' + esc(r.token) + '</span></td>' +
        '<td class="mono" style="white-space:nowrap;font-size:0.74rem">' + esc(r.ts) + '</td>' +
        '<td><a class="hash-link" href="' + txUrl(r.hash) + '" target="_blank" rel="noopener">' + shortHash(r.hash) + ' ↗</a></td>' +
        '</tr>';
    }).join('');
    document.getElementById('memo-tbody').innerHTML = html ||
      '<tr class="empty-row"><td colspan="7">无匹配记录</td></tr>';
    document.getElementById('memo-count').textContent = '显示 ' + list.length + ' / ' + memoRows.length + ' 条 memo';
  }

  document.getElementById('memo-search').addEventListener('input', function (e) {
    memoQuery = e.target.value; renderMemo();
  });
  var btnClaim = document.getElementById('memo-sort-claim');
  var btnTime = document.getElementById('memo-sort-time');
  btnClaim.addEventListener('click', function () {
    memoSort = 'claim';
    btnClaim.classList.add('active'); btnTime.classList.remove('active');
    renderMemo();
  });
  btnTime.addEventListener('click', function () {
    memoSort = 'time';
    btnTime.classList.add('active'); btnClaim.classList.remove('active');
    renderMemo();
  });

  // --- 交易总表 ---
  var txFilter = 'all';
  var txQuery = '';

  function memoCellHtml(memo) {
    if (!memo) return '<span class="memo-empty">无</span>';
    var long = memo.length > 48;
    return '<div class="memo-text' + (long ? ' clamped' : '') + '">' + esc(memo) + '</div>' +
      (long ? '<button class="memo-toggle" type="button">展开 ▾</button>' : '');
  }

  function renderTx() {
    var q = txQuery.trim().toLowerCase();
    var list = D.rows.filter(function (r) {
      if (txFilter === 'in' && r.dir !== 'IN') return false;
      if (txFilter === 'out' && r.dir !== 'OUT') return false;
      if (txFilter === 'memo' && !r.memo) return false;
      if (!q) return true;
      return r.cp.toLowerCase().indexOf(q) >= 0 ||
        r.hash.toLowerCase().indexOf(q) >= 0 ||
        (r.memo || '').toLowerCase().indexOf(q) >= 0 ||
        r.token.toLowerCase().indexOf(q) >= 0;
    });
    var html = list.map(function (r) {
      var dirBadge = r.dir === 'IN'
        ? '<span class="badge in">转入</span>'
        : '<span class="badge out">转出</span>';
      return '<tr>' +
        '<td class="mono" style="white-space:nowrap;font-size:0.74rem">' + esc(r.ts) + '</td>' +
        '<td>' + dirBadge + '</td>' +
        '<td class="addr-cell"><a href="' + addrUrl(r.cp) + '" target="_blank" rel="noopener" title="' + esc(r.cp) + '">' + esc(r.cp) + '</a></td>' +
        '<td class="num">' + fmtAmt(r.amt) + '</td>' +
        '<td><span class="badge token">' + esc(r.token) + '</span></td>' +
        '<td class="memo-cell">' + memoCellHtml(r.memo) + '</td>' +
        '<td><span class="badge ok">成功</span></td>' +
        '<td><a class="hash-link" href="' + txUrl(r.hash) + '" target="_blank" rel="noopener" title="' + esc(r.hash) + '">' + shortHash(r.hash) + ' ↗</a></td>' +
        '</tr>';
    }).join('');
    document.getElementById('tx-tbody').innerHTML = html ||
      '<tr class="empty-row"><td colspan="8">无匹配记录</td></tr>';
    document.getElementById('tx-count').textContent = '显示 ' + list.length + ' / ' + D.rows.length + ' 笔';
  }

  document.getElementById('tx-search').addEventListener('input', function (e) {
    txQuery = e.target.value; renderTx();
  });
  document.getElementById('tx-tabs').addEventListener('click', function (e) {
    var btn = e.target.closest('.tab-btn');
    if (!btn) return;
    txFilter = btn.dataset.filter;
    this.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.remove('active'); });
    btn.classList.add('active');
    renderTx();
  });
  document.getElementById('tx-tbody').addEventListener('click', function (e) {
    var btn = e.target.closest('.memo-toggle');
    if (!btn) return;
    var text = btn.parentElement.querySelector('.memo-text');
    var clamped = text.classList.toggle('clamped');
    btn.textContent = clamped ? '展开 ▾' : '收起 ▴';
  });

  // --- 姓名查询：首页默认只展示查询结果，不铺全部明细 ---
  var fullData = document.getElementById('full-data');
  var showAllBtn = document.getElementById('show-all');
  var nameInput = document.getElementById('name-search');
  var lookupResults = document.getElementById('lookup-results');
  var showAll = false;

  function setShowAll(on) {
    showAll = on;
    fullData.hidden = !on;
    showAllBtn.textContent = on ? '收起全部数据' : '显示全部数据';
    showAllBtn.classList.toggle('active', on);
    if (on) {
      nameInput.value = '';
      lookupResults.innerHTML = '';
      if (window.initDashCharts) window.initDashCharts();
      requestAnimationFrame(function () { window.dispatchEvent(new Event('resize')); });
    }
  }

  function renderLookup() {
    var q = nameInput.value.trim();
    if (!q) {
      lookupResults.innerHTML = '<p class="lookup-empty">输入姓名后，此处仅显示该姓名对应的记录；如需浏览全部明细，点击「显示全部数据」。</p>';
      return;
    }
    var hits = D.rows.filter(function (r) { return r.name && r.name.indexOf(q) >= 0; });
    if (!hits.length) {
      lookupResults.innerHTML = '<p class="lookup-empty">未找到姓名包含「' + esc(q) + '」的记录。</p>';
      return;
    }
    lookupResults.innerHTML = hits.map(function (r) {
      return '<div class="result-card">' +
        '<div class="result-head">' +
        '<span class="name-cell">' + esc(r.name) + '</span>' +
        '<span class="badge out">转出</span>' +
        '<span class="badge ok">成功</span>' +
        '<a class="hash-link" href="' + txUrl(r.hash) + '" target="_blank" rel="noopener">' + shortHash(r.hash) + ' ↗</a>' +
        '</div>' +
        '<div class="result-grid">' +
        '<div><span class="r-label">确权资产（memo）</span><span class="r-value claim-val">' + fmtClaim(r.claim) + '</span></div>' +
        '<div><span class="r-label">实际转账</span><span class="r-value">' + fmtAmt(r.amt) + ' ' + esc(r.token) + '</span></div>' +
        '<div><span class="r-label">时间（UTC+8）</span><span class="r-value">' + esc(r.ts) + '</span></div>' +
        '<div><span class="r-label">接收地址</span><span class="r-value">' + esc(r.cp) + '</span></div>' +
        '</div>' +
        '<span class="r-label">Memo 原文</span>' +
        '<div class="result-memo">' + esc(r.memo) + '</div>' +
        '</div>';
    }).join('');
  }

  nameInput.addEventListener('input', function () {
    if (showAll) setShowAll(false);
    renderLookup();
  });
  showAllBtn.addEventListener('click', function () { setShowAll(!showAll); });

  renderMemo();
  renderTx();
  renderLookup();
})();
