/* =============================================================
   JMAP Layer Manager  ―  Leaflet レイヤー管理
   ============================================================= */
window.JMAP_LAYERS = (function () {
  var _map = null, _ctrl = null;

  function getMap() {
    if (_map) return _map;
    _map = Object.values(window).find(function(v){
      return v && typeof v === 'object' && v._panes && typeof v.setView === 'function';
    });
    return _map;
  }

  /* folium は layer_control_XXXX_layers という名前で
     { overlays: {...}, base_layers: {...} } を window に公開する */
  function getCtrl() {
    if (_ctrl) return _ctrl;
    _ctrl = Object.values(window).find(function(v){
      return v && typeof v === 'object' &&
             v.overlays && typeof v.overlays === 'object' &&
             v.base_layers && typeof v.base_layers === 'object';
    });
    return _ctrl;
  }

  function getOverlays() {
    var c = getCtrl();
    return c ? c.overlays : {};
  }

  function getBaseLayers() {
    var c = getCtrl();
    return c ? c.base_layers : {};
  }

  function isShown(name) {
    var m = getMap(); var ovl = getOverlays();
    return !!(m && ovl[name] && m.hasLayer(ovl[name]));
  }

  function showLayer(name) {
    var m = getMap(); var ovl = getOverlays();
    if (m && ovl[name] && !m.hasLayer(ovl[name])) ovl[name].addTo(m);
  }

  function hideLayer(name) {
    var m = getMap(); var ovl = getOverlays();
    if (m && ovl[name]) m.removeLayer(ovl[name]);
  }

  function setBase(name) {
    var m = getMap(); var bases = getBaseLayers();
    if (!m) return;
    Object.keys(bases).forEach(function(n){
      if (n === name) { if (!m.hasLayer(bases[n])) bases[n].addTo(m); }
      else            { if (m.hasLayer(bases[n]))  bases[n].remove(); }
    });
  }

  /* 通常モード用プリセット
     ※ M5+/🔥熱ストレスは setupTimelineSync() が動的フィルター版で管理するため除外 */
  function applyNormalMode() {
    var m = getMap(); var ovl = getOverlays();
    if (!m) return;
    var show = {
      '🎯 起きやすい場所（7日以内・M5以上）' : true,
      '🌋 活火山（気象庁常時観測）' : true,
      '🗺 プレート境界（概略）' : true,
    };
    Object.keys(ovl).forEach(function(name){
      if (show[name]) { if (!m.hasLayer(ovl[name])) ovl[name].addTo(m); }
      else            { if (m.hasLayer(ovl[name]))  ovl[name].remove(); }
    });
    m.invalidateSize();
  }

  return {
    getMap:getMap, getOverlays:getOverlays, getBaseLayers:getBaseLayers,
    isShown:isShown, showLayer:showLayer, hideLayer:hideLayer,
    setBase:setBase, applyNormalMode:applyNormalMode,
  };
})();
