/* =============================================================
   JMAP Scoring Engine  ―  注意度スコア計算
   0-100点。地震予知ではなく、過去と比べた活動の珍しさを示す参考指標。
   物差し（window.JMAP_CALIB）は calibrate_score.py が履歴から作る。
   レベル: 0-39=通常(青) / 40-59=変化あり(黄) / 60-79=注意(橙) / 80-100=高注意(赤)
   ============================================================= */
window.JMAP_SCORE = (function () {

  var REGIONS = [
    {id:'chishima',  name:'千島・北海道東方沖', icon:'🌊', lat:[44,50],    lon:[145,156], plate:true },
    {id:'hokkaido',  name:'北海道',             icon:'❄',  lat:[41.5,46],  lon:[139,146], plate:false},
    {id:'sanriku',   name:'三陸沖',             icon:'🌊', lat:[37.5,43],  lon:[141,147], plate:true },
    {id:'tohoku',    name:'東北内陸',            icon:'🏔', lat:[37,41.5],  lon:[139,142], plate:false},
    {id:'kanto',     name:'関東内陸',            icon:'🏙', lat:[35,37.5],  lon:[138,141], plate:false},
    {id:'boso',      name:'房総・関東東方沖',    icon:'🌊', lat:[33.5,36.5],lon:[139.5,144],plate:true},
    {id:'izu',       name:'伊豆・小笠原',        icon:'🌋', lat:[25,35],    lon:[139,143], plate:true },
    {id:'tokai',     name:'東海沖',             icon:'🌊', lat:[32,36],    lon:[136,140], plate:true },
    {id:'nankai',    name:'南海トラフ沿岸',      icon:'⚠',  lat:[31,35],    lon:[132,137], plate:true },
    {id:'kinki',     name:'近畿',              icon:'🏙', lat:[33,36],    lon:[133,137], plate:false},
    {id:'kyushu',    name:'九州',              icon:'🌋', lat:[30,34],    lon:[128,132], plate:false},
    {id:'ryukyu',    name:'南西諸島・沖縄',     icon:'🌊', lat:[24,30],    lon:[122,131], plate:true },
    {id:'chubu',     name:'中部内陸',            icon:'🏔', lat:[35,37.5],  lon:[136,139], plate:false},
  ];

  function inR(e, r) {
    return e.lat >= r.lat[0] && e.lat <= r.lat[1] &&
           e.lon >= r.lon[0] && e.lon <= r.lon[1];
  }

  /* スコアから4段階レベルを返す */
  function scoreToLevel(score) {
    if (score >= 80) return '高注意';
    if (score >= 60) return '注意';
    if (score >= 40) return '変化あり';
    return '通常';
  }

  /* スコアから CSS クラスを返す */
  function scoreToClass(score) {
    if (score >= 80) return 'lv-high';
    if (score >= 60) return 'lv-attention';
    if (score >= 40) return 'lv-change';
    return 'lv-normal';
  }

  /* スコアから色コードを返す */
  function scoreToColor(score) {
    if (score >= 80) return '#ff4400';
    if (score >= 60) return '#ff8800';
    if (score >= 40) return '#ffcc00';
    return '#4499ff';
  }

  /* 活動指数 x → 点数。境目は地域ごとの過去分布（較正表 q = 80% / 95% / 99% 点）。
     0〜q80 → 0〜39 / 〜q95 → 40〜59 / 〜q99 → 60〜79 / 〜過去最大 → 80〜100 */
  function xToScore(x, c) {
    var xs = [0, c.q[0], c.q[1], c.q[2], Math.max(c.max, c.q[2] + 1e-9)];
    var ss = [0, 40, 60, 80, 100];
    for (var i = 1; i < xs.length; i++) {
      if (x < xs[i]) {
        var span = xs[i] - xs[i - 1];
        return Math.floor(ss[i - 1] + (span > 0 ? (x - xs[i - 1]) / span : 0) * (ss[i] - ss[i - 1]));
      }
    }
    return 100;
  }

  /* 注意度 = その地域にとって今の活動が過去（2000年〜）と比べてどれくらい珍しいか。
     活動指数 x = Σ exp(-経過日数 / tau)（USGS の M4 以上。calibrate_score.py と同じ式）。
     USGS だけを数えるのは、較正表を USGS の履歴から作っているため。 */
  function scoreRegion(region, flat) {
    var now = Date.now();
    var ms7 = 7 * 86400000;
    var calib = window.JMAP_CALIB || null;
    var c = calib && calib.regions ? calib.regions[region.id] : null;

    var all  = flat.filter(function(e){ return inR(e, region); });
    var r7   = all.filter(function(e){ return now - e.time_ms < ms7; });
    var m4p  = all.filter(function(e){ return e.mag >= 4.0; });
    var m4p7 = r7.filter( function(e){ return e.mag >= 4.0; });
    var maxMag = all.reduce(function(mx,e){ return Math.max(mx, e.mag); }, 0);
    var totalW = all.reduce(function(s, e){ return s + (e.w||0); }, 0);

    var total = 0, lift = null;
    if (c) {
      var x = 0;
      all.forEach(function(e){
        if (e.source !== 'USGS' || e.mag < calib.min_mag || e.time_ms > now) return;
        x += Math.exp(-((now - e.time_ms) / 86400000) / calib.tau_days);
      });
      total = xToScore(x, c);
      lift = calib.level_lift[total >= 80 ? 3 : total >= 60 ? 2 : total >= 40 ? 1 : 0];
    }
    var level = scoreToLevel(total);
    var cls   = scoreToClass(total);
    var color = scoreToColor(total);

    var factors = [];
    if (!c)                factors.push('基準データなし');
    else if (total >= 40)  factors.push('過去実績: 平常の約' + lift.toFixed(1) + '倍');
    else                   factors.push('平常の範囲');
    if (r7.length > 0)     factors.push('7日 ' + r7.length + '件');
    if (m4p7.length > 0)   factors.push('M4+ ' + m4p7.length + '件');
    if (maxMag >= 5)       factors.push('最大M' + maxMag.toFixed(1));

    return {
      region : region,
      score  : total,
      level  : level,
      cls    : cls,
      color  : color,
      factors: factors,
      recent7: r7.length,
      m4plus : m4p.length,
      maxMag : maxMag,
      totalEq: all.length,
      heatW  : Math.round(totalW * 100) / 100,
      lift   : lift,                    /* このレベルの後7日以内にM5+が起きた割合の平常比（過去実績） */
      base7  : c ? c.base : null,       /* この地域で7日以内にM5+が起きる平常の割合 */
    };
  }

  function top5(flat) {
    return REGIONS
      .map(function(r){ return scoreRegion(r, flat); })
      .sort(function(a,b){ return b.score - a.score; })
      .slice(0, 5);
  }

  function scoreAll(flat) {
    return REGIONS
      .map(function(r){ return scoreRegion(r, flat); })
      .sort(function(a,b){ return b.score - a.score; });
  }

  function overallLevel(results) {
    var max = results.length ? results[0].score : 0;
    return scoreToLevel(max);
  }

  function overallColor(results) {
    var max = results.length ? results[0].score : 0;
    return scoreToColor(max);
  }

  function highCount(results) {
    return results.filter(function(r){ return r.score >= 80; }).length;
  }

  function attentionCount(results) {
    return results.filter(function(r){ return r.score >= 60; }).length;
  }

  return {
    top5:top5, scoreAll:scoreAll, scoreRegion:scoreRegion,
    REGIONS:REGIONS,
    overallLevel:overallLevel, overallColor:overallColor,
    highCount:highCount, attentionCount:attentionCount,
    scoreToLevel:scoreToLevel, scoreToClass:scoreToClass, scoreToColor:scoreToColor,
  };
})();
