/* =============================================================
   JMAP UI Controller  ―  モード切替・パネル描画・マップ操作
   ============================================================= */
(function () {
  var currentMode    = 'normal';
  var currentTblTab  = 'rank60';   /* テーブルタブ: rank60 / rankdate / rank7 */
  var _attnRectGroup = null;       /* 注意度矩形オーバーレイ */

  /* ----------------------------------------------------------
     Layer categories for right panel
  ---------------------------------------------------------- */
  var LAYER_CATS = [
    {
      id: 'fc', label: '起きやすい場所', open: true,
      items: [
        { name: '🎯 起きやすい場所（7日以内・M5以上）',  label: '7日以内・M5以上' },
        { name: '🎯 起きやすい場所（30日以内・M6以上）', label: '30日以内・M6以上' },
      ]
    },
    {
      id: 'eq', label: '🔴 地震マーカー', open: true,
      items: [
        { name: '🔵 M1.0〜2.9 地震（30日）',        label: 'M1.0〜2.9' },
        { name: '🟡 M3.0〜4.9 地震（30日）',        label: 'M3.0〜4.9' },
        { name: '💥 M5.0+ 地震（30日）',            label: 'M5.0+（大地震）' },
        { name: '📅 30日タイムライン（スライダー）',  label: '30日スライダー' },
        { name: '🔥 地殻熱ストレス（30日累計）',      label: '熱ストレス累積' },
      ]
    },
    {
      id: 'heat', label: '🌡 熱異常レイヤー', open: false,
      items: [
        { name: '🌡 地表温度（昼・MODIS）', label: '地表温度（昼）' },
        { name: '🌙 地表温度（夜・MODIS）', label: '地表温度（夜）' },
        { name: '🌊 海面水温（SST）',       label: '海面水温（SST）' },
      ]
    },
    {
      id: 'geo', label: '🗾 地盤・火山', open: false,
      items: [
        { name: '♨ 地熱地帯・温泉（国内）',  label: '地熱地帯・温泉' },
        { name: '🌋 活火山（気象庁常時観測）', label: '活火山' },
        { name: '🗺 プレート境界（概略）',    label: 'プレート境界' },
      ]
    },
    {
      id: 'base', label: '🗺 ベースマップ', open: false,
      isBase: true,
      items: [
        { name: 'Dark（推奨）',   label: 'ダーク（推奨）' },
        { name: 'OpenStreetMap', label: 'OpenStreetMap' },
      ]
    },
  ];

  /* ----------------------------------------------------------
     Utilities
  ---------------------------------------------------------- */
  function isMobile() {
    return window.matchMedia('(max-width:899px),(max-height:500px)').matches;
  }

  function esc(s) {
    return String(s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  /* 端末のタイムゾーンに依存しない JST 表記 "YYYY-MM-DD HH:MM" */
  function jstText(ms) {
    return new Date(ms + 9*3600000).toISOString().slice(0,16).replace('T',' ');
  }

  function updatedText(meta) {
    var t = Date.parse(meta.updated_at);
    return isNaN(t) ? '' : jstText(t) + ' JST';
  }

  /* タイムラインの選択日時（ラベルは JST の "YYYY-MM-DD HH:MM"）→ epoch ms。読めなければ null */
  function selectedMs() {
    var el = document.querySelector('.timecontrol-date');
    var t  = el ? Date.parse(el.textContent.trim().replace(' ','T') + ':00+09:00') : NaN;
    return isNaN(t) ? null : t;
  }

  /* ----------------------------------------------------------
     Heatmap zoom-adaptive radius
  ---------------------------------------------------------- */
  function radiusForZoom(zoom) {
    return Math.min(90, Math.max(8, Math.round(18 * Math.pow(1.5, zoom - 6))));
  }

  function updateHeatRadius() {
    var map = JMAP_LAYERS.getMap();
    if (!map) return;
    var r = radiusForZoom(map.getZoom());
    map.eachLayer(function(layer) {
      if (layer._baseLayer && layer._baseLayer._heatmap &&
          typeof layer._baseLayer._heatmap.configure === 'function') {
        layer._baseLayer._heatmap.configure({ radius: r });
        if (typeof layer._update === 'function') layer._update();
      }
      else if (layer._heatmap && typeof layer._heatmap.configure === 'function') {
        layer._heatmap.configure({ radius: r });
      }
      if (typeof layer.setOptions === 'function' && layer._latlngs) {
        layer.setOptions({ radius: r });
      }
    });
  }

  /* ----------------------------------------------------------
     Attention region rectangles on map
  ---------------------------------------------------------- */
  function drawAttentionRegions(map, allScored) {
    /* リージョン四角オーバーレイは非表示 */
    if (_attnRectGroup) _attnRectGroup.clearLayers();
  }

  /* ----------------------------------------------------------
     Timeline bar ─ Leaflet タイムコントロールを移動
  ---------------------------------------------------------- */
  function initTimelineBar() {
    var bar = document.getElementById('jmap-timeline-bar');
    if (!bar) return;
    function tryMove() {
      var ctrl = document.querySelector('.leaflet-bar-timecontrol');
      if (!ctrl) { setTimeout(tryMove, 250); return; }
      bar.insertBefore(ctrl, bar.firstChild);

      /* 全件表示ボタン */
      if (!document.getElementById('jmap-all-btn')) {
        var allBtn = document.createElement('button');
        allBtn.id        = 'jmap-all-btn';
        allBtn.className = 'jmap-all-btn';
        allBtn.textContent = '30日全期間表示';
        allBtn.title     = 'タイムラインに関係なく過去30日の地震をすべて表示';
        allBtn.addEventListener('click', function() { JMAP_UI.toggleAllDisplay(); });
        bar.appendChild(allBtn);
      }

      var bl = document.querySelector('.leaflet-bottom.leaflet-left');
      if (bl) {
        var visible = Array.from(bl.children).filter(function(c){
          return c !== ctrl && c.offsetWidth > 0;
        });
        if (visible.length === 0) bl.style.display = 'none';
      }
    }
    tryMove();
  }

  /* ----------------------------------------------------------
     Timeline sync (dynamic markers + heat)
  ---------------------------------------------------------- */
  function setupTimelineSync(map) {
    var animEqLayer = L.layerGroup().addTo(map);
    var animHeat = (typeof L.heatLayer === 'function')
      ? L.heatLayer([], { radius:18, blur:15, minOpacity:0.15,
          gradient:{'0.0':'#000080','0.3':'#0000ff','0.5':'#00ffff',
                    '0.7':'#ffff00','1.0':'#ff0000'} })
      : null;
    if (animHeat) animHeat.addTo(map);

    JMAP_LAYERS.hideLayer('💥 M5.0+ 地震（30日）');
    JMAP_LAYERS.hideLayer('🟡 M3.0〜4.9 地震（30日）');
    JMAP_LAYERS.hideLayer('🔥 地殻熱ストレス（30日累計）');

    var FULL_MS  = 86400000;
    var FADE_MS  = 43200000;
    var TOTAL_MS = FULL_MS + FADE_MS;
    var _wmsTimer = null;

    window.JMAP_ANIM_HEAT = animHeat;

    function isM5Checked() {
      var cb = document.querySelector('[data-layer="💥 M5.0+ 地震（30日）"]');
      return !cb || cb.checked;
    }
    function isM3Checked() {
      var cb = document.querySelector('[data-layer="🟡 M3.0〜4.9 地震（30日）"]');
      return cb && cb.checked;
    }
    function isHeatChecked() {
      var cb = document.querySelector('[data-layer="🔥 地殻熱ストレス（30日累計）"]');
      return !cb || cb.checked;
    }

    /* NASA 画像の日付(UTC)。1〜2日前は未着・欠けが多く、3日前なら昼夜・海面水温とも揃う（2026-12-25 実測） */
    var NASA_LAG_MS = 3 * 86400000;
    function nasaDate(t) {
      return new Date(Math.min(t, Date.now() - NASA_LAG_MS)).toISOString().slice(0,10);
    }

    function refreshMarkers() {
      if (window.JMAP_ALL_DISPLAY) {
        animEqLayer.clearLayers();
        if (animHeat) animHeat.setLatLngs([]);
        return;
      }
      JMAP_LAYERS.hideLayer('💥 M5.0+ 地震（30日）');
      JMAP_LAYERS.hideLayer('🟡 M3.0〜4.9 地震（30日）');
      JMAP_LAYERS.hideLayer('🔥 地殻熱ストレス（30日累計）');

      animEqLayer.clearLayers();
      if (animHeat) animHeat.setLatLngs([]);

      var t = selectedMs();
      if (!t) return;
      var flat     = window.JMAP_EQ_FLAT || [];
      var showM5   = isM5Checked();
      var showM3   = isM3Checked();
      var showHeat = isHeatChecked();
      var heatPts  = [];

      flat.forEach(function(eq) {
        var dt = t - eq.time_ms;
        if (dt < 0) return;
        if (showHeat) heatPts.push([eq.lat, eq.lon, eq.w]);
        if (dt > TOTAL_MS) return;
        var alpha = dt <= FULL_MS ? 1 : Math.max(0.1, 1-(dt-FULL_MS)/FADE_MS);

        function xIcon(color, mag) {
          var fs = Math.max(10, Math.round(mag * 5));
          return L.divIcon({
            html: '<span style="color:'+color+';font-size:'+fs+'px;font-weight:900;'+
                  'text-shadow:0 0 2px #000,0 0 5px #000;line-height:1;'+
                  'display:block;opacity:'+alpha+';">✕</span>',
            iconSize: [fs, fs],
            iconAnchor: [fs/2, fs/2],
            className: 'jmap-eq-xmark',
          });
        }

        if (eq.mag >= 5.0 && showM5) {
          var c = eq.mag>=7?'#ff0000':eq.mag>=6?'#ff6600':'#ffd700';
          L.marker([eq.lat,eq.lon], {icon: xIcon(c, eq.mag)})
            .bindTooltip('M'+eq.mag.toFixed(1)+' / '+eq.depth+'km')
            .addTo(animEqLayer);
        } else if (eq.mag>=3.0 && eq.mag<5.0 && showM3) {
          var cc = eq.mag>=4.0?'#ddaa00':'#88aaff';
          L.marker([eq.lat,eq.lon], {icon: xIcon(cc, eq.mag)})
            .bindTooltip('M'+eq.mag.toFixed(1)+' / '+eq.depth+'km')
            .addTo(animEqLayer);
        }
      });

      if (animHeat) animHeat.setLatLngs(showHeat ? heatPts : []);

      /* MODIS WMS TIME 更新 */
      clearTimeout(_wmsTimer);
      _wmsTimer = setTimeout(function() {
        /* 非表示の層にも入れておく（後から表示しても選択日になる）。同じ日なら読み直さない */
        var ds = nasaDate(t), ovl = JMAP_LAYERS.getOverlays();
        Object.keys(ovl).forEach(function(name) {
          var layer = ovl[name];
          if (layer.wmsParams && layer.wmsParams.TIME !== ds) layer.setParams({ TIME: ds });
        });
      }, 300);

      /* 選択日タブが開いていれば再描画 */
      if (currentTblTab === 'rankdate') renderTable('rankdate');
    }

    window.JMAP_REFRESH_MARKERS = refreshMarkers;

    /* スライダー・コマ送り・再生のどれでも日付ラベルが変わるので、ここ1か所で更新する */
    function watchDateLabel() {
      var el = document.querySelector('.timecontrol-date');
      if (!el) { setTimeout(watchDateLabel, 300); return; }
      new MutationObserver(refreshMarkers)
        .observe(el, { childList:true, characterData:true, subtree:true });
      refreshMarkers();
    }
    watchDateLabel();

    /* Leaflet スライダーをネイティブ range input で置換（ドラッグ不具合対策） */
    (function injectCustomSlider() {
      function tryInject() {
        var tdEl = document.querySelector('.timecontrol-slider.timecontrol-dateslider');
        var td   = map.timeDimension;
        if (!tdEl || !td) { setTimeout(tryInject, 300); return; }
        var times = typeof td.getAvailableTimes==='function' ? td.getAvailableTimes() : [];
        if (!times.length) { setTimeout(tryInject, 300); return; }

        var max = times.length - 1;
        /* Leaflet スライダー非表示（CSSで隠す） */
        tdEl.style.display = 'none';

        /* タイムラインバーに range input を直接追加（スマホ2段目対応） */
        var bar = document.getElementById('jmap-timeline-bar');
        var existing = document.getElementById('jmap-td-range');
        if (!existing && bar) {
          var inp = document.createElement('input');
          inp.type = 'range'; inp.id = 'jmap-td-range';
          inp.min = '0'; inp.max = String(max); inp.value = String(max);
          /* タブの前に挿入してスライダーが中央に来るようにする */
          var tabs = document.getElementById('jmap-tbl-tabs');
          if (tabs && tabs.parentNode === bar) {
            bar.insertBefore(inp, tabs);
          } else {
            bar.appendChild(inp);
          }
        }
        var input = document.getElementById('jmap-td-range');

        /* ドラッグ / クリック → timeDimension 更新 */
        input.addEventListener('input', function() {
          if (typeof td.setCurrentTimeIndex==='function') {
            td.setCurrentTimeIndex(parseInt(this.value, 10));
          }
        });

        /* 再生中のコマ進行 → スライダー同期 */
        td.on('timeload', function() {
          if (typeof td.getCurrentTimeIndex==='function') {
            input.value = td.getCurrentTimeIndex();
          }
        });

        /* 初期位置を最新（末尾）にセット */
        if (typeof td.setCurrentTimeIndex==='function') {
          td.setCurrentTimeIndex(max);
          refreshMarkers();
        }
      }
      setTimeout(tryInject, 0);
    })();

    /* 再生速度を5fpsに設定 */
    var _spdCnt=0, _spdTimer=null, _userTouchedSpeed=false;
    document.addEventListener('mousedown', function(e) {
      if (e.target && typeof e.target.closest==='function' &&
          e.target.closest('.timecontrol-speed')) {
        _userTouchedSpeed=true;
        if (_spdTimer) { clearInterval(_spdTimer); _spdTimer=null; }
      }
    }, {once:false});
    _spdTimer=setInterval(function(){
      _spdCnt++;
      if (_userTouchedSpeed||_spdCnt>=40) {
        clearInterval(_spdTimer); _spdTimer=null; return;
      }
      var knob=document.querySelector('.timecontrol-speed .slider .knob');
      var sld =document.querySelector('.timecontrol-speed .slider');
      var spn =document.querySelector('.timecontrol-speed .speed');
      if (knob && sld && sld.offsetWidth>0) {
        knob.style.transform='translate3d('+sld.offsetWidth+'px,0px,0px)';
        if (spn) spn.textContent='5fps';
        var td=map.timeDimension;
        if (td) {
          if (typeof td.setTransitionTime==='function') td.setTransitionTime(200);
          if (td._player&&typeof td._player.setTransitionTime==='function')
            td._player.setTransitionTime(200);
        }
      }
    }, 250);
  }

  /* ----------------------------------------------------------
     Init
  ---------------------------------------------------------- */
  function init() {
    if (!window.JMAP_EQ_FLAT || !window.JMAP_SCORE) {
      setTimeout(init, 400);
      return;
    }
    var results = JMAP_SCORE.scoreAll(JMAP_EQ_FLAT);
    renderStatus(results);
    renderSummaryCards(results);
    renderLeft(results);
    renderRight();
    renderLocationCards();
    renderLocList();
    bindTabs();
    bindSections();
    initClickHandler();
    initTimelineBar();
    initMapClickHint();
    /* 凡例を初期折りたたみ */
    var legBody  = document.getElementById('jmap-legend-body');
    var legArrow = document.getElementById('jmap-legend-toggle');
    if (legBody)  legBody.style.display = 'none';
    if (legArrow) legArrow.textContent  = '▶';

    if (JMAP_LAYERS.getMap()) JMAP_FC.init(JMAP_LAYERS.getMap());

    setTimeout(function(){
      JMAP_LAYERS.applyNormalMode();
      var m = JMAP_LAYERS.getMap();
      if (m) {
        m.invalidateSize();
        m.on('zoomend', updateHeatRadius);
        setupTimelineSync(m);
        syncCheckboxes();
        drawAttentionRegions(m, results);
      }
    }, 0);

    /* テーブルタブのデータ初期描画 */
    renderTable('rank60');
  }

  /* ----------------------------------------------------------
     Status Bar
  ---------------------------------------------------------- */
  function renderStatus(results) {
    var meta   = window.JMAP_META || {};
    var updAt  = updatedText(meta);
    var highN  = JMAP_SCORE.highCount(results);

    var metaEl = document.getElementById('jmap-meta');
    if (metaEl) metaEl.innerHTML =
      '<span class="js">|</span> 更新 <b>' + esc(updAt) + '</b>' +
      ' <span class="js">|</span> M2.0+ <b>' + (meta.eq_count||'―') + '</b>件';

    var lvlEl = document.getElementById('jmap-alert-bar');
    if (lvlEl) {
      var overall = JMAP_SCORE.overallLevel(results);
      var cls = overall==='高注意'?'abadge-high':overall==='注意'?'abadge-attention':
                overall==='変化あり'?'abadge-change':'abadge-normal';
      lvlEl.innerHTML = '全国注意度 <span class="abadge '+cls+'">'+overall+'</span>';
    }
  }

  /* ----------------------------------------------------------
     Summary Cards (左パネル上部)
  ---------------------------------------------------------- */
  function renderSummaryCards(results) {
    var el = document.getElementById('jmap-summary-cards');
    if (!el) return;
    var meta   = window.JMAP_META || {};
    var flat   = window.JMAP_EQ_FLAT || [];
    var now    = Date.now();
    var h24ms  = 86400000;
    var m3_24h = flat.filter(function(e){ return e.mag>=3.0 && (now-e.time_ms)<h24ms; }).length;
    var overall= JMAP_SCORE.overallLevel(results);
    var highN  = JMAP_SCORE.highCount(results);
    var attnN  = JMAP_SCORE.attentionCount(results);
    var ovCls  = overall==='高注意'?'lv-high':overall==='注意'?'lv-attention':
                 overall==='変化あり'?'lv-change':'lv-normal';
    var updAt  = updatedText(meta);

    el.innerHTML =
      '<div class="summary-cards">' +
        '<div class="scard scard-level">' +
          '<div class="scard-lbl">全国注意度</div>' +
          '<div class="scard-val '+ovCls+'">'+esc(overall)+'</div>' +
        '</div>' +
        '<div class="scard">' +
          '<div class="scard-lbl">高注意エリア</div>' +
          '<div class="scard-val scard-num '+(highN>0?'lv-high':'lv-normal')+'">'+(highN||0)+'</div>' +
        '</div>' +
        '<div class="scard">' +
          '<div class="scard-lbl">24時間 M3+</div>' +
          '<div class="scard-val scard-num">'+(m3_24h||0)+'</div>' +
        '</div>' +
      '</div><p class="note scard-time">最終更新 '+esc(updAt)+'</p>' + scoreHelpHtml();
  }

  function rateText(v) { return (v * 100).toFixed(1) + '%'; }

  /* 「注意度の見方」— 数値は較正表から。較正表が無ければ出さない */
  function scoreHelpHtml() {
    var c = window.JMAP_CALIB;
    if (!c) return '';
    return '<details class="score-help"><summary>注意度の見方</summary>' +
      '<p>注意度は、その地域の最近の地震活動（M'+c.min_mag+'以上）が、'+c.data_from.slice(0,4)+'年からの記録と比べてどれくらい珍しいかを示します。予知ではありません。</p>' +
      '<p>過去の実績（'+c.validated_from.slice(0,4)+'年以降で検証）: その後'+c.horizon_days+'日以内にM'+c.target_mag+'以上が起きた割合</p>' +
      '<ul>' + ['通常','変化あり','注意','高注意'].map(function(n,i){
        return '<li><span>'+n+'</span><b>'+rateText(c.level_rate[i])+'</b></li>';
      }).join('') + '<li><span>全地域の平均</span><b>'+rateText(c.base_rate)+'</b></li></ul>' +
      '<p>地域によって普段の起きやすさは大きく違います。</p>' +
    '</details>';
  }

  /* ----------------------------------------------------------
     Location Cards (登録地点) ─ 左パネル表示（要約）
  ---------------------------------------------------------- */
  function renderLocationCards() {
    var el = document.getElementById('jmap-location-cards');
    if (!el) return;
    var locs = window.JMAP_NOTIFY ? JMAP_NOTIFY.getLocs() : [];
    if (!locs.length) { el.innerHTML=''; return; }

    var cards = locs.map(function(loc) {
      var a = JMAP_NOTIFY.getAlertData(loc);
      var area    = a.inRadius || a.nearest;
      var distStr = area ? '約'+area.distKm+'km' : '―';
      var inRad   = !!a.inRadius;
      var clsBorder = a.condMatch ? 'lcard-match' : '';
      var barHtml = a.alertScore > 0
        ? '<div class="lcard-bar-wrap"><div class="lcard-bar" style="width:'+a.alertScore+'%;background:'+a.alertColor+';"></div></div>' : '';
      var areaHtml = area
        ? '<div class="lcard-area-info '+(inRad?'lcard-area-in':'lcard-area-out')+'">' +
          '<span class="lcard-aname">'+(area.area.region.icon||'')+'&thinsp;'+esc(area.area.region.name)+'</span>' +
          '<span class="lcard-adist">'+(inRad?'⊙ ':'↗ ')+distStr+'</span></div>' : '';
      return '<div class="lcard '+clsBorder+'">' +
        '<div class="lcard-head">' +
          '<span class="lcard-name">'+esc(loc.name)+'</span>' +
          '<span class="lcard-badge '+a.alertCls+'">'+esc(a.alertLevel)+'</span>' +
          '<span class="lcard-score-num">'+a.alertScore+'点</span>' +
        '</div>' +
        '<div class="lcard-place">'+esc(loc.pref)+(loc.city?' '+esc(loc.city):'')+'</div>' +
        barHtml + areaHtml +
        (a.condMatch ? '<div class="lcard-match-badge">🔔 通知条件に一致</div>' : '') +
      '</div>';
    });
    el.innerHTML = '<div class="lcard-section-hdr">📌 登録地点</div>' +
                   '<div class="lcards">'+cards.join('')+'</div>';
  }

  function _condLabel(cond) {
    return cond==='high'?'高注意のみ': cond==='change'?'変化あり以上': '注意以上';
  }

  /* ----------------------------------------------------------
     通知パネル: 地点カード一覧（追加・編集・削除）
  ---------------------------------------------------------- */
  function renderLocList() {
    var el = document.getElementById('jmap-loc-list');
    if (!el) return;
    var locs = window.JMAP_NOTIFY ? JMAP_NOTIFY.getLocs() : [];
    if (!locs.length) {
      el.innerHTML = '<div class="loc-empty">地点が登録されていません</div>';
      return;
    }
    var html = '';
    locs.forEach(function(loc) {
      var a = JMAP_NOTIFY.getAlertData(loc);
      html += '<div class="loc-card" id="loccard-'+loc.id+'">' +
        '<div class="loc-card-head">' +
          '<span class="loc-card-name">'+esc(loc.name)+'</span>' +
          '<span class="loc-card-place">'+esc(loc.pref)+(loc.city?' '+esc(loc.city):'')+'</span>' +
          '<span class="loc-card-badge '+a.alertCls+'">'+esc(a.alertLevel)+'</span>' +
        '</div>' +
        '<div class="loc-card-actions">' +
          '<button class="loc-btn-edit" onclick="JMAP_UI.openLocEditor(\''+loc.id+'\')">編集</button>' +
          '<button class="loc-btn-del" onclick="JMAP_UI.deleteLocConfirm(\''+loc.id+'\')">削除</button>' +
          '<button class="loc-btn-test" onclick="JMAP_NOTIFY.testFor(\''+loc.id+'\')">テスト通知</button>' +
        '</div>' +
      '</div>';
    });
    el.innerHTML = html;
  }

  /* ----------------------------------------------------------
     地点エディタ（追加/編集インラインフォーム）
  ---------------------------------------------------------- */
  var PREFS = ['北海道','青森県','岩手県','宮城県','秋田県','山形県','福島県',
    '茨城県','栃木県','群馬県','埼玉県','千葉県','東京都','神奈川県',
    '新潟県','富山県','石川県','福井県','山梨県','長野県','岐阜県',
    '静岡県','愛知県','三重県','滋賀県','京都府','大阪府','兵庫県',
    '奈良県','和歌山県','鳥取県','島根県','岡山県','広島県','山口県',
    '徳島県','香川県','愛媛県','高知県','福岡県','佐賀県','長崎県',
    '熊本県','大分県','宮崎県','鹿児島県','沖縄県'];

  function _openLocEditor(id) {
    var existing = document.getElementById('jmap-loc-editor');
    if (existing) existing.remove();

    var loc = null;
    if (id && window.JMAP_NOTIFY) {
      var locs = JMAP_NOTIFY.getLocs();
      loc = locs.filter(function(l){ return l.id===id; })[0] || null;
    }

    var prefOpts = PREFS.map(function(p) {
      return '<option value="'+p+'"'+(loc&&loc.pref===p?' selected':'')+'>'+p+'</option>';
    }).join('');

    var condOpts = [
      ['change','変化あり以上'],['attention','注意以上'],['high','高注意のみ']
    ].map(function(c) {
      return '<option value="'+c[0]+'"'+(loc&&loc.cond===c[0]?' selected':'')+'>'+c[1]+'</option>';
    }).join('');

    var div = document.createElement('div');
    div.id = 'jmap-loc-editor';
    div.setAttribute('data-id', id||'');
    div.innerHTML =
      '<div class="leditor-title">'+(id?'地点を編集':'地点を追加')+'</div>'+
      '<div class="leditor-field">'+
        '<label>地点名</label>'+
        '<input id="leditor-name" class="leditor-input" type="text" placeholder="自宅・実家など" value="'+(loc?esc(loc.name):'')+'">'+
      '</div>'+
      '<div class="leditor-field">'+
        '<label>都道府県</label>'+
        '<select id="leditor-pref" class="leditor-sel"><option value="">選択…</option>'+prefOpts+'</select>'+
      '</div>'+
      '<div class="leditor-field">'+
        '<label>市区町村</label>'+
        '<input id="leditor-city" class="leditor-input" type="text" placeholder="市区町村（任意）" value="'+(loc?esc(loc.city||''):'')+'">'+
      '</div>'+
      '<div class="leditor-field">'+
        '<label>半径 (km)</label>'+
        '<input id="leditor-radius" class="leditor-input" type="number" min="10" max="300" value="'+(loc?(loc.radius||50):50)+'">'+
      '</div>'+
      '<div class="leditor-field">'+
        '<label>通知条件</label>'+
        '<select id="leditor-cond" class="leditor-sel">'+condOpts+'</select>'+
      '</div>'+
      '<div class="leditor-btns">'+
        '<button class="leditor-save" onclick="JMAP_UI.saveLocEditor()">保存</button>'+
        '<button class="leditor-cancel" onclick="JMAP_UI.cancelLocEditor()">キャンセル</button>'+
      '</div>';

    var container = document.getElementById('jmap-loc-list');
    if (container) container.parentNode.insertBefore(div, container);
  }

  /* ----------------------------------------------------------
     Alert Candidates (通知候補一覧)
  ---------------------------------------------------------- */
  function renderAlertCandidates() {
    var el = document.getElementById('jmap-alert-candidates');
    if (!el) return;
    if (!window.JMAP_NOTIFY || !window.JMAP_GEO || !window.JMAP_SCORE || !window.JMAP_EQ_FLAT) {
      el.innerHTML = '<div class="acand-loading">データ読み込み中...</div>';
      return;
    }
    var locs = JMAP_NOTIFY.getLocs();
    if (!locs.length) {
      el.innerHTML = '<div class="acand-empty">地点を登録すると通知候補が表示されます</div>';
      return;
    }
    var allData = JMAP_NOTIFY.getAllAlertData();
    var html = '<div class="acand-hdr">📋 現在の通知候補</div>';
    allData.forEach(function(a) {
      if (!a.registered) return;
      var loc  = a.loc;
      var area = a.inRadius || a.nearest;
      var matchClass = a.condMatch ? 'acand-match' : 'acand-nomatch';
      html += '<div class="acand-item '+matchClass+'">' +
        '<div class="acand-head">' +
          '<span class="acand-locname">'+esc(loc.name)+'</span>' +
          '<span class="acand-badge '+a.alertCls+'">'+esc(a.alertLevel)+'</span>' +
          '<span class="acand-score">'+a.alertScore+'点</span>' +
        '</div>' +
        '<div class="acand-place">'+esc(loc.pref)+(loc.city?' '+esc(loc.city):'')+'</div>';
      if (area) {
        html += '<div class="acand-area">' +
          '<span class="acand-areaname">'+(area.area.region.icon||'')+' '+esc(area.area.region.name)+'</span>' +
          '<span class="acand-dist">&thinsp;'+(a.inRadius?'⊙ ':'↗ ')+'約'+area.distKm+'km</span>' +
          (a.inRadius ? '' : '<span class="acand-out">（半径外・参考）</span>') +
        '</div>';
      }
      html += '<div class="acand-bar-wrap"><div class="acand-bar" style="width:'+a.alertScore+'%;background:'+a.alertColor+';"></div></div>';
      html += '<div class="acand-cond">条件: '+_condLabel(loc.cond)+'  '+
        (a.condMatch ? '<span class="acand-match-txt">✅ 一致</span>' : '<span class="acand-nomatch-txt">⬜ 未達</span>')+'</div>';
      html += '<button class="acand-test-btn" onclick="JMAP_NOTIFY.testFor(\''+loc.id+'\')">テスト通知文</button>';
      html += '</div>';
    });
    el.innerHTML = html;
  }

  /* ----------------------------------------------------------
     Left Panel ─ 統合注目エリア（TOP5 + スコア表示）
  ---------------------------------------------------------- */
  function renderLeft(results) {
    var el = document.getElementById('jmap-top5');
    if (!el) return;
    var html = '';
    results.slice(0, 13).forEach(function(r, i) {
      if (i >= 8) return; /* 最大8エリア */
      var pct  = r.score;
      var cls  = r.cls   || 'lv-normal';
      var clr  = r.color || '#4499ff';
      var visible = i < 5; /* 上位5は常に展開、6以降は折りたたみ */
      html +=
        '<div class="jcard" onclick="JMAP_UI.focusRegion(\''+r.region.id+'\')">' +
          '<div class="jcard-top">' +
            '<span class="jcard-rank">'+(i+1)+'</span>' +
            '<span class="jcard-name">'+r.region.icon+' '+esc(r.region.name)+'</span>' +
            '<span class="jcard-score '+cls+'">'+r.score+'</span>' +
          '</div>' +
          '<div class="jcard-bar-wrap">' +
            '<div class="jcard-bar" style="width:'+pct+'%;background:'+clr+';"></div>' +
          '</div>' +
          '<div class="jcard-badge-row">' +
            '<span class="jcard-badge '+cls+'">'+esc(r.level)+'</span>' +
            '<span class="jcard-stat"> 7日'+r.recent7+'件 / 最大M'+r.maxMag.toFixed(1)+'</span>' +
          '</div>' +
          '<div class="jcard-factors">' +
            r.factors.map(function(f){
              return '<span class="jfactor">'+esc(f)+'</span>';
            }).join('') +
          '</div>' +
          (r.base7 != null ? '<div class="jcard-base">この地域の平常: '+JMAP_CALIB.horizon_days+'日以内にM'+JMAP_CALIB.target_mag+'以上 '+rateText(r.base7)+'</div>' : '') +
          /* 高注意エリアには防災チェックリスト */
          (r.score >= 80 ? renderPreparednessCard() : '') +
        '</div>';
    });
    el.innerHTML = html || '<div class="nodata">データなし</div>';
  }

  /* ----------------------------------------------------------
     Preparedness Checklist
  ---------------------------------------------------------- */
  function renderPreparednessCard() {
    var items = ['💧 水','🔋 モバイルバッテリー','🔦 懐中電灯','👟 靴',
                 '💊 薬','💴 現金','📞 連絡手段','🚽 簡易トイレ','🔩 家具固定'];
    return '<div class="preparedness-card" onclick="event.stopPropagation()">' +
      '<div class="prep-title">✅ 防災チェックリスト</div>' +
      '<div class="prep-grid">' +
        items.map(function(it){ return '<span class="prep-item">'+it+'</span>'; }).join('') +
      '</div>' +
      '<div class="prep-disc">備蓄・防災用品の確認をおすすめします</div>' +
    '</div>';
  }

  /* ----------------------------------------------------------
     Right Panel ─ Layer control
  ---------------------------------------------------------- */
  function renderRight() {
    var hdr = document.getElementById('jmap-right-hdr');
    if (hdr && !hdr.querySelector('.rclose')) {
      hdr.innerHTML = 'レイヤー設定<button type="button" class="rclose" onclick="JMAP_UI.closeRight()" aria-label="閉じる">✕</button>';
    }
    var el = document.getElementById('jmap-layer-cats');
    if (!el) return;
    var html = '';
    LAYER_CATS.forEach(function(cat) {
      if (cat.id === 'fc' && !window.JMAP_FORECAST) return;
      html +=
        '<div class="rcat">' +
          '<div class="rcat-hdr" onclick="JMAP_UI.toggleCat(\''+cat.id+'\')">' +
            '<span>'+cat.label+'</span>' +
            '<span id="rcat-arrow-'+cat.id+'">'+(cat.open?'▲':'▼')+'</span>' +
          '</div>' +
          '<div class="rcat-body" id="rcat-'+cat.id+'" style="display:'+(cat.open?'block':'none')+'">';
      cat.items.forEach(function(item) {
        var uid = 'jcb-'+item.name.replace(/[^\w]/g,'_');
        if (cat.isBase) {
          html += '<div class="ritem"><input type="radio" name="jmap-base" id="'+uid+'" data-base="'+item.name+'" onchange="JMAP_UI.switchBase(this)"><label for="'+uid+'">'+item.label+'</label></div>';
        } else {
          html += '<div class="ritem"><input type="checkbox" id="'+uid+'" data-layer="'+item.name+'" onchange="JMAP_UI.toggleLayer(this)"><label for="'+uid+'">'+item.label+'</label></div>';
        }
      });
      html += '</div></div>';
    });
    el.innerHTML = html;
  }

  function syncCheckboxes() {
    var ovl   = JMAP_LAYERS.getOverlays();
    var bases = JMAP_LAYERS.getBaseLayers();
    var map   = JMAP_LAYERS.getMap();
    document.querySelectorAll('#jmap-layer-cats input[type=checkbox]').forEach(function(cb){
      var name = cb.getAttribute('data-layer');
      if (name==='💥 M5.0+ 地震（30日）') { cb.checked=true; }
      else if (name==='🟡 M3.0〜4.9 地震（30日）') { cb.checked=true; }
      else if (name==='🔥 地殻熱ストレス（30日累計）') {
        cb.checked=!!(window.JMAP_ANIM_HEAT&&map&&map.hasLayer(window.JMAP_ANIM_HEAT));
      } else if (ovl[name]) {
        cb.checked = JMAP_LAYERS.isShown(name);
      }
    });
    if (map) {
      document.querySelectorAll('#jmap-layer-cats input[type=radio]').forEach(function(rb){
        var name=rb.getAttribute('data-base');
        if (bases[name]) rb.checked=map.hasLayer(bases[name]);
      });
    }
  }

  /* ----------------------------------------------------------
     Table rendering (3 tabs)
  ---------------------------------------------------------- */
  function renderTable(tab) {
    currentTblTab = tab;
    var flat = window.JMAP_EQ_FLAT || [];
    var now  = Date.now();

    /* 日本 bbox フィルタ（JMAP_EQ_FLAT に残る海外データを除去） */
    function jpFilter(e) {
      return e.lat>=20&&e.lat<=50&&e.lon>=120&&e.lon<=155;
    }

    var rows;
    if (tab === 'rank7') {
      /* 日付順: 30日・新しい順 */
      var ms30 = 30 * 86400000;
      rows = flat.filter(function(e){ return (now-e.time_ms)<ms30 && jpFilter(e); })
                 .slice().sort(function(a,b){ return b.time_ms - a.time_ms; })
                 .slice(0,60);
    } else if (tab === 'rankdate') {
      /* 選択日 ± 3日 */
      var center  = selectedMs() || now;
      var win3    = 3 * 86400000;
      rows = flat.filter(function(e){ return Math.abs(e.time_ms-center)<win3 && jpFilter(e); })
                 .slice().sort(function(a,b){ return b.mag-a.mag||b.w-a.w; })
                 .slice(0,40);
    } else {
      /* 60日ランキング: EQ variable (from Python-injected daily_data) */
      _renderRankingFromEQ();
      return;
    }
    _renderRowsToTable(rows);
  }

  function _renderRankingFromEQ() {
    /* EQ は build_map.py が日別データとして埋め込んだもの */
    if (!window.EQ || !window.LBL) return;
    var rows=[], seen={};
    for (var i=0;i<EQ.length;i++) for (var k=0;k<EQ[i].length;k++) {
      var r=EQ[i][k], key=r.t+'|'+r.la+'|'+r.lo;
      if (!seen[key]) { seen[key]=1; rows.push(r); }
    }
    rows.sort(function(a,b){ return b.m!==a.m?b.m-a.m:b.w-a.w; });
    rows=rows.slice(0,40);
    var re=document.getElementById('eq-range');
    if (re&&LBL.length) re.textContent=LBL[0]+' 〜 '+LBL[EQ.length-1];
    _renderEqRows(rows, true);
  }

  function _renderRowsToTable(rows) {
    /* JMAP_EQ_FLAT 形式の rows を表に描画 */
    var re=document.getElementById('eq-range');
    if (re) re.textContent = currentTblTab==='rank7'?'30日 新しい順':
                              currentTblTab==='rankdate'?'選択日 ±3日':'';
    var eqRows = rows.map(function(eq) {
      return {
        t: jstText(eq.time_ms).slice(5).replace('-','/'),
        p: (eq.p||eq.place||'不明').slice(0,45),
        m: eq.mag,
        d: eq.depth,
        w: eq.w,
        s: eq.source||'',
        la: eq.lat,
        lo: eq.lon,
      };
    });
    _renderEqRows(eqRows, true);  /* la/lo フィールドを使用 */
  }

  function _hc(w) {
    return w>=0.35?'#ff2200':w>=0.20?'#ff8800':w>=0.10?'#ffdd00':'#44aaff';
  }

  function _renderEqRows(rows, useLaLo) {
    var tb=document.getElementById('eq-tbody');
    if (!tb) return;
    var html='';
    rows.forEach(function(r,j) {
      var la = useLaLo ? (r.la||0) : (r.lat||0);
      var lo = useLaLo ? (r.lo||0) : (r.lon||0);
      var bg = j%2===0?'rgba(255,255,255,0.012)':'';
      var mc = r.m>=5.5?'#ff3300':r.m>=4.5?'#ff8800':r.m>=3.5?'#ffcc00':'#aaa';
      html += '<tr data-la="'+la+'" data-lo="'+lo+'" style="background:'+bg+'" class="eq-row">' +
        '<td>'+esc(r.t)+'</td>' +
        '<td title="'+esc(r.p)+'">'+esc(r.p)+'</td>' +
        '<td style="text-align:center;font-weight:bold;color:'+mc+';">M'+Number(r.m).toFixed(1)+'</td>' +
        '<td style="text-align:center;color:#9898ad;">'+r.d+'km</td>' +
        '<td style="text-align:center;"><span style="background:'+_hc(r.w)+';color:#000;padding:1px 6px;border-radius:3px;font-weight:bold;display:inline-block;min-width:42px;">'+Number(r.w).toFixed(3)+'</span></td>' +
        '<td style="text-align:center;color:#8e8ea4;font-size:var(--fs-xs);">'+esc(r.s||'')+'</td>' +
        '</tr>';
    });
    tb.innerHTML = html || '<tr><td colspan="6" style="text-align:center;padding:14px;color:#7c7c92;">データなし</td></tr>';

    /* テーブル行クリック → 地図フォーカス */
    tb.querySelectorAll('tr.eq-row').forEach(function(tr) {
      tr.addEventListener('click', function() {
        var la = parseFloat(tr.getAttribute('data-la'));
        var lo = parseFloat(tr.getAttribute('data-lo'));
        if (isNaN(la)||isNaN(lo)) return;
        var map = JMAP_LAYERS.getMap();
        document.body.classList.remove('sheet-full');
        if (map) map.setView([la, lo], 8, {animate:true});
        /* ハイライト */
        tb.querySelectorAll('tr.eq-hl').forEach(function(r){ r.classList.remove('eq-hl'); });
        tr.classList.add('eq-hl');
      });
    });
  }

  /* ----------------------------------------------------------
     Map click hint overlay
  ---------------------------------------------------------- */
  function initMapClickHint() {
    var hint = document.getElementById('jmap-click-hint');
    if (!hint) return;
    /* 地図クリック後に3秒後に非表示 */
    var map = JMAP_LAYERS.getMap();
    if (map) {
      map.once('click', function() {
        setTimeout(function() { hint.style.opacity='0'; }, 3000);
        setTimeout(function() { hint.style.display='none'; }, 4000);
      });
    }
  }

  /* ----------------------------------------------------------
     Mode Switching
  ---------------------------------------------------------- */
  function setMode(m) {
    currentMode = m;
    document.body.classList.remove('mode-normal','mode-analysis','mode-notify');
    document.body.classList.add('mode-' + m);

    var left  = document.getElementById('jmap-left');
    var right = document.getElementById('jmap-right');
    var ntfy  = document.getElementById('jmap-notify');
    var mob   = isMobile();

    if (m === 'normal') {
      if (left)  left.classList.add('on');
      if (right) right.classList.remove('on');
      if (ntfy)  ntfy.classList.remove('on');
      if (mob) {
        document.body.classList.remove('mob-left-open','mob-right-open','mob-panel-open');
      }
    } else if (m === 'analysis') {
      if (left)  left.classList.remove('on');
      if (right) right.classList.add('on');
      if (ntfy)  ntfy.classList.remove('on');
      syncCheckboxes();
      if (mob) {
        document.body.classList.add('mob-right-open','mob-panel-open');
        document.body.classList.remove('mob-left-open');
      }
    } else if (m === 'notify') {
      if (left)  left.classList.add('on');
      if (right) right.classList.remove('on');
      if (ntfy)  ntfy.classList.add('on');
      /* 地点一覧・通知候補を更新 */
      renderLocList();
      setTimeout(renderAlertCandidates, 100);
      if (mob) {
        document.body.classList.remove('mob-left-open','mob-right-open','mob-panel-open');
      }
    }

    document.querySelectorAll('.jtab').forEach(function(btn){
      btn.classList.toggle('active', btn.getAttribute('data-m')===m);
    });

    var map = JMAP_LAYERS.getMap();
    if (map) setTimeout(function(){ map.invalidateSize(); }, 100);
  }

  /* スマホの下シート: 表示する中身の切替（PCは全部並べるので使わない） */
  function bindSections() {
    var btns = document.querySelectorAll('#jmap-secbar [data-sec]');
    function show(sec) {
      document.body.setAttribute('data-sec', sec);
      btns.forEach(function(b){ b.setAttribute('aria-pressed', String(b.getAttribute('data-sec') === sec)); });
      document.getElementById('jmap-left').scrollTop = 0;
    }
    btns.forEach(function(b){ b.addEventListener('click', function(){ show(b.getAttribute('data-sec')); }); });
    show('now');
  }

  function bindTabs() {
    document.querySelectorAll('.jtab').forEach(function(btn){
      btn.addEventListener('click', function(){ setMode(btn.getAttribute('data-m')); });
    });
    setMode('normal');
  }

  /* ----------------------------------------------------------
     Map Click → Detail Panel (card style)
  ---------------------------------------------------------- */
  function highlightEqRow(lat, lon) {
    var tb = document.getElementById('eq-tbody');
    if (!tb) return;
    tb.querySelectorAll('tr.eq-hl').forEach(function(r){ r.classList.remove('eq-hl'); });
    var best=null, bd=Infinity;
    tb.querySelectorAll('tr[data-la]').forEach(function(tr){
      var la=parseFloat(tr.getAttribute('data-la'));
      var lo=parseFloat(tr.getAttribute('data-lo'));
      var d=Math.sqrt(Math.pow(la-lat,2)+Math.pow(lo-lon,2));
      if (d<bd) { bd=d; best=tr; }
    });
    if (!best||bd>0.5) return;
    best.classList.add('eq-hl');
    try { best.scrollIntoView({block:'center',behavior:'smooth'}); } catch(e){}
  }

  function eachLeafLayer(container, fn) {
    container.eachLayer(function(layer) {
      fn(layer);
      if (typeof layer.eachLayer==='function') eachLeafLayer(layer, fn);
    });
  }

  function bindMarkerHighlights(map) {
    function bind(layer) {
      if (typeof layer.getLatLng==='function' && !layer._eqHlBound) {
        layer._eqHlBound=true;
        layer.on('click', function() {
          var ll=layer.getLatLng();
          highlightEqRow(ll.lat, ll.lng);
        });
      }
    }
    eachLeafLayer(map, bind);
    map.on('layeradd', function(e){
      if (typeof e.layer.eachLayer==='function') eachLeafLayer(e.layer, bind);
      else bind(e.layer);
    });
  }

  function initClickHandler() {
    var map = JMAP_LAYERS.getMap();
    if (!map) { setTimeout(initClickHandler, 700); return; }

    map.on('click', function(e){
      if (currentMode!=='normal') return;
      var near = showDetail(e.latlng.lat, e.latlng.lng);
      /* 火山などの図形を押したときは、その図形のポップアップを優先 */
      var tgt = e.originalEvent && e.originalEvent.target;
      if (tgt && tgt.closest && tgt.closest('.leaflet-interactive')) return;
      var html = JMAP_FC.popupHtml(e.latlng.lat, e.latlng.lng);
      if (isMobile() && near) html += '<div class="fc-pop">最寄りの地震: ' + esc(near) + '</div>';
      if (html) L.popup({ maxWidth: 260 }).setLatLng(e.latlng).setContent(html).openOn(map);
    });

    map.on('popupopen', function(e){
      var ll=null;
      if (e.popup&&e.popup._latlng) ll=e.popup._latlng;
      if (!ll&&e.popup&&e.popup._source&&typeof e.popup._source.getLatLng==='function')
        ll=e.popup._source.getLatLng();
      if (!ll&&e.popup&&typeof e.popup.getLatLng==='function') ll=e.popup.getLatLng();
      if (ll) highlightEqRow(ll.lat, ll.lng);
    });

    map.on('popupclose', function(){
      var tb=document.getElementById('eq-tbody');
      if (tb) tb.querySelectorAll('tr.eq-hl').forEach(function(r){ r.classList.remove('eq-hl'); });
    });

    bindMarkerHighlights(map);
  }

  function showDetail(lat, lon) {
    var el = document.getElementById('jmap-detail-inner');
    if (!el) return;
    var flat = window.JMAP_EQ_FLAT||[];
    var nearest=null, nd=Infinity;
    flat.forEach(function(e){
      var d=Math.sqrt(Math.pow(e.lat-lat,2)+Math.pow(e.lon-lon,2));
      if (d<nd){nd=d;nearest=e;}
    });

    if (!nearest||nd>1.5) {
      el.innerHTML='<span style="color:#8e8ea4;">この地点の近くに記録された地震はありません（'+
        lat.toFixed(2)+'°N, '+lon.toFixed(2)+'°E）</span>';
      return '';
    }

    var ts  = jstText(nearest.time_ms)+' JST';
    var lc  = nearest.w>=0.35?'#ff4400':nearest.w>=0.2?'#ff8800':nearest.w>=0.1?'#ffcc00':'#4499ff';
    var distKm = Math.round(nd*111);

    var scoreArea = '', areaScore = 0;
    if (window.JMAP_SCORE && window.JMAP_EQ_FLAT) {
      var reg = JMAP_SCORE.REGIONS.find(function(r){
        return nearest.lat>=r.lat[0]&&nearest.lat<=r.lat[1]&&
               nearest.lon>=r.lon[0]&&nearest.lon<=r.lon[1];
      });
      if (reg) {
        var rs = JMAP_SCORE.scoreRegion(reg, JMAP_EQ_FLAT);
        areaScore = rs.score;
        scoreArea = '<div class="detail-area">エリア: '+esc(reg.icon+' '+reg.name)+
          ' <span class="'+rs.cls+'">'+esc(rs.level)+'</span> ('+rs.score+'点)</div>';
      }
    }

    var alert = '';
    if (areaScore>=60||nearest.mag>=5.5) {
      alert = '<div class="detail-alert">観測上変化が目立つ地域です。防災情報・備蓄の確認をおすすめします。</div>';
    }

    var disc = '<div class="detail-disc">地震発生を断定する情報ではありません。観測データの参考情報としてご活用ください。</div>';

    el.innerHTML =
      '<div class="detail-card">' +
        '<div class="detail-place">&#128205; '+esc(nearest.p||nearest.place||'座標地点')+
          '<span class="detail-dist"> 近傍 '+distKm+'km</span></div>' +
        '<div class="detail-row">' +
          '<span>&#9200; '+esc(ts)+'</span>' +
          '<span>M <b style="color:'+(nearest.mag>=5?'#ff8800':'#ccc')+'">'+nearest.mag.toFixed(1)+'</b></span>' +
          '<span>深さ <b>'+nearest.depth+'</b>km</span>' +
        '</div>' +
        '<div class="detail-row">' +
          '<span>熱ストレス <b style="color:'+lc+'">'+nearest.w.toFixed(3)+'</b></span>' +
          '<span style="color:#85859b;font-size:var(--fs-s);">'+esc(nearest.source||'')+'</span>' +
        '</div>' +
        scoreArea + alert + disc +
      '</div>';
    return ts + ' M' + nearest.mag.toFixed(1) + ' ' + (nearest.p || nearest.place) + '（ここから約' + distKm + 'km）';
  }

  /* ----------------------------------------------------------
     Public API
  ---------------------------------------------------------- */
  window.JMAP_UI = {
    focusRegion: function(regionId) {
      var reg=JMAP_SCORE.REGIONS.find(function(r){ return r.id===regionId; });
      if (!reg) return;
      var map=JMAP_LAYERS.getMap();
      if (!map) return;
      document.body.classList.remove('sheet-full');
      map.setView([(reg.lat[0]+reg.lat[1])/2,(reg.lon[0]+reg.lon[1])/2], 7, {animate:true});
    },
    toggleCat: function(id) {
      var b=document.getElementById('rcat-'+id);
      var a=document.getElementById('rcat-arrow-'+id);
      if (!b) return;
      var open=b.style.display!=='none';
      b.style.display=open?'none':'block';
      if (a) a.textContent=open?'▼':'▲';
    },
    toggleLayer: function(cb) {
      var name=cb.getAttribute('data-layer');
      if (name==='💥 M5.0+ 地震（30日）'||name==='🟡 M3.0〜4.9 地震（30日）') {
        JMAP_LAYERS.hideLayer(name);
        if (window.JMAP_REFRESH_MARKERS) JMAP_REFRESH_MARKERS();
        return;
      }
      if (name==='🔥 地殻熱ストレス（30日累計）') {
        var m=JMAP_LAYERS.getMap();
        if (window.JMAP_ANIM_HEAT&&m) {
          if (cb.checked) { if (!m.hasLayer(window.JMAP_ANIM_HEAT)) window.JMAP_ANIM_HEAT.addTo(m); }
          else            { if (m.hasLayer(window.JMAP_ANIM_HEAT)) m.removeLayer(window.JMAP_ANIM_HEAT); }
        }
        if (window.JMAP_REFRESH_MARKERS) JMAP_REFRESH_MARKERS();
        return;
      }
      if (cb.checked) JMAP_LAYERS.showLayer(name);
      else            JMAP_LAYERS.hideLayer(name);
    },
    switchBase: function(rb) {
      JMAP_LAYERS.setBase(rb.getAttribute('data-base'));
    },
    closeNotify: function() {
      var n=document.getElementById('jmap-notify');
      if (n) n.classList.remove('on');
      setMode('normal');
    },
    openNotify: function() {
      setMode('notify');
    },
    toggleLeft: function() {
      var hide = document.body.classList.toggle('jmap-left-hidden');
      document.getElementById('jmap-left').classList.toggle('jmap-left-out', hide);
    },
    toggleSheet: function() {
      var full = document.body.classList.toggle('sheet-full');
      var b = document.getElementById('jmap-sheet-btn');
      b.setAttribute('aria-label', full ? '一覧を元の大きさに戻す' : '一覧を広げる');
    },
    closeMobilePanel: function() { setMode('normal'); },
    toggleLegend: function() {
      var body=document.getElementById('jmap-legend-body');
      var arrow=document.getElementById('jmap-legend-toggle');
      if (!body) return;
      var open=body.style.display!=='none';
      body.style.display=open?'none':'';
      if (arrow) arrow.textContent=open?'▶':'▼';
    },
    closeRight: function() { setMode('normal'); },
    toggleAllDisplay: function() {
      window.JMAP_ALL_DISPLAY=!window.JMAP_ALL_DISPLAY;
      var btn=document.getElementById('jmap-all-btn');
      var m=JMAP_LAYERS.getMap();
      var ovl=JMAP_LAYERS.getOverlays();
      if (window.JMAP_ALL_DISPLAY) {
        if (m&&ovl['💥 M5.0+ 地震（30日）']&&!m.hasLayer(ovl['💥 M5.0+ 地震（30日）']))
          ovl['💥 M5.0+ 地震（30日）'].addTo(m);
        if (m&&ovl['🔥 地殻熱ストレス（30日累計）']&&!m.hasLayer(ovl['🔥 地殻熱ストレス（30日累計）']))
          ovl['🔥 地殻熱ストレス（30日累計）'].addTo(m);
        if (window.JMAP_REFRESH_MARKERS) JMAP_REFRESH_MARKERS();
        if (btn) { btn.textContent='スライダーに戻す'; btn.classList.add('active'); }
      } else {
        if (m&&ovl['💥 M5.0+ 地震（30日）']) m.removeLayer(ovl['💥 M5.0+ 地震（30日）']);
        if (m&&ovl['🔥 地殻熱ストレス（30日累計）']) m.removeLayer(ovl['🔥 地殻熱ストレス（30日累計）']);
        if (window.JMAP_REFRESH_MARKERS) JMAP_REFRESH_MARKERS();
        if (btn) { btn.textContent='30日全期間表示'; btn.classList.remove('active'); }
      }
    },
    switchTableTab: function(btn) {
      var t = btn.getAttribute('data-t');
      /* PC/スマホ両方のタブのactive状態を同期 */
      document.querySelectorAll('.ttab').forEach(function(b){
        b.classList.toggle('active', b.getAttribute('data-t') === t);
      });
      renderTable(t);
    },
    renderLocationCards: renderLocationCards,
    renderAlertCandidates: renderAlertCandidates,
    saveNotify: function() { renderLocationCards(); setTimeout(renderAlertCandidates, 100); },

    /* 地点一覧再描画（notify.js から呼ばれる） */
    renderLocListPublic: function() { renderLocList(); renderAlertCandidates(); renderLocationCards(); },

    /* 地点追加フォームを開く */
    openAddLoc: function() { _openLocEditor(null); },

    /* 地点編集フォームを開く */
    openLocEditor: function(id) { _openLocEditor(id); },

    /* 地点削除確認 */
    deleteLocConfirm: function(id) {
      if (!window.JMAP_NOTIFY) return;
      var locs = JMAP_NOTIFY.getLocs();
      var loc  = locs.filter(function(l){ return l.id===id; })[0];
      if (!loc) return;
      if (!confirm('「'+loc.name+'」を削除しますか？')) return;
      JMAP_NOTIFY.deleteLoc(id);
      renderLocList();
    },

    /* 地点エディタ保存 */
    saveLocEditor: function() {
      var form = document.getElementById('jmap-loc-editor');
      if (!form) return;
      var id   = form.getAttribute('data-id');
      var data = {
        name:   (document.getElementById('leditor-name')||{}).value || '',
        pref:   (document.getElementById('leditor-pref')||{}).value || '',
        city:   (document.getElementById('leditor-city')||{}).value || '',
        radius: (document.getElementById('leditor-radius')||{}).value || '50',
        cond:   (document.getElementById('leditor-cond')||{}).value || 'attention',
      };
      if (!data.name) { alert('地点名を入力してください'); return; }
      if (!data.pref) { alert('都道府県を選択してください'); return; }
      if (id) {
        JMAP_NOTIFY.updateLoc(id, data);
      } else {
        JMAP_NOTIFY.addLoc(data);
      }
      form.remove();
      renderLocList();
    },

    cancelLocEditor: function() {
      var form = document.getElementById('jmap-loc-editor');
      if (form) form.remove();
    },
  };

  if (document.readyState==='loading')
    document.addEventListener('DOMContentLoaded', init);
  else
    init();

  /* EQ/LBL は build_map.py が埋め込む — テーブル初期描画に使用 */
  window.EQ  = window.EQ  || null;
  window.LBL = window.LBL || null;


})();
