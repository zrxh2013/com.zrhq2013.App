// 看板图表：纯 canvas 绘制，无外部依赖。initDashCharts 首次绘制，refreshDashCharts 换址后重绘。
(function () {
  var COLORS = { in: '#2dd4a7', out: '#f0a04b', grid: 'rgba(148,163,184,.15)', text: '#94a3b8', accent: '#60a5fa' };

  function setup(id, h) {
    var cv = document.getElementById(id);
    if (!cv) return null;
    var w = cv.parentElement.clientWidth || 600;
    var dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = h * dpr;
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = '11px -apple-system, "PingFang SC", sans-serif';
    return { ctx: ctx, w: w, h: h };
  }
  function shortA(a) { return a.slice(0, 6) + '…' + a.slice(-4); }
  function fmtN(n) { return Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }); }

  function drawHourly() {
    var s = setup('chart-hourly', 220); if (!s) return;
    var D = window.DASH_DATA, data = D.hourly || [];
    var ctx = s.ctx, w = s.w, h = s.h;
    var padL = 34, padB = 34, padT = 14, padR = 8;
    var cw = w - padL - padR, ch = h - padT - padB;
    var max = 1; data.forEach(function (d) { max = Math.max(max, d.in, d.out); });
    ctx.strokeStyle = COLORS.grid; ctx.fillStyle = COLORS.text; ctx.lineWidth = 1;
    for (var g = 0; g <= 4; g++) {
      var y = padT + ch - ch * g / 4;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.textAlign = 'right'; ctx.fillText(Math.round(max * g / 4), padL - 6, y + 3);
    }
    if (!data.length) { ctx.textAlign = 'center'; ctx.fillText('暂无交易', w / 2, h / 2); return; }
    var slot = cw / data.length, bw = Math.max(1.5, Math.min(9, slot * 0.36));
    data.forEach(function (d, i) {
      var x = padL + slot * i + slot / 2;
      var hi = ch * d.in / max, ho = ch * d.out / max;
      ctx.fillStyle = COLORS.in; ctx.fillRect(x - bw - 1, padT + ch - hi, bw, hi);
      ctx.fillStyle = COLORS.out; ctx.fillRect(x + 1, padT + ch - ho, bw, ho);
      if (data.length <= 24 || i % Math.ceil(data.length / 12) === 0) {
        ctx.fillStyle = COLORS.text; ctx.textAlign = 'center';
        ctx.fillText(d.h.slice(5, 13), x, h - padB + 16);
      }
    });
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.in; ctx.fillRect(padL, 4, 9, 9); ctx.fillStyle = COLORS.text; ctx.fillText('转入', padL + 13, 12);
    ctx.fillStyle = COLORS.out; ctx.fillRect(padL + 60, 4, 9, 9); ctx.fillStyle = COLORS.text; ctx.fillText('转出', padL + 73, 12);
  }

  function hbar(id, items, labelKey, valKey, color, fmt) {
    var s = setup(id, Math.max(120, items.length * 30 + 20)); if (!s) return;
    var ctx = s.ctx, w = s.w, h = s.h;
    if (!items.length) { ctx.fillStyle = COLORS.text; ctx.textAlign = 'center'; ctx.fillText('暂无数据', w / 2, h / 2); return; }
    var max = 1; items.forEach(function (it) { max = Math.max(max, it[valKey]); });
    var padL = 110, padR = 70, rowH = (h - 10) / items.length;
    items.forEach(function (it, i) {
      var y = 8 + rowH * i, bh = Math.min(16, rowH * 0.6);
      var bw = (w - padL - padR) * it[valKey] / max;
      ctx.fillStyle = COLORS.text; ctx.textAlign = 'right';
      ctx.fillText(it[labelKey], padL - 8, y + bh / 2 + 4);
      ctx.fillStyle = color; ctx.fillRect(padL, y, Math.max(2, bw), bh);
      ctx.fillStyle = COLORS.text; ctx.textAlign = 'left';
      ctx.fillText(fmt(it[valKey]), padL + Math.max(2, bw) + 6, y + bh / 2 + 4);
    });
  }

  function drawClaims() {
    var D = window.DASH_DATA;
    var items = (D.topClaims || []).map(function (c) { return { label: c.name || shortA(c.cp), val: c.claim }; });
    hbar('chart-claims', items, 'label', 'val', COLORS.accent, fmtN);
  }
  function drawCp() {
    var D = window.DASH_DATA;
    var items = (D.topCp || []).map(function (c) { return { label: shortA(c.cp), val: c.n }; });
    hbar('chart-cp', items, 'label', 'val', COLORS.out, function (n) { return n + ' 笔'; });
  }

  function drawFlow() {
    var s = setup('chart-flow', 200); if (!s) return;
    var ctx = s.ctx, w = s.w, h = s.h, D = window.DASH_DATA;
    var inC = D.meta.inCount, outC = D.meta.outCount, tot = inC + outC;
    var cx = h / 2 + 10, cy = h / 2, r = h / 2 - 24, ir = r * 0.62;
    if (!tot) { ctx.fillStyle = COLORS.text; ctx.textAlign = 'center'; ctx.fillText('暂无交易', w / 2, h / 2); return; }
    var a0 = -Math.PI / 2;
    [[inC, COLORS.in], [outC, COLORS.out]].forEach(function (seg) {
      var a1 = a0 + Math.PI * 2 * seg[0] / tot;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r, a0, a1); ctx.closePath();
      ctx.fillStyle = seg[1]; ctx.fill(); a0 = a1;
    });
    ctx.beginPath(); ctx.arc(cx, cy, ir, 0, Math.PI * 2); ctx.fillStyle = '#0f172a'; ctx.fill();
    ctx.fillStyle = '#e2e8f0'; ctx.textAlign = 'center'; ctx.font = 'bold 18px sans-serif';
    ctx.fillText(tot, cx, cy); ctx.font = '11px sans-serif'; ctx.fillStyle = COLORS.text; ctx.fillText('总笔数', cx, cy + 16);
    var lx = cx + r + 24;
    ctx.textAlign = 'left'; ctx.font = '12px sans-serif';
    ctx.fillStyle = COLORS.in; ctx.fillRect(lx, cy - 22, 10, 10);
    ctx.fillStyle = COLORS.text; ctx.fillText('转入 ' + inC + ' 笔', lx + 16, cy - 13);
    ctx.fillStyle = COLORS.out; ctx.fillRect(lx, cy + 4, 10, 10);
    ctx.fillStyle = COLORS.text; ctx.fillText('转出 ' + outC + ' 笔', lx + 16, cy + 13);
  }

  function drawAll() { drawHourly(); drawFlow(); drawClaims(); drawCp(); }
  var timer = null;
  window.initDashCharts = drawAll;
  window.refreshDashCharts = drawAll;
  window.addEventListener('resize', function () {
    clearTimeout(timer);
    timer = setTimeout(function () { if (!document.getElementById('full-data').hidden) drawAll(); }, 150);
  });
})();