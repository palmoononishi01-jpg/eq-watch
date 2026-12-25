/* =============================================================
   JMAP Forecast ― 「起きやすい場所」の見通し・過去の実績・答え合わせ
   データは window.JMAP_FORECAST（forecast.py が作る）。null なら関連UIを全部出さない
   ============================================================= */
window.JMAP_FC = (function () {
  var F = window.JMAP_FORECAST || null;
  var NAMES = {
    m5_7d : '🎯 起きやすい場所（7日以内・M5以上）',
    m6_30d: '🎯 起きやすい場所（30日以内・M6以上）',
  };
  /* 低→高。青〜赤の熱ストレス、黄・橙のマーカーと混ざらない紫〜桃の系統 */
  var COLORS  = ['#6f55c9', '#a855d6', '#ec5fb4', '#ffb3a7'];
  var OPACITY = [0.30, 0.38, 0.46, 0.60];
  var cur = 'm5_7d', shownReviews = 8, breaks = {}, index = {};

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function num(v, d) { return String(parseFloat((v * 100).toFixed(d))); }
  /* 見通しの確率: 1%未満は細かく言わない */
  function prob(p) { return p < 0.01 ? '1%未満' : '約' + num(p, p < 0.1 ? 1 : 0) + '%'; }
  function whole(v) { return Math.round(v * 100) + '%'; }
  function ratioHtml(r) {
    return r >= 1.5 ? '<b class="fc-up">普段の約' + r.toFixed(1) + '倍</b>'
         : r >= 1.2 ? '普段の約' + r.toFixed(1) + '倍' : '普段どおり';
  }
  function cond(P) { return P.horizon_days + '日以内に M' + P.mag + '以上'; }
  function jst(ms) { return new Date(ms + 9*3600000).toISOString().slice(0,16).replace('T',' '); }
  function placeName(lat, lon) { return JMAP_GEO.nearestPlace(lat, lon); }
  function key(lat, lon) { return Math.floor(lat / F.cell) + ',' + Math.floor(lon / F.cell); }

  /* 色の境目: 最大値の 1/2, 1/4, 1/8, 1/16（対数の段階）を1桁に丸める。それより低い所は描かない */
  function makeBreaks(P) {
    var max = P.cells.reduce(function(m, c){ return Math.max(m, c[2]); }, 0);
    return [16, 8, 4, 2].map(function(d){ return Number((max / d).toPrecision(1)); });
  }

  function buildLayer(map, k) {
    var P = F.products[k], b = breaks[k], half = F.cell / 2, g = L.layerGroup();
    var renderer = L.canvas({ pane: 'jmap-fc' });
    P.cells.forEach(function(c) {
      var i = b.filter(function(t){ return c[2] >= t; }).length - 1;
      if (i < 0) return;
      L.rectangle([[c[0]-half, c[1]-half], [c[0]+half, c[1]+half]], {
        renderer: renderer, pane: 'jmap-fc', interactive: false,
        stroke: false, fillColor: COLORS[i], fillOpacity: OPACITY[i],
      }).addTo(g);
    });
    return g;
  }

  /* 地図のその場所の見通し（表示中の層のもの。無ければ空文字） */
  function popupHtml(lat, lon) {
    if (!F) return '';
    return Object.keys(NAMES).filter(function(k){ return JMAP_LAYERS.isShown(NAMES[k]); }).map(function(k) {
      var c = index[k][key(lat, lon)], P = F.products[k];
      return c ? '<div class="fc-pop">この付近（約150km四方）で<br>' + cond(P) + ': <b>' + prob(c[2]) + '</b>（' + ratioHtml(c[3]) + '）</div>' : '';
    }).join('');
  }

  /* 表示する見通しを切り替える。k=null は地図の塗りだけ消す */
  function select(k) {
    if (k) cur = k;
    Object.keys(NAMES).forEach(function(n) {
      if (n === k) JMAP_LAYERS.showLayer(NAMES[n]); else JMAP_LAYERS.hideLayer(NAMES[n]);
    });
    renderTop(); renderHit(); syncControl();
  }

  function segHtml(withOff) {
    return '<div class="seg" role="group" aria-label="見通しの種類">' + Object.keys(NAMES).map(function(k) {
      var P = F.products[k];
      return '<button type="button" data-fc="' + k + '">' + P.horizon_days + '日・M' + P.mag + '以上</button>';
    }).join('') + (withOff ? '<button type="button" data-fc="">消す</button>' : '') + '</div>';
  }

  function syncControl() {
    var on = Object.keys(NAMES).filter(function(k){ return JMAP_LAYERS.isShown(NAMES[k]); });
    document.querySelectorAll('[data-fc]').forEach(function(b) {
      var k = b.getAttribute('data-fc');
      var inMap = !!b.closest('#jmap-fc-ctl');
      b.setAttribute('aria-pressed', String(inMap ? (k ? on.indexOf(k) >= 0 : !on.length) : k === cur));
    });
    document.querySelectorAll('#jmap-layer-cats input[data-layer]').forEach(function(cb) {
      Object.keys(NAMES).forEach(function(k) {
        if (cb.getAttribute('data-layer') === NAMES[k]) cb.checked = on.indexOf(k) >= 0;
      });
    });
    var b = breaks[on[0] || cur], lg = $('jmap-fc-legend');
    lg.innerHTML = b.map(function(t, i) {
      return '<span><i style="background:' + COLORS[i] + '"></i>' + num(t, 1) + '%〜</span>';
    }).join('');
    lg.style.visibility = on.length ? '' : 'hidden';
  }

  function renderTop() {
    var P = F.products[cur];
    $('jmap-fc-top').innerHTML = P.top.map(function(t, i) {
      return '<li><button type="button" class="row-btn" data-top="' + i + '">' +
        '<span class="row-rank">' + (i + 1) + '</span>' +
        '<span class="row-main">' + esc(placeName(t.lat, t.lon)) + (t.region ? '<small>' + esc(t.region) + '</small>' : '') + '</span>' +
        '<span class="row-val"><b>' + prob(t.p) + '</b><small>' + ratioHtml(t.ratio) + '</small></span>' +
      '</button></li>';
    }).join('');
    $('jmap-fc-cond').textContent = '約150km四方ごとに、これから' + cond(P) + 'が起きる割合の見通し（' + jst(Date.parse(F.updated)) + ' JST 時点）';
  }

  function renderHit() {
    var P = F.products[cur], h = P.hit, y = F.validated_from.slice(0,4);
    var max = Math.max.apply(null, P.calibration.map(function(c){ return Math.max(c.predicted, c.observed); }));
    var pc  = function(v){ return num(v, v < 0.01 ? 2 : 1) + '%'; };
    $('jmap-fc-hit').innerHTML =
      '<p>' + y + '年以降の M' + P.mag + '以上 ' + P.events_tested + '件のうち、前日の時点で「全国の上位10%の場所」に入っていたのは <b>' + whole(h.top10.full) + '</b>' +
      '（上位1%なら ' + whole(h.top1.full) + '、上位5%なら ' + whole(h.top5.full) + '）。' +
      '長年の起きやすさだけの地図だと上位10%で ' + whole(h.top10.base_only) +
      (h.top10.full > h.top10.base_only ? ' なので、最近の活動を見る分だけ上積みがあります。' : ' です。') + '</p>' +
      (P.mag >= 6 ? '<p class="note">M' + P.mag + '以上は検証できた件数が' + P.events_tested + '件と少なく、誤差の大きい参考値です。</p>' : '') +
      '<table class="calib"><caption>出した確率と、実際に起きた割合</caption><thead><tr><th scope="col">出した確率</th><th scope="col">実際</th><th aria-hidden="true"></th></tr></thead><tbody>' +
      P.calibration.map(function(c) {
        return '<tr><td>約' + pc(c.predicted) + '</td><td>' + pc(c.observed) + '</td><td aria-hidden="true">' +
          '<i class="b-pred" style="width:' + (c.predicted / max * 100).toFixed(1) + '%"></i><i class="b-obs" style="width:' + (c.observed / max * 100).toFixed(1) + '%"></i></td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="note">大きな地震がいつ・どこで起きるかを言い当てることはできません。起きやすい場所の濃淡を示すものです。</p>';
  }

  function verdict(pct) {
    return pct < 10 ? ['v-hit', '◎', '上位に入っていた'] : pct >= 30 ? ['v-miss', '▲', '見通しでは目立っていなかった'] : ['v-mid', '○', '中くらいだった'];
  }

  function reviewPlace(r) { return /[A-Za-z]/.test(r.place) || !r.place ? placeName(r.lat, r.lon) : r.place; }

  function reviewText(r) {
    return '前日の見通し: 7日以内M5以上 ' + prob(r.p_before) + '・全国の上位' + r.top_pct + '%';
  }

  function renderReview() {
    var s = F.review_summary, more = F.review.length - shownReviews;
    $('jmap-rv-sum').innerHTML = '直近' + s.days + '日の M5以上 <b>' + s.m5_count + '件</b>のうち、前日に上位10%だったのは <b>' + s.m5_in_top10 + '件</b>';
    $('jmap-rv-list').innerHTML = F.review.slice(0, shownReviews).map(function(r, i) {
      var v = verdict(r.top_pct);
      return '<li><button type="button" class="row-btn" data-rv="' + i + '">' +
        '<span class="row-main">' + esc(reviewPlace(r)) + '<small>' + jst(r.time_ms).slice(5).replace('-','/') + '・深さ' + r.depth + 'km</small>' +
        '<small>' + reviewText(r) + '</small><small class="' + v[0] + '">' + v[1] + ' ' + v[2] + '</small></span>' +
        '<span class="row-val"><b>M' + r.mag.toFixed(1) + '</b></span></button></li>';
    }).join('');
    $('jmap-rv-more').hidden = more <= 0;
    $('jmap-rv-more').textContent = '残り' + more + '件を表示';
  }

  function openAt(lat, lon, html) {
    var map = JMAP_LAYERS.getMap();
    document.body.classList.remove('sheet-full');
    map.setView([lat, lon], 7, { animate: false });
    L.popup({ maxWidth: 260 }).setLatLng([lat, lon]).setContent(html).openOn(map);
  }

  function init(map) {
    if (!F) { document.body.classList.add('no-fc'); return; }
    var pane = map.createPane('jmap-fc');
    pane.style.zIndex = 350;              /* 背景より上、マーカー・熱ストレスより下 */
    pane.style.pointerEvents = 'none';
    var ovl = JMAP_LAYERS.getOverlays();
    Object.keys(NAMES).forEach(function(k) {
      breaks[k] = makeBreaks(F.products[k]);
      index[k]  = {};
      F.products[k].cells.forEach(function(c){ index[k][key(c[0], c[1])] = c; });
      ovl[NAMES[k]] = buildLayer(map, k);
    });
    $('jmap-fc-seg').innerHTML = segHtml(false);
    $('jmap-fc-ctl').innerHTML = '<div class="fc-ttl">起きやすさの見通し</div>' + segHtml(true) + '<div id="jmap-fc-legend"></div>';
    renderTop(); renderHit(); renderReview(); syncControl();

    map.on('layeradd layerremove', function(e) {
      if (e.layer === ovl[NAMES.m5_7d] || e.layer === ovl[NAMES.m6_30d]) syncControl();
    });
    document.addEventListener('click', function(e) {
      var b = e.target.closest ? e.target.closest('[data-fc],[data-top],[data-rv],#jmap-rv-more') : null;
      if (!b) return;
      if (b.hasAttribute('data-fc')) select(b.getAttribute('data-fc') || null);
      else if (b.hasAttribute('data-top')) {
        var t = F.products[cur].top[+b.getAttribute('data-top')];
        select(cur);
        openAt(t.lat, t.lon, '<b>' + esc(placeName(t.lat, t.lon)) + '</b>' + popupHtml(t.lat, t.lon));
      } else if (b.hasAttribute('data-rv')) {
        var r = F.review[+b.getAttribute('data-rv')], v = verdict(r.top_pct);
        openAt(r.lat, r.lon, '<b>' + esc(reviewPlace(r)) + ' M' + r.mag.toFixed(1) + '</b><br>' + jst(r.time_ms) + ' JST・深さ' + r.depth + 'km<br>' +
          reviewText(r) + '<br>' + v[1] + ' ' + v[2]);
      } else { shownReviews = F.review.length; renderReview(); }
    });
  }

  return { init: init, popupHtml: popupHtml, NAMES: NAMES };
})();
