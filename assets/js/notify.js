/* =============================================================
   JMAP Notify  ―  登録地点の動的管理・アラート判定・通知文生成
   localStorage キー: jmap_locs_v2
   ============================================================= */
window.JMAP_NOTIFY = (function () {

  var LS_KEY = 'jmap_locs_v2';
  var _nextId = 1;

  /* ── ローカルストレージ読み書き ── */
  function getLocs() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (raw) {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch(e) {}
    return [];
  }

  function saveLocs(locs) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(locs)); } catch(e) {}
  }

  function _genId() {
    return 'loc_' + Date.now() + '_' + (_nextId++);
  }

  /* ── CRUD ── */
  function addLoc(data) {
    var locs = getLocs();
    var loc = {
      id:      _genId(),
      name:    data.name    || '地点' + (locs.length + 1),
      pref:    data.pref    || '',
      city:    data.city    || '',
      radius:  parseInt(data.radius  || '50', 10),
      cond:    data.cond    || 'attention',
      enabled: data.enabled !== false,
    };
    locs.push(loc);
    saveLocs(locs);
    _notifyChange();
    return loc;
  }

  function updateLoc(id, data) {
    var locs = getLocs();
    for (var i = 0; i < locs.length; i++) {
      if (locs[i].id === id) {
        if (data.name    !== undefined) locs[i].name    = data.name;
        if (data.pref    !== undefined) locs[i].pref    = data.pref;
        if (data.city    !== undefined) locs[i].city    = data.city;
        if (data.radius  !== undefined) locs[i].radius  = parseInt(data.radius, 10);
        if (data.cond    !== undefined) locs[i].cond    = data.cond;
        if (data.enabled !== undefined) locs[i].enabled = !!data.enabled;
        saveLocs(locs);
        _notifyChange();
        return locs[i];
      }
    }
    return null;
  }

  function deleteLoc(id) {
    var locs = getLocs().filter(function(l){ return l.id !== id; });
    saveLocs(locs);
    _notifyChange();
  }

  /* ── 変更通知（UI再描画） ── */
  function _notifyChange() {
    if (window.JMAP_UI) {
      if (JMAP_UI.renderLocListPublic) JMAP_UI.renderLocListPublic();
      else {
        if (JMAP_UI.renderLocationCards) JMAP_UI.renderLocationCards();
        if (JMAP_UI.renderAlertCandidates) JMAP_UI.renderAlertCandidates();
      }
    }
  }

  /* ── アラートデータ取得 ── */
  function getAlertData(loc) {
    if (!loc || !loc.pref) {
      return { loc: loc, registered: false };
    }
    var geo = window.JMAP_GEO ? JMAP_GEO.getCoords(loc.pref, loc.city) : null;
    var allScores = (window.JMAP_SCORE && window.JMAP_EQ_FLAT)
      ? JMAP_SCORE.scoreAll(JMAP_EQ_FLAT) : [];
    var radius = loc.radius || 50;

    var inRadius = geo ? JMAP_GEO.locAlertLevel(geo.lat, geo.lon, radius, allScores) : null;
    var nearest  = geo ? JMAP_GEO.nearestArea(geo.lat, geo.lon, allScores) : null;
    var condMatch = inRadius
      ? JMAP_GEO.condMatches(inRadius.area.score, loc.cond || 'attention')
      : false;

    return {
      loc:       loc,
      registered: true,
      geo:       geo,
      inRadius:  inRadius,
      nearest:   nearest,
      condMatch: condMatch,
      alertScore: inRadius ? inRadius.area.score : 0,
      alertLevel: inRadius ? inRadius.area.level : '通常',
      alertCls:   inRadius ? inRadius.area.cls   : 'lv-normal',
      alertColor: inRadius ? inRadius.area.color : '#4499ff',
    };
  }

  function getAllAlertData() {
    return getLocs().map(getAlertData);
  }

  /* ── 通知文生成 ── */
  function _condLabel(cond) {
    return cond === 'high' ? '高注意のみ' : cond === 'attention' ? '注意以上' : '変化あり以上';
  }

  function buildMessage(id) {
    var locs = getLocs();
    var loc  = locs.find(function(l){ return l.id === id; });
    if (!loc) return '地点が見つかりません';
    var d    = getAlertData(loc);
    if (!d.registered) return '【' + loc.name + '】\n未登録の地点です。';
    var addr    = loc.pref + (loc.city ? ' ' + loc.city : '');
    var area    = d.inRadius ? d.inRadius.area : (d.nearest ? d.nearest.area : null);
    var dist    = d.inRadius ? d.inRadius.distKm : (d.nearest ? d.nearest.distKm : null);
    var score   = area ? area.score : 0;
    var level   = area ? area.level : '通常';
    var reasons = area ? (area.factors||[]).join('、') : '―';
    var inMsg   = d.inRadius ? '（通知半径 ' + loc.radius + 'km 内）' : '（通知半径外 / 参考情報）';
    var matchStr = d.condMatch
      ? '✅ 通知条件 [' + _condLabel(loc.cond) + '] に一致'
      : '⬜ 通知条件 [' + _condLabel(loc.cond) + '] 未達';
    return [
      '【地震注意度アラート】',
      '登録地点：' + loc.name,
      '登録場所：' + addr,
      area ? '対象エリア：' + area.region.icon + ' ' + area.region.name + inMsg : '対象エリア：なし',
      dist != null ? '登録地点からの距離：約 ' + dist + ' km' : '',
      '注意度：' + score + ' / 100',
      '判定：' + level,
      '主な理由：' + reasons,
      matchStr, '',
      '注意：地震発生を断定する情報ではありません。',
      '防災情報・備蓄の確認をおすすめします。',
    ].filter(function(l){ return l !== null; }).join('\n');
  }

  /* ── テスト通知表示 ── */
  function testFor(id) {
    var msg = buildMessage(id);
    var el  = document.getElementById('jmap-test-notify');
    if (!el) return;
    el.style.display = 'block';
    el.innerHTML =
      '<div class="test-notify-box">' +
        '<div class="test-notify-lbl">テスト通知文</div>' +
        '<pre class="test-notify-pre">' + _esc(msg) + '</pre>' +
        '<button class="nbtn-ghost" onclick="document.getElementById(\'jmap-test-notify\').style.display=\'none\'">閉じる</button>' +
      '</div>';
  }

  function _esc(s) {
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  return {
    getLocs: getLocs, saveLocs: saveLocs,
    addLoc: addLoc, updateLoc: updateLoc, deleteLoc: deleteLoc,
    getAlertData: getAlertData, getAllAlertData: getAllAlertData,
    buildMessage: buildMessage, testFor: testFor,
  };
})();
