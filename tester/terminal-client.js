// Browser side of the terminal page (tester/terminal.mts): draws the account, positions, history and charts from /term.json.
(function () {
  'use strict';
  var LW = window.LightweightCharts, D = null, DAY = 864e5;
  var store = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { } } };
  var period = store.get('a1t-period') || 'm', tab = store.get('a1t-tab') || 'pos';
  var $ = function (id) { return document.getElementById(id); };
  var root = document.documentElement;

  // ---------- formatting
  function sgn(x) { return x > 0 ? '+' : x < 0 ? '−' : ''; }
  function num(x, d) { return Math.abs(x).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function usd(x, d) { d = d == null ? 2 : d; return (x < 0 ? '−' : '') + num(x, d); }
  function money(x, d) { d = d == null ? 2 : d; return sgn(x) + num(x, d); }
  function pct(x, d) { d = d == null ? 2 : d; return sgn(x) + num(100 * x, d) + '%'; }
  function cls(x) { return x > 0 ? 'pos' : x < 0 ? 'neg' : ''; }
  function pxDec(p) { if (!(p > 0)) return 2; return Math.min(8, Math.max(2, 4 - Math.floor(Math.log10(p)))); }
  function fpx(p) { return p == null || !(p > 0) ? '—' : num(p, pxDec(p)); }
  function fqty(q) { var d = q >= 1000 ? 0 : q >= 1 ? 2 : Math.min(8, 3 - Math.floor(Math.log10(q))); return num(q, Math.max(0, d)); }
  function coin(s) { return s.replace(/USDT$/, ''); }
  function two(n) { return ('0' + n).slice(-2); }
  function dt(t) { var d = new Date(t); return two(d.getDate()) + '.' + two(d.getMonth() + 1) + '.' + String(d.getFullYear()).slice(2) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()); }
  function dkey(t) { return new Date(t).toISOString().slice(0, 10); }
  function held(ms) { var h = ms / 36e5; return h < 24 ? Math.max(1, Math.round(h)) + ' ч' : Math.floor(h / 24) + ' д ' + Math.round(h % 24) + ' ч'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function sideTag(side) { return side > 0 ? '<span class="side l">Лонг</span>' : '<span class="side s">Шорт</span>'; }
  var TZ = new Date().getTimezoneOffset() * 60;   // chart time axis in local time
  function ct(ms) { return Math.floor(ms / 1000) - TZ; }
  function css(v) { return getComputedStyle(root).getPropertyValue(v).trim(); }

  // ---------- period
  var SPANS = { w: 7 * DAY, m: 30 * DAY, y: 365 * DAY, all: Infinity };
  var PNAME = { w: 'за неделю', m: 'за месяц', y: 'за год', all: 'за всё время' };
  function pstart() { return Math.max(D.started, D.now - SPANS[period]); }
  function eqAt(t) { var v = D.deposit; for (var i = 0; i < D.history.length; i++) { if (D.history[i][0] <= t) v = D.history[i][1]; else break; } return v; }

  // ---------- account
  function cell(lbl, val, c, sub) { return '<div class="cell"><span class="lbl">' + lbl + '</span><b class="' + (c || '') + '">' + val + '</b>' + (sub ? '<span class="muted" style="font-size:12px">' + sub + '</span>' : '') + '</div>'; }
  function drawAccount() {
    var pnl = D.equity - D.deposit, long = 0, short = 0;
    D.positions.forEach(function (p) { if (p.side > 0) long += p.value; else short += p.value; });
    $('eq').textContent = usd(D.equity);
    $('eqsub').innerHTML = '<span class="' + cls(pnl) + '">' + money(pnl) + ' (' + pct(pnl / D.deposit) + ')</span> с начала · старт ' + usd(D.deposit, 0) + ' ' + new Date(D.started).toLocaleDateString('ru-RU');
    $('cells').innerHTML =
      cell('Нереализованный PnL', money(D.unreal), cls(D.unreal)) +
      cell('Баланс без открытых', usd(D.balance), '', 'старт + закрытый PnL − комиссии + фандинг') +
      cell('Реализованный PnL', money(D.realized), cls(D.realized)) +
      cell('Комиссии', '−' + num(D.fees, 2), 'neg') +
      cell('Фандинг', money(D.funding), cls(D.funding)) +
      cell('В позициях', num(long + short, 0), '', 'лонг ' + num(long, 0) + ' · шорт ' + num(short, 0) + ' · ' + (D.equity ? Math.round(100 * (long + short) / D.equity) : 0) + '% счёта');
    var fresh = $('live'); fresh.className = 'live' + (D.fresh ? ' on' : ''); fresh.lastChild.textContent = D.fresh ? 'цены ' + (D.exchange === 'bingx' ? 'BingX' : 'Binance') + ' онлайн' : 'нет свежих цен';
    var left = D.nextRebalance - Date.now(); $('next').textContent = 'пересмотр через ' + Math.floor(left / 36e5) + ' ч ' + Math.floor(left % 36e5 / 6e4) + ' мин (00:00 UTC)';
  }

  // ---------- period stats and account chart
  var eqChart = null, eqSeries = null;
  function drawPeriod() {
    [].forEach.call(document.querySelectorAll('#period button'), function (b) { b.classList.toggle('on', b.getAttribute('data-p') === period); });
    var t0 = pstart(), e0 = eqAt(t0), ch = D.equity - e0, k0 = dkey(t0);
    var cl = D.closed.filter(function (c) { return c.closed >= t0; }), net = 0, w = 0;
    cl.forEach(function (c) { net += c.net; if (c.net > 0) w++; });
    var fees = 0, fund = 0, trades = 0;
    Object.keys(D.days).forEach(function (k) { if (k >= k0) { var d = D.days[k]; fees += d.fees || 0; fund += d.fund || 0; trades += d.trades || 0; } });
    var since = t0 <= D.started ? 'с начала счёта ' + new Date(D.started).toLocaleDateString('ru-RU') : 'с ' + dt(t0);
    $('pstats').innerHTML =
      cell('Изменение счёта ' + PNAME[period], money(ch), cls(ch), pct(e0 ? ch / e0 : 0) + ' · ' + since) +
      cell('Закрыто позиций', String(cl.length), '', cl.length ? 'прибыльных ' + w + ' (' + Math.round(100 * w / cl.length) + '%)' : '') +
      cell('Итог закрытых', money(net), cls(net), 'после комиссий и фандинга') +
      cell('Комиссии', '−' + num(fees, 2), 'neg', 'по дням с ' + k0.slice(8) + '.' + k0.slice(5, 7)) +
      cell('Фандинг', money(fund), cls(fund), 'сделок ' + trades);
    if (!LW) { $('eqchart').innerHTML = '<p class="empty">библиотека графиков не загрузилась</p>'; return; }
    var pts = [[t0, e0]].concat(D.history.filter(function (p) { return p[0] > t0; })), seen = {}, data = [];
    pts.forEach(function (p) { var t = ct(p[0]); if (data.length && t <= data[data.length - 1].time) data[data.length - 1].value = p[1]; else data.push({ time: t, value: p[1] }); seen[t] = 1; });
    if (!eqChart) {
      eqChart = LW.createChart($('eqchart'), chartOpts({ autoSize: true }));
      eqSeries = eqChart.addBaselineSeries({ lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
      new ResizeObserver(function () { requestAnimationFrame(function () { if (eqChart) eqChart.timeScale().fitContent(); }); }).observe($('eqchart'));
    }
    eqSeries.applyOptions({ baseValue: { type: 'price', price: e0 }, topLineColor: css('--pos'), bottomLineColor: css('--neg'), topFillColor1: hexA(css('--pos'), .28), topFillColor2: hexA(css('--pos'), .02), bottomFillColor1: hexA(css('--neg'), .02), bottomFillColor2: hexA(css('--neg'), .28) });
    eqSeries.setData(data); eqChart.timeScale().fitContent(); requestAnimationFrame(function () { if (eqChart) eqChart.timeScale().fitContent(); });
  }
  function hexA(hex, a) { var m = /^#?([0-9a-f]{6})$/i.exec(hex); if (!m) return hex; var n = parseInt(m[1], 16); return 'rgba(' + (n >> 16) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')'; }
  function chartOpts(o) {
    var base = {
      layout: { background: { color: 'transparent' }, textColor: css('--muted'), fontFamily: 'system-ui,"Segoe UI",sans-serif' },
      grid: { vertLines: { color: css('--line') }, horzLines: { color: css('--line') } },
      rightPriceScale: { borderColor: css('--line') }, timeScale: { borderColor: css('--line'), timeVisible: true, secondsVisible: false },
      crosshair: { mode: 0 }, localization: { locale: 'ru-RU' }
    };
    for (var k in o) base[k] = o[k];
    return base;
  }

  // ---------- tables
  function drawTabs() {
    [].forEach.call(document.querySelectorAll('#tabs button'), function (b) { b.classList.toggle('on', b.getAttribute('data-t') === tab); });
    $('npos').textContent = '(' + D.positions.length + ')';
    var t0 = pstart(), hist = D.closed.filter(function (c) { return c.closed >= t0; });
    $('nhist').textContent = '(' + hist.length + ')'; $('ntr').textContent = '';
    var body = $('tabbody'), h = '';
    if (tab === 'pos') {
      if (!D.positions.length) h = '<p class="empty">открытых позиций нет</p>';
      else {
        var tu = 0, tf = 0, tfu = 0;
        h = '<div class="scroll"><table><thead><tr><th>Контракт</th><th>Объём</th><th>Стоимость, USDT</th><th>Цена входа</th><th>Цена</th><th>Нереализ. PnL (ROE)</th><th>Реализ. PnL</th><th>Комиссия</th><th>Фандинг</th><th>Тейк / Стоп</th><th>Открыта</th></tr></thead><tbody>';
        D.positions.forEach(function (p, i) {
          tu += p.upnl; tf += p.fees; tfu += p.funding;
          h += '<tr class="click" data-pos="' + i + '"><td class="sym"><b>' + esc(coin(p.s)) + '</b><small>USDT</small>' + sideTag(p.side) + '</td>' +
            '<td>' + fqty(p.qty) + ' ' + esc(coin(p.s)) + '</td><td>' + num(p.value, 2) + '</td><td>' + fpx(p.entry) + '</td><td>' + fpx(p.price) + '</td>' +
            '<td class="' + cls(p.upnl) + '">' + money(p.upnl) + '<small class="' + cls(p.upnl) + '">' + pct(p.roe) + '</small></td>' +
            '<td class="' + cls(p.realized) + '">' + (p.realized ? money(p.realized) : '<span class="muted">0</span>') + '</td>' +
            '<td class="neg">−' + num(p.fees, 4) + '</td><td class="' + cls(p.funding) + '">' + money(p.funding, 4) + '</td>' +
            '<td>' + (p.take || p.stop ? '<span class="pos">' + fpx(p.take) + '</span> / <span class="neg">' + fpx(p.stop) + '</span>' : '<span class="muted" title="В стратегии нет стопов и тейков: позиция закрывается или меняется при ежедневном пересмотре">—</span>') + '</td>' +
            '<td>' + dt(p.opened) + '<small>' + held(D.now - p.opened) + '</small></td></tr>';
        });
        h += '</tbody><tfoot><tr><td><b>Итого</b></td><td></td><td></td><td></td><td></td><td class="' + cls(tu) + '"><b>' + money(tu) + '</b></td><td></td><td class="neg">−' + num(tf, 4) + '</td><td class="' + cls(tfu) + '">' + money(tfu, 4) + '</td><td></td><td></td></tr></tfoot></table></div>';
      }
    } else if (tab === 'hist') {
      if (!hist.length) h = '<p class="empty">закрытых позиций ' + PNAME[period] + ' нет</p>';
      else {
        var sn = 0, sp = 0, sf = 0, sfu = 0;
        h = '<div class="scroll"><table><thead><tr><th>Контракт</th><th>Открыта</th><th>Закрыта</th><th>Цена входа</th><th>Цена выхода</th><th>Макс. объём, USDT</th><th>PnL закрытия</th><th>Комиссия</th><th>Фандинг</th><th>Итог</th></tr></thead><tbody>';
        hist.forEach(function (c) {
          var i = D.closed.indexOf(c), f = c.funding || 0; sn += c.net; sp += c.pnl; sf += c.fees; sfu += f;
          h += '<tr class="click" data-cl="' + i + '"><td class="sym"><b>' + esc(coin(c.s)) + '</b><small>USDT</small>' + sideTag(c.side) + '</td>' +
            '<td>' + dt(c.opened) + '</td><td>' + dt(c.closed) + '<small>' + held(c.closed - c.opened) + '</small></td><td>' + fpx(c.entry) + '</td><td>' + fpx(c.exit) + '</td><td>' + num(c.size, 2) + '</td>' +
            '<td class="' + cls(c.pnl) + '">' + money(c.pnl) + '</td><td class="neg">−' + num(c.fees, 4) + '</td><td class="' + cls(f) + '">' + money(f, 4) + '</td>' +
            '<td class="' + cls(c.net) + '"><b>' + money(c.net) + '</b><small class="' + cls(c.net) + '">' + pct(c.size ? c.net / c.size : 0) + '</small></td></tr>';
        });
        h += '</tbody><tfoot><tr><td><b>Итого</b></td><td></td><td></td><td></td><td></td><td></td><td class="' + cls(sp) + '">' + money(sp) + '</td><td class="neg">−' + num(sf, 4) + '</td><td class="' + cls(sfu) + '">' + money(sfu, 4) + '</td><td class="' + cls(sn) + '"><b>' + money(sn) + '</b></td></tr></tfoot></table></div>';
      }
    } else {
      var tr = D.trades.filter(function (x) { return x.t >= t0; });
      $('ntr').textContent = '(' + tr.length + ')';
      if (!tr.length) h = '<p class="empty">сделок ' + PNAME[period] + ' нет</p>';
      else {
        h = '<div class="scroll"><table><thead><tr><th>Время</th><th>Контракт</th><th>Направление</th><th>Цена</th><th>Количество</th><th>Сумма, USDT</th></tr></thead><tbody>';
        tr.forEach(function (x) { h += '<tr><td>' + dt(x.t) + '</td><td class="sym"><b>' + esc(coin(x.s)) + '</b><small>USDT</small></td><td class="' + (x.usd > 0 ? 'pos' : 'neg') + '">' + (x.usd > 0 ? 'Покупка' : 'Продажа') + '</td><td>' + fpx(x.px) + '</td><td>' + fqty(Math.abs(x.usd / x.px)) + '</td><td>' + num(Math.abs(x.usd), 2) + '</td></tr>'; });
        h += '</tbody></table></div>' + (D.trades.length >= 200 ? '<p class="foot" style="padding:0 16px 12px">хранятся последние 200 сделок</p>' : '');
      }
    }
    body.innerHTML = h;
  }

  // ---------- position chart
  var kChart = null, kSeries = null, cur = null, iv = '1h';
  function openChart(item, isClosed) {
    var dur = (isClosed ? item.closed : Date.now()) - item.opened;
    iv = dur < 3 * DAY ? '15m' : dur < 20 * DAY ? '1h' : dur < 120 * DAY ? '4h' : '1d';
    cur = { p: item, closed: isClosed };
    $('modal').hidden = false; loadChart();
  }
  function info() {
    var p = cur.p;
    if (cur.closed) return sideTag(p.side) + ' &nbsp;вход ' + fpx(p.entry) + ' · выход ' + fpx(p.exit) + ' · ' + dt(p.opened) + ' → ' + dt(p.closed) + ' · итог <b class="' + cls(p.net) + '">' + money(p.net) + '</b>';
    return sideTag(p.side) + ' &nbsp;вход ' + fpx(p.entry) + ' · цена ' + fpx(p.price) + ' · с ' + dt(p.opened) + ' · PnL <b class="' + cls(p.upnl) + '">' + money(p.upnl) + ' (' + pct(p.roe) + ')</b>';
  }
  function loadChart() {
    var p = cur.p;
    $('mtitle').textContent = coin(p.s) + 'USDT · бессрочный';
    $('minfo').innerHTML = info();
    [].forEach.call(document.querySelectorAll('#ivs button'), function (b) { b.classList.toggle('on', b.getAttribute('data-i') === iv); });
    var box = $('kchart');
    if (kChart) { kChart.remove(); kChart = null; }
    box.innerHTML = '<p class="empty">загрузка свечей…</p>';
    if (!LW) { box.innerHTML = '<p class="empty">библиотека графиков не загрузилась</p>'; return; }
    var want = cur;
    fetch('/klines?s=' + encodeURIComponent(p.s) + '&i=' + iv).then(function (r) { return r.json(); }).then(function (rows) {
      if (want !== cur || $('modal').hidden) return;
      if (!Array.isArray(rows) || !rows.length) { box.innerHTML = '<p class="empty">свечи не получены' + (rows && rows.error ? ': ' + esc(rows.error) : '') + RETRY + '</p>'; return; }
      box.innerHTML = '';
      var d = pxDec(p.entry);
      kChart = LW.createChart(box, chartOpts({ autoSize: true }));
      kSeries = kChart.addCandlestickSeries({ upColor: css('--pos'), downColor: css('--neg'), borderVisible: false, wickUpColor: css('--pos'), wickDownColor: css('--neg'), priceFormat: { type: 'price', precision: d, minMove: Math.pow(10, -d) } });
      var bars = rows.map(function (k) { return { time: ct(k[0]), open: k[1], high: k[2], low: k[3], close: k[4] }; });
      kSeries.setData(bars);
      var leg = [];
      function line(price, color, title, style) { if (!(price > 0)) return; kSeries.createPriceLine({ price: price, color: color, lineWidth: 2, lineStyle: style, axisLabelVisible: true, title: title }); leg.push('<span><i style="border-color:' + color + '"></i>' + title + ' ' + fpx(price) + '</span>'); }
      line(p.entry, css('--accent'), 'Вход', 2);
      if (cur.closed) line(p.exit, css('--warn'), 'Выход', 2);
      line(p.take, css('--pos'), 'Тейк', 0);
      line(p.stop, css('--neg'), 'Стоп', 0);
      if (!p.take && !p.stop) leg.push('<span>стопов и тейков в стратегии нет — позиция закрывается или меняется при ежедневном пересмотре в 00:00 UTC</span>');
      $('mlegend').innerHTML = leg.join('');
      function snap(ms) { var t = ct(ms), b = null; for (var i = 0; i < bars.length && bars[i].time <= t; i++) b = bars[i].time; return b; }
      var mk = [], to = snap(p.opened), tc = cur.closed ? snap(p.closed) : null, long = p.side > 0;
      if (to != null) mk.push({ time: to, position: long ? 'belowBar' : 'aboveBar', color: css('--accent'), shape: long ? 'arrowUp' : 'arrowDown', text: long ? 'Открытие лонг' : 'Открытие шорт' });
      if (tc != null) mk.push({ time: tc, position: long ? 'aboveBar' : 'belowBar', color: css('--warn'), shape: long ? 'arrowDown' : 'arrowUp', text: 'Закрытие' });
      mk.sort(function (a, b) { return a.time - b.time; }); kSeries.setMarkers(mk);
      var span = bars.length > 1 ? bars[1].time - bars[0].time : 3600, from = ct(p.opened) - 40 * span, end = cur.closed ? ct(p.closed) + 20 * span : bars[bars.length - 1].time + 5 * span;
      if (from < bars[0].time) from = bars[0].time;
      var fit = function () { if (kChart && want === cur) kChart.timeScale().setVisibleRange({ from: from, to: end }); };
      fit(); requestAnimationFrame(fit);
    }).catch(function (e) { if (want === cur) box.innerHTML = '<p class="empty">ошибка загрузки свечей: ' + esc(e.message) + RETRY + '</p>'; });
  }
  var RETRY = '<br><br><button class="ibtn" data-retry>Повторить</button>';
  $('kchart').addEventListener('click', function (e) { if (e.target.closest('[data-retry]') && cur) loadChart(); });
  function closeChart() { $('modal').hidden = true; cur = null; if (kChart) { kChart.remove(); kChart = null; } }

  // ---------- events
  $('period').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; period = b.getAttribute('data-p'); store.set('a1t-period', period); drawPeriod(); drawTabs(); };
  $('tabs').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; tab = b.getAttribute('data-t'); store.set('a1t-tab', tab); drawTabs(); };
  $('tabbody').onclick = function (e) { var r = e.target.closest('tr.click'); if (!r) return; if (r.hasAttribute('data-pos')) openChart(D.positions[+r.getAttribute('data-pos')], false); else openChart(D.closed[+r.getAttribute('data-cl')], true); };
  $('ivs').onclick = function (e) { var b = e.target.closest('button'); if (!b || !cur) return; iv = b.getAttribute('data-i'); loadChart(); };
  $('mclose').onclick = closeChart;
  $('modal').onclick = function (e) { if (e.target === $('modal')) closeChart(); };
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('modal').hidden) closeChart(); });
  $('theme').onclick = function () {
    var c = root.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'), n = c === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', n); store.set('a1t-theme', n); restyle();
  };
  function restyle() { if (eqChart) { eqChart.remove(); eqChart = null; } drawPeriod(); if (cur) loadChart(); }

  function refresh() {
    fetch('/term.json', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) {
      D = d; drawAccount(); drawPeriod(); drawTabs();
      $('foot').textContent = 'Бумажный счёт, реальных ордеров нет. Состояние: ' + d.status + '. Портфель пересматривается раз в сутки после 00:00 UTC по дневным данным (последняя закрытая свеча — ' + d.dataDay + '); в целевом портфеле ' + d.targetN + ' монет, сделки меньше $5 пропускаются. Комиссия и проскальзывание 0,1% на сделку; фандинг — по фактическим выплатам. Время на странице — местное.';
    }).catch(function () { $('live').className = 'live'; $('live').lastChild.textContent = 'нет связи с монитором'; });
  }
  refresh(); setInterval(refresh, 10000);
  setInterval(function () { if (D) drawAccount(); }, 30000);
})();
