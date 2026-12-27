/* The test version: a pretend sheet with made-up payments, held in memory and gone when the app closes.
   It answers the same requests as Code.gs, so every screen behaves as it does with the real one. */
var demoOffline = false;
var demoSend = (function () {
  var DAY = 86400000, IST = 330 * 60000;
  var buckets = [
    { id: 'food', label: 'Food', color: '#E8A317', icon: 'food', order: 1 },
    { id: 'travel', label: 'Travel', color: '#C2185B', icon: 'car', order: 2 },
    { id: 'home', label: 'Home', color: '#0F7C7A', icon: 'home', order: 3 },
    { id: 'qcom', label: 'Q-Comm', color: '#1B1B1B', icon: 'bolt', order: 4 },
    { id: 'misc', label: 'Misc', color: '#3B5BA9', icon: 'dots', order: 5 }
  ];
  // name, bucket, smallest amount, largest amount, how many a month
  var vendors = [
    ['Mango Leaf Cafe', 'food', 180, 620, 7], ['Tiffin Junction', 'food', 90, 260, 6], ['Dosa Corner', 'food', 120, 340, 4],
    ['Bluebird Cabs', 'travel', 110, 480, 7], ['City Metro Card', 'travel', 200, 500, 2],
    ['Sunrise Electric', 'home', 1400, 2600, 1], ['Homely Broadband', 'home', 799, 799, 1], ['Corner Hardware', 'home', 150, 900, 1],
    ['QuickBasket', 'qcom', 140, 760, 6], ['Ten Minute Mart', 'qcom', 90, 420, 3],
    ['Paper Boat Books', 'misc', 250, 900, 2], ['Green Cross Pharmacy', 'misc', 80, 640, 2]
  ];
  var tx = [], names = {}, nights = {}, n = 0, seed = 7;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  function ist(ts) { return new Date(ts + IST); }
  function day(ts) { return ist(ts).toISOString().slice(0, 10); }
  function add(ts, name, amount, cat) { tx.push({ id: 'd' + (++n), ts: ts, amount: amount, orig: name, key: name.toUpperCase(), source: rnd() < 0.6 ? 'Bank account' : 'Credit card', cat: cat, stamp: 0 }); }
  function monthStart(back) { var d = ist(Date.now()); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1) - IST; }

  for (var back = 3; back >= 0; back--) {
    var from = monthStart(back), to = back ? monthStart(back - 1) : Date.now() - DAY;
    vendors.forEach(function (v) {
      for (var i = 0; i < v[4]; i++) {
        var ts = from + rnd() * (monthStart(back - 1) - from);
        if (ts < to) add(ts, v[0], Math.round(v[2] + rnd() * (v[3] - v[2])), v[1]);
      }
    });
    for (var t = from; t < to; t += DAY) if (back === 0 || rnd() > 0.15) nights[day(t)] = true;
  }
  [['Marigold Sweets', 340, 9], ['Rocket Rickshaw', 85, 7.5], ['Rocket Rickshaw', 120, 5], ['Lotus Laundry', 260, 4], ['Filter Kaapi House', 95, 2]].forEach(function (p) {
    add(Date.now() - p[2] * 3600000, p[0], p[1], '');
  });

  function when(ts) {
    var d = ist(ts), h = d.getUTCHours();
    return d.getUTCDate() + ' ' + d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) + ', ' + (h % 12 || 12) + ':' + ('0' + d.getUTCMinutes()).slice(-2) + (h < 12 ? ' am' : ' pm');
  }
  function view(t) { return { id: t.id, amount: t.amount, key: t.key, name: names[t.key] || t.orig, orig: t.orig, renamed: !!names[t.key], cat: t.cat, when: when(t.ts), ts: t.ts }; }
  function inMonth(mk) { return tx.filter(function (t) { return t.cat && day(t.ts).slice(0, 7) === mk; }).sort(function (a, b) { return b.ts - a.ts; }); }
  function spend(list) { var o = {}; buckets.forEach(function (b) { o[b.id] = 0; }); list.forEach(function (t) { o[t.cat] += t.amount; }); return o; }
  function keepNight() { if (!tx.some(function (t) { return !t.cat; })) nights[day(Date.now())] = true; }
  function find(id) { return tx.filter(function (t) { return t.id === id; })[0]; }
  function known(id) { return buckets.some(function (b) { return b.id === id; }); }

  function state() {
    var now = Date.now(), d = ist(now), mk = day(now).slice(0, 7), streak = 0, c = nights[day(now)] ? now : now - DAY;
    while (nights[day(c)]) { streak++; c -= DAY; }
    var label = function (o) { return function (x) { return x.toLocaleDateString('en-GB', Object.assign({ timeZone: 'UTC' }, o)); }; };
    return {
      today: (label({ weekday: 'short' })(d) + ' ' + d.getUTCDate() + ' ' + label({ month: 'short' })(d)).toUpperCase(),
      monthName: label({ month: 'long' })(d), dayOfMonth: d.getUTCDate(),
      daysInMonth: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(),
      spend: spend(inMonth(mk)), buckets: buckets, monthTx: inMonth(mk).map(view), maxBuckets: 8,
      pending: tx.filter(function (t) { return !t.cat; }).sort(function (a, b) { return a.ts - b.ts; }).map(function (t) {
        return { id: t.id, key: t.key, amount: t.amount, merchant: names[t.key] || t.orig, source: t.source, when: when(t.ts), ts: t.ts };
      }),
      streak: streak, clearedToday: !!nights[day(now)],
      past: [1, 2, 3].map(function (b) {
        var first = ist(monthStart(b)), key = first.toISOString().slice(0, 7), days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
        return { key: key, name: label({ month: 'long' })(first) + ' ' + first.getUTCFullYear(), short: label({ month: 'long' })(first), spend: spend(inMonth(key)),
          nights: Object.keys(nights).filter(function (x) { return x.slice(0, 7) === key; }).length, days: days };
      })
    };
  }

  var api = {
    getState: state,
    getMonthTx: function (mk) { return inMonth(mk).map(view); },
    sortMany: function (list) {
      var stamp = Date.now();
      var results = list.map(function (s) {
        var t = find(s.id);
        if (!known(s.cat)) return { id: s.id, ok: false, error: 'That bucket no longer exists.' };
        if (!t) return { id: s.id, ok: false, error: 'That payment is no longer in the sheet.' };
        if (!t.cat) tx.forEach(function (x) { if (x.key === t.key && !x.cat) { x.cat = s.cat; x.stamp = stamp; } });
        return { id: s.id, ok: true };
      });
      keepNight();
      return { state: state(), results: results };
    },
    undoSort: function (id) {
      var t = find(id), stamp = t.stamp;
      if (t.cat) { tx.forEach(function (x) { if (x.key === t.key && x.stamp === stamp) { x.cat = ''; x.stamp = 0; } }); delete nights[day(Date.now())]; }
      return state();
    },
    moveTx: function (id, cat, all) { var t = find(id); tx.forEach(function (x) { if (x === t || (all && x.key === t.key)) x.cat = cat; }); keepNight(); return state(); },
    renameVendor: function (key, name) { if (name) names[key] = name; else delete names[key]; return state(); },
    saveBucket: function (b) {
      if (buckets.some(function (x) { return x.id !== b.id && x.label.toLowerCase() === b.label.toLowerCase(); })) throw new Error('You already have a bucket called ' + b.label + '.');
      if (b.id) buckets.forEach(function (x) { if (x.id === b.id) { x.label = b.label; x.color = b.color; x.icon = b.icon; } });
      else buckets.push({ id: 'b' + Date.now().toString(36), label: b.label, color: b.color, icon: b.icon, order: buckets.length + 1 });
      return state();
    },
    deleteBucket: function (id, to) { tx.forEach(function (t) { if (t.cat === id) t.cat = to; }); buckets = buckets.filter(function (b) { return b.id !== id; }); return state(); }
  };

  return function (fn, args) {
    return new Promise(function (ok, no) {
      setTimeout(function () {
        if (demoOffline) { no(fail('offline', 'Could not reach your sheet.')); return; }
        try { ok(JSON.parse(JSON.stringify(api[fn].apply(null, args)))); } catch (e) { no(fail('error', e.message)); }
      }, 500);
    });
  };
})();
function demoSignal() { demoOffline = !demoOffline; if (demoOffline) online(false); else sync(); }
