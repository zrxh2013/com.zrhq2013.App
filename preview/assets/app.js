// 看板交互：统计动态填充、复制地址、姓名查询（首页默认）、memo 看板、交易总表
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
  function setText(id, t) {
    var el = document.getElementById(id);
    if (el) el.textContent = t;
  }
  function spanText(a, b) {
    var ms = new Date(b.replace(' ', 'T') + '+08:00') - new Date(a.replace(' ', 'T') + '+08:00');
    var mins = Math.round(ms / 60000);
    var d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d > 0) return d + ' 天 ' + h + ' 小时';
    if (h > 0) return h + ' 小时 ' + m + ' 分钟';
    return m + ' 分钟';
  }

  // --- 统计数字全部由链上数据动态填充 ---
  function fillStats() {
    var m = D.meta, rows = D.rows;
    var outs = rows.filter(function (r) { return r.dir === 'OUT'; });
    var outMemo = outs.filter(function (r) { return r.memo; }).length;
    var receivers = {};
    outs.forEach(function (r) { receivers[r.cp] = 1; });
    var ok = rows.filter(function (r) { return r.ret === 'SUCCESS'; }).length;
    var stdRe = /^确权提存平台激活地址转账，姓名：[^，]+，确权资产：[\d.]+，已广播到账，请尽快前往提存平台办理提存交接手续$/;
    var std = rows.filter(function (r) { return r.memo && stdRe.test(r.memo); }).length;

    setText('b-query', m.queryTime);
    setText('b-created', m.created
      ? '地址创建于 ' + m.created.slice(0, 16) + (m.firstTx ? ' · 首末交易跨度 ' + spanText(m.firstTx, m.lastTx) : '')
      : '该地址暂无链上交易记录');
    setText('b-balance', fmtAmt(m.balance));
    setText('b-total', m.total);
    setText('b-total-sub', ok + ' / ' + m.total + ' 成功（SUCCESS）');
    setText('b-in', m.inCount);
    setText('b-in-sub', fmtAmt(m.trxIn) + ' TRX + ' + m.trc10.length + ' 笔 TRC10');
    setText('b-out', m.outCount);
    var t20 = (m.trc20Out || []).map(function (x) { return fmtAmt(x.amt) + ' ' + x.token; }).join(' + ');
    setText('b-out-sub', '合计 ' + fmtAmt(m.trxOut) + ' TRX' + (t20 ? ' + ' + t20 : '') + ' · 其中 ' + outMemo + ' 笔带 memo');
    setText('b-memo', m.memoCount);
    setText('b-memo-sub', m.namedCount + ' 笔含「姓名 + 确权资产」字段');
    setText('b-cp', m.cpCount);
    setText('b-cp-sub', '转出覆盖 ' + Object.keys(receivers).length + ' 个不同地址');
    setText('b-fee', fmtAmt(m.feeTrx));
    setText('b-claim', fmtClaim(m.claimSum));
    setText('b-claim-sub', '来源：memo 文本字段 · 最大单笔 ' + fmtClaim(m.claimMax));
    setText('p-created', m.created || '—');
    setText('p-first', m.firstTx || '—');
    setText('p-last', m.lastTx || '—');
    setText('p-trc10', m.trc10.map(function (t) { return t.token + ' ' + fmtAmt(t.amt); }).join(' / ') || '无');
    setText('b-cnote', '转入 ' + m.inCount + ' 笔 / 转出 ' + m.outCount + ' 笔 · 其中 ' + outMemo + ' 笔转出附带 memo');
    var peak = D.hourly.slice().sort(function (a, b) { return (b.in + b.out) - (a.in + a.out); })[0];
    setText('b-c1', peak ? D.hourly.length + ' 个活跃小时段 · 峰值 ' + peak.h + '（' + (peak.in + peak.out) + ' 笔）' : '暂无交易');
    setText('b-c2', m.inCount ? '转出笔数为转入的 ' + (m.outCount / m.inCount).toFixed(1) + ' 倍' : '暂无转入交易');
    var t0 = D.topCp[0];
    setText('b-c4', t0 ? shortAddr(t0.cp) + ' 共 ' + t0.n + ' 笔交易，为最高频对手方地址' : '暂无对手方交易');
    setText('b-mnote', m.memoCount + ' 条 memo 全量解析');
    setText('b-std', std);
    setText('b-tplvar', '其余 ' + (m.memoCount - std) + ' 条为变体 / 截断 / 其他文本，明细中按原文完整保留。');
    setText('b-tnote', m.total);
    setText('tab-all', '全部 ' + m.total);
    setText('tab-in', '转入 ' + m.inCount);
    setText('tab-out', '转出 ' + m.outCount);
    setText('tab-memo', '带 Memo ' + m.memoCount);
    setText('b-srcdate', m.queryTime.slice(0, 10));
  }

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
  function buildMemoRows() {
    // 已配对到实际转账的登记行不重复展示，memo 看板按真实下发呈现
    return D.rows.filter(function (r) { return r.memo && !r.paired; }).map(function (r) {
      return {
        name: r.name, claim: r.claim, cp: r.cp, amt: r.amt, token: r.token,
        ts: r.ts, hash: r.hash, dir: r.dir, memo: r.memo
      };
    });
  }
  var memoRows = buildMemoRows();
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
      var dirBadge = (r.dir === 'IN'
        ? '<span class="badge in">转入</span>'
        : '<span class="badge out">转出</span>') +
        (r.kind === 'contract' ? ' <span class="badge warn">合约调用</span>' : '');
      return '<tr>' +
        '<td class="mono" style="white-space:nowrap;font-size:0.74rem">' + esc(r.ts) + '</td>' +
        '<td>' + dirBadge + '</td>' +
        '<td class="addr-cell"><a href="' + addrUrl(r.cp) + '" target="_blank" rel="noopener" title="' + esc(r.cp) + '">' + esc(r.cp) + '</a></td>' +
        '<td class="num">' + fmtAmt(r.amt) + '</td>' +
        '<td><span class="badge token">' + esc(r.token) + '</span></td>' +
        '<td class="memo-cell">' + memoCellHtml(r.memo) + '</td>' +
        '<td>' + (r.ret === 'SUCCESS'
          ? '<span class="badge ok">成功</span>'
          : '<span class="badge warn">' + esc(r.ret || '未知') + '</span>') + '</td>' +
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
    // 跳过已配对的登记行，直接展示其对应的真实代币转账（金额 / 收款地址）
    var hits = D.rows.filter(function (r) { return r.name && !r.paired && r.name.indexOf(q) >= 0; });
    if (!hits.length) {
      lookupResults.innerHTML = '<p class="lookup-empty">未找到姓名包含「' + esc(q) + '」的记录。</p>';
      return;
    }
    lookupResults.innerHTML = hits.map(function (r) {
      return '<div class="result-card">' +
        '<div class="result-head">' +
        '<span class="name-cell">' + esc(r.name) + '</span>' +
        '<span class="badge ' + (r.dir === 'OUT' ? 'out' : 'in') + '">' + (r.dir === 'OUT' ? '转出' : '转入') + '</span>' +
        (r.kind === 'contract' ? '<span class="badge warn">合约调用</span>' : '') +
        (r.ret === 'SUCCESS'
          ? '<span class="badge ok">成功</span>'
          : '<span class="badge warn">' + esc(r.ret || '未知') + '</span>') +
        '<a class="hash-link" href="' + txUrl(r.hash) + '" target="_blank" rel="noopener">' + shortHash(r.hash) + ' ↗</a>' +
        '</div>' +
        '<div class="result-grid">' +
        '<div><span class="r-label">确权资产（memo）</span><span class="r-value claim-val">' + fmtClaim(r.claim) + '</span></div>' +
        '<div><span class="r-label">实际转账</span><span class="r-value">' + fmtAmt(r.amt) + ' ' + esc(r.token) + '</span></div>' +
        '<div><span class="r-label">时间（UTC+8）</span><span class="r-value">' + esc(r.ts) + '</span></div>' +
        '<div><span class="r-label">' + (r.dir === 'OUT' ? '接收地址' : '发送地址') + '</span><span class="r-value">' + esc(r.cp) + '</span></div>' +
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

  // --- 更换查询地址：实时拉取链上数据并重建整个看板 ---
  var addrInput = document.getElementById('addr-input');
  var addrGo = document.getElementById('addr-go');
  var addrStatus = document.getElementById('addr-status');
  var API_BASE = location.protocol === 'file:' ? 'http://localhost:8899' : '';
  var addrBusy = false;
  addrInput.value = ADDR;

  function setStatus(msg, cls) {
    addrStatus.textContent = msg;
    addrStatus.className = 'addr-status' + (cls ? ' ' + cls : '');
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtTs(ms) {
    var d = new Date(ms + 8 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds());
  }
  function hexToUtf8(hex) {
    if (!hex) return '';
    var bytes = new Uint8Array(hex.length >> 1);
    for (var i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    return new TextDecoder('utf-8').decode(bytes);
  }
  // 智能合约调用（contractType 31/32）的文本写在 contractData.data 里，提取其中的可读文本段
  function calldataText(cd) {
    var h = (cd || {}).data || '';
    if (!h) return '';
    var s = hexToUtf8(h);
    var keep = [];
    s.split(/[\ufffd\x00-\x1f\x7f-\x9f]+/).forEach(function (seg) {
      seg = seg.trim();
      if (seg.length >= 6 && (/[\u4e00-\u9fff]/.test(seg) || seg.indexOf('http://') >= 0 || seg.indexOf('https://') >= 0)) keep.push(seg);
    });
    return keep.join('\n');
  }
  function parseTx(t, addr) {
    var dir = t.ownerAddress === addr ? 'OUT' : 'IN';
    var ti = t.tokenInfo || {};
    var dec = ti.tokenDecimal != null ? ti.tokenDecimal : 6;
    var memo = t.data || hexToUtf8(t.dataHex) || calldataText(t.contractData);
    var name = null, claim = null;
    var mm = /名：([^，\t|]+?)[\s|，]*确权资产：([\d,]+\.?\d*)/.exec(memo || '');
    if (mm) { name = mm[1].trim(); claim = parseFloat(mm[2].replace(/,/g, '')); }
    return {
      hash: t.hash, ts: fmtTs(t.timestamp), dir: dir,
      cp: dir === 'OUT' ? t.toAddress : t.ownerAddress,
      amt: Number(t.amount || 0) / Math.pow(10, dec),
      token: ti.tokenAbbr || 'trx',
      memo: memo || '', name: name, claim: claim,
      ret: t.contractRet || '', block: t.block,
      fee: (t.cost || {}).fee || 0,
      kind: (t.contractType === 31 || t.contractType === 32) ? 'contract' : 'transfer'
    };
  }
  function buildData(addr, rows, account, tmap, pair) {
    // 合并合约调用触发的 TRC20 实际转账（金额 / 代币 / 真实收付地址）
    rows.forEach(function (r) {
      var tm = tmap[r.hash];
      if (tm) {
        r.amt = tm.amt; r.token = tm.token; r.cp = tm.cp; r.dir = tm.dir;
        if (tm.ret) r.ret = tm.ret;
        r.tokenContract = tm.contract; r.tokenName = tm.tokenName;
      }
      var p = pair[r.hash];
      if (p && !r.name) { r.name = p.name; r.claim = p.claim; r.memo = p.memo; }
    });
    // 标记已配对到实际转账的登记行：查询 / memo 看板只呈现真实转账，确权资产不重复累计
    var byHash = {};
    rows.forEach(function (r) { byHash[r.hash] = r; });
    Object.keys(pair).forEach(function (th) {
      var p = pair[th];
      if (byHash[th] && p.reg && byHash[p.reg]) byHash[p.reg].paired = th;
    });
    rows.sort(function (a, b) { return a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0; });
    var inCount = 0, outCount = 0, trxIn = 0, trxOut = 0, feeSun = 0;
    var memoCount = 0, namedCount = 0, claimSum = 0, claimMax = 0;
    var cpSet = {}, cpMap = {}, hourMap = {}, trc10 = [], claims = [], trc20Out = {};
    rows.forEach(function (r) {
      cpSet[r.cp] = 1;
      var c = cpMap[r.cp] || (cpMap[r.cp] = { cp: r.cp, n: 0, in: 0, out: 0 });
      c.n++;
      if (r.dir === 'IN') {
        inCount++; c.in++;
        if (r.token === 'trx') trxIn += r.amt;
        else if (!r.tokenContract) trc10.push({ token: r.token, amt: r.amt, cp: r.cp, ts: r.ts, hash: r.hash });
      } else {
        outCount++; c.out++;
        if (r.token === 'trx') trxOut += r.amt;
        if (r.tokenContract) {
          var e = trc20Out[r.token] || (trc20Out[r.token] = { token: r.token, amt: 0, n: 0 });
          e.amt += r.amt; e.n++;
        }
      }
      feeSun += r.fee;
      if (r.memo) memoCount++;
      if (r.name) namedCount++;
      if (r.claim != null && !r.paired) {
        claimSum += r.claim;
        if (r.claim > claimMax) claimMax = r.claim;
        claims.push(r);
      }
      var hk = r.ts.slice(5, 13) + ':00';
      var h = hourMap[hk] || (hourMap[hk] = { h: hk, in: 0, out: 0, ts: r.ts });
      if (r.dir === 'IN') h.in++; else h.out++;
    });
    var hourly = Object.keys(hourMap).map(function (k) { return hourMap[k]; })
      .sort(function (a, b) { return a.ts < b.ts ? -1 : 1; });
    hourly.forEach(function (h) { delete h.ts; });
    var topClaims = claims.slice().sort(function (a, b) { return b.claim - a.claim; }).slice(0, 10)
      .map(function (r) { return { name: r.name, claim: r.claim, cp: r.cp, hash: r.hash, ts: r.ts }; });
    var topCp = Object.keys(cpMap).map(function (k) { return cpMap[k]; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, 8);
    return {
      meta: {
        address: addr,
        balance: account && account.balance != null ? account.balance / 1e6 : 0,
        created: account && account.create_time ? fmtTs(account.create_time) : (rows.length ? rows[rows.length - 1].ts : ''),
        firstTx: rows.length ? rows[rows.length - 1].ts : '',
        lastTx: rows.length ? rows[0].ts : '',
        total: rows.length, inCount: inCount, outCount: outCount,
        trxIn: trxIn, trxOut: trxOut, feeTrx: feeSun / 1e6,
        cpCount: Object.keys(cpSet).length,
        memoCount: memoCount, namedCount: namedCount,
        claimSum: claimSum, claimMax: claimMax,
        trc10: trc10,
        trc20Out: Object.keys(trc20Out).map(function (k) { return trc20Out[k]; }),
        queryTime: fmtTs(Date.now()).slice(0, 16)
      },
      hourly: hourly, topClaims: topClaims, topCp: topCp, rows: rows
    };
  }
  function fetchJson(url, opts) {
    return fetch(url, opts).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  }
  // 合约调用本身金额为 0，实际代币转移在 TRC20 Transfer 事件里：
  // 按候选合约查转账列表合并真实金额，再用登记合约事件 topics[2] 把姓名/确权资产配对到实际转账
  function enrichTransfers(addr, rows) {
    var cands = {};
    rows.forEach(function (r) {
      if (r.kind === 'contract' && r.dir === 'OUT' && r.cp) cands[r.cp] = 1;
    });
    var tmap = {};
    var chain = Promise.resolve();
    Object.keys(cands).forEach(function (c) {
      chain = chain.then(function () {
        var start = 0, total = Infinity, pages = 0, got = 0;
        function pg() {
          return fetchJson(API_BASE + '/txapi/api/token_trc20/transfers?contract_address=' + c +
            '&address=' + addr + '&sort=-timestamp&count=true&limit=50&start=' + start)
            .then(function (j) {
              var list = j.token_transfers || [];
              if (j.total != null) total = j.total;
              list.forEach(function (t) {
                if (tmap[t.transaction_id]) return;
                var ti = t.tokenInfo || {};
                var dec = ti.tokenDecimal != null ? ti.tokenDecimal : 6;
                var out = t.from_address === addr;
                tmap[t.transaction_id] = {
                  amt: Number(t.quant || 0) / Math.pow(10, dec),
                  token: ti.tokenAbbr || 'TRC20', tokenName: ti.tokenName || '',
                  cp: out ? t.to_address : t.from_address,
                  dir: out ? 'OUT' : 'IN',
                  ret: t.finalResult || t.contractRet || '', contract: c
                };
              });
              got += list.length; pages++;
              if (list.length && got < total && pages < 20) { start += 50; return pg(); }
            }).catch(function () {});
        }
        return pg();
      });
    });
    return chain.then(function () {
      var named = rows.filter(function (r) {
        return r.kind === 'contract' && r.name && !tmap[r.hash];
      }).slice(0, 300);
      var pair = {}, i = 0;
      function worker() {
        if (i >= named.length) return Promise.resolve();
        var r = named[i++];
        return fetchJson(API_BASE + '/grid/wallet/gettransactioninfobyid', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: r.hash })
        }).then(function (info) {
          (info.log || []).forEach(function (l) {
            if (l.topics && l.topics.length >= 3) {
              pair[l.topics[2]] = { name: r.name, claim: r.claim, memo: r.memo, reg: r.hash };
            }
          });
        }).catch(function () {}).then(worker);
      }
      var workers = [];
      for (var k = 0; k < 8 && k < named.length; k++) workers.push(worker());
      return Promise.all(workers).then(function () {
        // 兜底：事件未指向真实转账的登记，按「金额唯一相等 + 时间最接近」配对到实际 TRC20 转账
        var rowHash = {};
        rows.forEach(function (r) { rowHash[r.hash] = r; });
        var matchedReg = {}, used = {};
        Object.keys(pair).forEach(function (th) {
          if (rowHash[th]) { matchedReg[pair[th].reg] = 1; used[th] = 1; }
        });
        var unnamedTr = [];
        Object.keys(tmap).forEach(function (th) {
          var tm = tmap[th];
          if (tm.dir === 'OUT' && !used[th] && rowHash[th]) {
            unnamedTr.push({ hash: th, amt: tm.amt, ts: rowHash[th].ts });
          }
        });
        function tsMs(s) { return new Date(s.replace(' ', 'T') + '+08:00').getTime(); }
        named.filter(function (r) { return !matchedReg[r.hash]; })
          .sort(function (a, b) { return a.ts < b.ts ? -1 : 1; })
          .forEach(function (g) {
            var cands = unnamedTr.filter(function (t) {
              return !used[t.hash] && Math.abs(t.amt - g.claim) < 0.005;
            });
            if (!cands.length) return;
            var best = cands.reduce(function (a, b) {
              return Math.abs(tsMs(g.ts) - tsMs(b.ts)) < Math.abs(tsMs(g.ts) - tsMs(a.ts)) ? b : a;
            });
            pair[best.hash] = { name: g.name, claim: g.claim, memo: g.memo, reg: g.hash };
            used[best.hash] = 1;
          });
        return { tmap: tmap, pair: pair };
      });
    });
  }
  function loadAddress(addr) {
    if (addrBusy) return;
    addrBusy = true;
    addrGo.disabled = true;
    setStatus('正在查询 ' + addr + ' …', '');
    var txs = [], start = 0, total = Infinity, pages = 0;
    function nextPage() {
      var url = API_BASE + '/txapi/api/transaction?sort=-timestamp&count=true&limit=50&start=' + start + '&address=' + addr;
      return fetchJson(url).then(function (j) {
        var list = j.data || [];
        if (j.total != null) total = j.total;
        txs = txs.concat(list);
        pages++;
        setStatus('正在查询 ' + addr + ' … 已获取 ' + txs.length + ' / ' + (total === Infinity ? '?' : total) + ' 笔', '');
        if (list.length && txs.length < total && pages < 20) { start += 50; return nextPage(); }
      });
    }
    nextPage()
      .then(function () {
        var rows0 = txs.map(function (t) { return parseTx(t, addr); });
        setStatus('正在解析 ' + addr + ' 的合约转账与备注…', '');
        return Promise.all([
          fetchJson(API_BASE + '/grid/wallet/getaccount', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address: addr, visible: true })
          }).catch(function () { return {}; }),
          enrichTransfers(addr, rows0)
        ]).then(function (res) {
          return buildData(addr, rows0, res[0], res[1].tmap, res[1].pair);
        });
      })
      .then(function (nd) {
        D = nd; ADDR = addr; window.DASH_DATA = nd;
        memoRows = buildMemoRows();
        txFilter = 'all'; txQuery = ''; memoQuery = '';
        document.getElementById('tx-search').value = '';
        document.getElementById('memo-search').value = '';
        document.querySelectorAll('#tx-tabs .tab-btn').forEach(function (b) {
          b.classList.toggle('active', b.dataset.filter === 'all');
        });
        nameInput.value = '';
        fillStats(); renderMemo(); renderTx(); renderLookup();
        document.getElementById('addr-text').textContent = addr;
        document.getElementById('addr-ext').href = addrUrl(addr);
        document.title = '波场交易与 Memo 看板 · ' + shortAddr(addr);
        var c1 = document.getElementById('cite-1-url');
        c1.href = 'https://apilist.tronscanapi.com/api/transaction?sort=-timestamp&count=true&limit=50&start=0&address=' + addr;
        c1.textContent = 'https://apilist.tronscanapi.com/api/transaction?address=' + addr;
        var c3 = document.getElementById('cite-3-url');
        c3.href = addrUrl(addr); c3.textContent = addrUrl(addr);
        addrInput.value = addr;
        if (window.refreshDashCharts) window.refreshDashCharts();
        if (showAll && window.initDashCharts) {
          window.initDashCharts();
          requestAnimationFrame(function () { window.dispatchEvent(new Event('resize')); });
        }
        var trunc = txs.length < total ? '（仅加载前 ' + txs.length + ' 笔）' : '';
        setStatus('已切换至 ' + addr + ' · 共 ' + nd.meta.total + ' 笔交易' + trunc + '（' + nd.meta.queryTime + ' UTC+8）', 'ok');
      })
      .catch(function (err) {
        var hint = location.protocol === 'file:'
          ? '请先运行 /workspace/preview/start.sh 启动本地服务，并通过 http://localhost:8899 访问。'
          : '请检查网络或稍后重试。';
        setStatus('查询失败：' + err.message + '。' + hint, 'err');
      })
      .then(function () { addrBusy = false; addrGo.disabled = false; });
  }
  addrGo.addEventListener('click', function () {
    var v = addrInput.value.trim();
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(v)) {
      setStatus('地址格式不正确：应为 T 开头的 34 位 Base58 地址。', 'err');
      return;
    }
    if (v === ADDR) { setStatus('当前已在查询该地址。', ''); return; }
    loadAddress(v);
  });
  addrInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') addrGo.click();
  });

  fillStats();
  renderMemo();
  renderTx();
  renderLookup();
})();
