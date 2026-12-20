// 看板图表初始化（ECharts，颜色全部取自 CSS 变量）
// 懒加载：图表容器默认隐藏，首次展开「显示全部数据」时由 app.js 调用 initDashCharts()
(function () {
  var charts = [];
  window.addEventListener('resize', function () {
    charts.forEach(function (c) { c.resize(); });
  });

  function initAll() {
    if (window.__dashChartsInited) return;
    window.__dashChartsInited = true;
  var style = getComputedStyle(document.documentElement);
  var accent = style.getPropertyValue('--accent').trim();
  var accent2 = style.getPropertyValue('--accent2').trim();
  var ink = style.getPropertyValue('--ink').trim();
  var muted = style.getPropertyValue('--muted').trim();
  var rule = style.getPropertyValue('--rule').trim();
  var bg2 = style.getPropertyValue('--bg2').trim();
  var green = style.getPropertyValue('--green').trim();
  var amber = style.getPropertyValue('--amber').trim();

  var D = window.DASH_DATA;

  function make(id, option) {
    var el = document.getElementById(id);
    if (!el) return;
    var c = echarts.init(el, null, { renderer: 'svg' });
    c.setOption(option);
    charts.push(c);
  }

  var axisCommon = {
    axisLine: { lineStyle: { color: rule } },
    axisTick: { show: false },
    axisLabel: { color: muted, fontSize: 11 },
    splitLine: { lineStyle: { color: rule, type: 'dashed' } }
  };

  // --- 图1：每小时交易分布（堆叠柱） ---
  var hours = D.hourly.map(function (h) { return h.h; });
  make('chart-timeline', {
    animation: false,
    color: [green, accent2],
    tooltip: { trigger: 'axis', appendToBody: true, axisPointer: { type: 'shadow' } },
    legend: { data: ['转入', '转出'], textStyle: { color: muted }, top: 0, right: 0 },
    grid: { left: 40, right: 16, top: 40, bottom: 30 },
    xAxis: Object.assign({ type: 'category', data: hours }, axisCommon),
    yAxis: Object.assign({ type: 'value', name: '笔数', nameTextStyle: { color: muted } }, axisCommon),
    series: [
      { name: '转入', type: 'bar', stack: 'tx', barWidth: 42, data: D.hourly.map(function (h) { return h.in; }) },
      { name: '转出', type: 'bar', stack: 'tx', barWidth: 42, data: D.hourly.map(function (h) { return h.out; }),
        label: { show: true, position: 'top', color: ink, fontSize: 11,
          formatter: function (p) { var t = D.hourly[p.dataIndex]; return t.in + t.out; } } }
    ]
  });

  // --- 图2：交易方向占比（环形） ---
  make('chart-direction', {
    animation: false,
    color: [green, accent2],
    tooltip: { trigger: 'item', appendToBody: true, formatter: '{b}：{c} 笔（{d}%）' },
    title: { text: String(D.meta.total), subtext: '总交易', left: 'center', top: '42%',
      textStyle: { color: ink, fontSize: 30, fontFamily: 'JetBrains Mono', fontWeight: 700 },
      subtextStyle: { color: muted, fontSize: 12 } },
    legend: { bottom: 0, textStyle: { color: muted } },
    series: [{
      type: 'pie', radius: ['52%', '72%'], center: ['50%', '48%'],
      avoidLabelOverlap: true,
      itemStyle: { borderColor: bg2, borderWidth: 3 },
      label: { color: ink, fontSize: 12, formatter: '{b}\n{c} 笔 · {d}%' },
      labelLine: { lineStyle: { color: rule } },
      data: [
        { name: '转入', value: D.meta.inCount },
        { name: '转出', value: D.meta.outCount }
      ]
    }]
  });

  // --- 图3：Memo「确权资产」Top10（横向条形，万元） ---
  var claims = D.topClaims.slice().reverse();
  make('chart-claims', {
    animation: false,
    tooltip: {
      trigger: 'axis', appendToBody: true, axisPointer: { type: 'shadow' },
      formatter: function (ps) {
        var p = ps[0];
        var raw = claims[p.dataIndex];
        return raw.name + '<br/>确权资产（memo）：' + raw.claim.toLocaleString('en-US', { minimumFractionDigits: 2 }) +
          '<br/>接收地址：' + raw.cp;
      }
    },
    grid: { left: 70, right: 70, top: 16, bottom: 30 },
    xAxis: Object.assign({ type: 'value', name: '万元', nameTextStyle: { color: muted } }, axisCommon),
    yAxis: Object.assign({ type: 'category', data: claims.map(function (c) { return c.name; }),
      axisLabel: { color: ink, fontSize: 12 } }, { axisLine: axisCommon.axisLine, axisTick: axisCommon.axisTick, splitLine: { show: false } }),
    series: [{
      type: 'bar', barWidth: 16,
      itemStyle: { color: amber, borderRadius: [0, 4, 4, 0] },
      label: { show: true, position: 'right', color: muted, fontSize: 10,
        formatter: function (p) { return p.value.toLocaleString('en-US', { maximumFractionDigits: 1 }); } },
      data: claims.map(function (c) { return Math.round(c.claim / 100) / 100; })
    }]
  });

  // --- 图4：高频对手方 Top8（横向堆叠条形） ---
  var cps = D.topCp.slice().reverse();
  function shortAddr(a) { return a.slice(0, 6) + '…' + a.slice(-4); }
  make('chart-cp', {
    animation: false,
    color: [accent2, green],
    tooltip: {
      trigger: 'axis', appendToBody: true, axisPointer: { type: 'shadow' },
      formatter: function (ps) {
        var raw = cps[ps[0].dataIndex];
        var s = raw.cp + '<br/>';
        ps.forEach(function (p) { s += p.marker + p.seriesName + '：' + p.value + ' 笔<br/>'; });
        return s;
      }
    },
    legend: { data: ['转出至该地址', '该地址转入'], textStyle: { color: muted }, top: 0, right: 0 },
    grid: { left: 110, right: 40, top: 36, bottom: 30 },
    xAxis: Object.assign({ type: 'value', name: '笔数', minInterval: 1, nameTextStyle: { color: muted } }, axisCommon),
    yAxis: Object.assign({ type: 'category', data: cps.map(function (c) { return shortAddr(c.cp); }),
      axisLabel: { color: ink, fontSize: 11, fontFamily: 'JetBrains Mono' } },
      { axisLine: axisCommon.axisLine, axisTick: axisCommon.axisTick, splitLine: { show: false } }),
    series: [
      { name: '转出至该地址', type: 'bar', stack: 'cp', barWidth: 16, data: cps.map(function (c) { return c.out; }) },
      { name: '该地址转入', type: 'bar', stack: 'cp', barWidth: 16, data: cps.map(function (c) { return c.in; }),
        label: { show: true, position: 'right', color: muted, fontSize: 10,
          formatter: function (p) { return cps[p.dataIndex].n; } } }
    ]
  });

  }
  window.initDashCharts = initAll;
  // 更换查询地址后销毁旧图表，下次展开时按新数据重建
  window.refreshDashCharts = function () {
    charts.forEach(function (c) { c.dispose(); });
    charts.length = 0;
    window.__dashChartsInited = false;
  };
})();
