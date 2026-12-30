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
  var friends = [{ id: 'f1', name: 'Rohan' }, { id: 'f2', name: 'Priya' }, { id: 'f3', name: 'Meera' }, { id: 'f4', name: 'Zoya' }], settles = [], bill = null;
  var credits = [], goals = {}, tx = [], names = {}, nights = {}, notes = {}, n = 0, seed = 7;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  function ist(ts) { return new Date(ts + IST); }
  function day(ts) { return ist(ts).toISOString().slice(0, 10); }
  function add(ts, name, amount, cat) { tx.push({ id: 'd' + (++n), ts: ts, amount: amount, orig: name, key: name.toUpperCase(), source: rnd() < 0.6 ? 'Bank account' : 'Credit card', cat: cat, stamp: 0 }); }
  function monthStart(back) { var d = ist(Date.now()); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1) - IST; }

  function addIn(ts, name, amount, kind, cat) { credits.push({ id: 'c' + (++n), dir: 'in', ts: ts, amount: amount, orig: name, key: name.toUpperCase(), source: 'Bank account', kind: kind || '', cat: cat || '', month: kind === 'income' ? day(ts).slice(0, 7) : '', stamp: 0 }); }
  goals[day(Date.now()).slice(0, 7)] = 6000;
  for (var back = 3; back >= 0; back--) {
    var from = monthStart(back), to = back ? monthStart(back - 1) : Date.now() - DAY;
    vendors.forEach(function (v) {
      for (var i = 0; i < v[4]; i++) {
        var ts = from + rnd() * (monthStart(back - 1) - from);
        if (ts < to) { add(ts, v[0], Math.round(v[2] + rnd() * (v[3] - v[2])), v[1]); if (i) Object.assign(tx[tx.length - 1], { self: true, at: ts }); }
      }
    });
    if (from + 2 * DAY < Date.now()) addIn(from + 2 * DAY, 'Kite & Co Salary', 40000, 'income');
    if (back) goals[day(from + DAY).slice(0, 7)] = 6000;
    for (var t = from; t < to; t += DAY) if (back === 0 || rnd() > 0.15) nights[day(t)] = true;
  }
  function put(hours, name, amount, source, more) { add(Date.now() - hours * 3600000, name, amount, ''); return Object.assign(tx[tx.length - 1], { source: source || 'Bank account' }, more); }
  put(120, 'Zeera Kitchen', 1800, 'Credit card', { cat: 'food', split: { mine: 600, shares: { f3: 600, f4: 600 } } });
  put(96, 'Movie tickets', 400, 'By hand', { cat: 'misc', paidBy: 'f2' });
  put(9, 'Spice Route Kitchen', 3000, 'Credit card');
  put(8, 'ATM withdrawal', 2000);
  put(6, 'Priya Nair', 400);
  put(5, 'Rocket Rickshaw', 120); put(4, 'Rocket Rickshaw', 85);
  put(2, 'Filter Kaapi House', 95, 'Credit card');
  // From shops it already knows, so the sheet filed these by itself
  [[10, 'Bluebird Cabs', 240, 'travel'], [7, 'Tiffin Junction', 130, 'food'], [3, 'Green Cross Pharmacy', 385, 'misc']].forEach(function (x) { put(x[0], x[1], x[2], 'Bank account', { cat: x[3], self: true, at: Date.now() }); });
  addIn(Date.now() - 7 * 3600000, 'QuickBasket', 240);
  addIn(Date.now() - 5 * 3600000, 'Meera', 600);
  function newBill(amount, min, days) { var d = ist(Date.now() + days * DAY); bill = { ts: Date.now() - 2 * DAY, amount: amount, min: min, due: d.getUTCDate() + ' ' + d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }), other: 0, days: days }; }
  newBill(18642.5, 930, 14);

  // What a payment costs you: only your own share when it was split
  function cost(t) { return t.split ? t.split.mine : t.amount; }
  function waits(t) { return !t.cat && !t.skip; }
  function reset(t) { t.cat = ''; t.skip = ''; t.split = null; t.friend = ''; t.stamp = 0; }
  function called(t) { return names[t.key] || t.orig; }
  /** Everything between you and one friend. Above zero, they owe you. The balance is always added up from these, never stored. */
  function ledger(f) {
    var list = [];
    tx.forEach(function (t) {
      if (t.split && t.split.shares[f.id]) list.push({ id: t.id, ts: t.ts, name: called(t), v: t.split.shares[f.id], what: 'their share of ' + t.amount, of: t.amount });
      if (t.paidBy === f.id && t.cat) list.push({ id: t.id, ts: t.ts, name: called(t), v: -t.amount, what: 'share' });
      if (t.skip === 'settle' && t.friend === f.id) list.push({ id: t.id, ts: t.ts, name: 'You paid ' + f.name, v: t.amount, what: 'settle' });
    });
    credits.forEach(function (c) { if (c.kind === 'back' && c.friend === f.id) list.push({ id: c.id, ts: c.ts, name: f.name + ' paid you', v: -c.amount, what: 'settle' }); });
    settles.forEach(function (x) { if (x.friend === f.id) list.push({ id: x.id, ts: x.ts, name: x.v < 0 ? f.name + ' paid you' : 'You paid ' + f.name, v: x.v, what: 'hand' }); });
    return list.sort(function (a, b) { return b.ts - a.ts; }).map(function (x) { x.when = when(x.ts); return x; });
  }
  function people() { return friends.map(function (f) { var l = ledger(f); return { id: f.id, name: f.name, items: l, bal: l.reduce(function (a, x) { return a + x.v; }, 0) }; }); }
  function billView() {
    var parts = tx.filter(function (t) { return t.skip === 'bill' && t.ts > bill.ts; }).map(function (t) { return { id: t.id, amount: t.amount, name: called(t), when: when(t.ts) }; });
    if (bill.other) parts.push({ id: '', amount: bill.other, name: 'Paid another way', when: '' });
    var left = Math.max(0, bill.amount - parts.reduce(function (a, p) { return a + p.amount; }, 0));
    return { amount: bill.amount, min: bill.min, due: bill.due, days: bill.days, left: left, parts: parts,
      maybe: tx.filter(function (t) { return !t.skip && !t.split && !t.paidBy && t.source === 'Bank account' && t.ts > bill.ts && t.amount >= bill.min; }).sort(function (a, b) { return Math.abs(a.amount - left) - Math.abs(b.amount - left); }).slice(0, 3).map(view) };
  }

  function when(ts) {
    var d = ist(ts), h = d.getUTCHours();
    return d.getUTCDate() + ' ' + d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) + ', ' + (h % 12 || 12) + ':' + ('0' + d.getUTCMinutes()).slice(-2) + (h < 12 ? ' am' : ' pm');
  }
  function view(t) { return { id: t.id, amount: cost(t), full: t.amount, split: t.split || null, paidBy: t.paidBy || '', skip: t.skip || '', source: t.source, key: t.key, name: names[t.key] || t.orig, orig: t.orig, renamed: !!names[t.key], cat: t.cat, note: notes[t.id] || '', when: when(t.ts), ts: t.ts }; }
  function inMonth(mk) { return tx.filter(function (t) { return t.cat && day(t.ts).slice(0, 7) === mk; }).sort(function (a, b) { return b.ts - a.ts; }); }
  function viewIn(c) { return { id: c.id, dir: 'in', amount: c.amount, key: c.key, name: names[c.key] || c.orig, orig: c.orig, source: c.source, kind: c.kind, cat: c.cat, friend: c.friend || '', forMonth: c.month, note: notes[c.id] || '', when: when(c.ts), ts: c.ts }; }
  function backIn(mk) { return credits.filter(function (c) { return c.cat && day(c.ts).slice(0, 7) === mk; }); }
  function netSpend(mk) { var o = spend(inMonth(mk)); backIn(mk).forEach(function (c) { o[c.cat] -= c.amount; }); return o; }
  function monthList(mk) { return inMonth(mk).map(view).concat(backIn(mk).map(viewIn)).sort(function (a, b) { return b.ts - a.ts; }); }
  function income(mk) { return credits.reduce(function (a, c) { return a + (c.kind === 'income' && c.month === mk ? c.amount : 0); }, 0); }
  function goalFor(mk) { var m = Object.keys(goals).filter(function (g) { return g <= mk; }).sort().pop(); return m ? goals[m] : null; }
  function sum(o) { return Object.keys(o).reduce(function (a, k) { return a + o[k]; }, 0); }
  function setIn(c, kind, cat, month, friend) { c.kind = kind; c.friend = kind === 'back' ? friend || '' : ''; c.cat = kind === 'refund' || kind === 'back' ? cat : ''; c.month = kind === 'income' ? month || day(c.ts).slice(0, 7) : ''; }
  function spend(list) { var o = {}; buckets.forEach(function (b) { o[b.id] = 0; }); list.forEach(function (t) { o[t.cat] += cost(t); }); return o; }
  function keepNight() { if (!tx.some(waits) && !credits.some(function (c) { return !c.kind; })) nights[day(Date.now())] = true; }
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
      spend: netSpend(mk), buckets: buckets, monthTx: monthList(mk), maxBuckets: 8,
      friends: people(), bill: billView(),
      auto: tx.filter(function (t) { return t.self && t.cat; }).sort(function (a, b) { return b.ts - a.ts; }).slice(0, 20).map(function (t) { return Object.assign(view(t), { at: t.at }); }),
      pending: tx.filter(waits).sort(function (a, b) { return a.ts - b.ts; }).map(function (t) {
        return { id: t.id, key: t.key, amount: t.amount, merchant: names[t.key] || t.orig, source: t.source, note: notes[t.id] || '', when: when(t.ts), ts: t.ts };
      }),
      streak: streak, clearedToday: !!nights[day(now)],
      past: [1, 2, 3].map(function (b) {
        var first = ist(monthStart(b)), key = first.toISOString().slice(0, 7), days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
        var inc = income(key), net = netSpend(key);
        return { key: key, income: inc, goal: goalFor(key), met: goalFor(key) > 0 && inc - sum(net) >= goalFor(key), name: label({ month: 'long' })(first) + ' ' + first.getUTCFullYear(), short: label({ month: 'long' })(first), spend: net,
          nights: Object.keys(nights).filter(function (x) { return x.slice(0, 7) === key; }).length, days: days };
      }),
      key: mk, received: income(mk), salary: { key: 'KITE & CO SALARY', amount: 40000, from: label({ month: 'long' })(ist(monthStart(1))) }, salaryIn: income(mk) > 0,
      back: backIn(mk).reduce(function (o, c) { o[c.cat] = (o[c.cat] || 0) + c.amount; return o; }, spend([])),
      credits: credits.filter(function (c) { return c.kind && (day(c.ts).slice(0, 7) === mk || c.month === mk); }).map(viewIn).reverse(),
      pendingIn: credits.filter(function (c) { return !c.kind; }).map(function (c) {
        var bought = tx.filter(function (t) { return t.key === c.key && t.cat; })[0];
        return Object.assign(viewIn(c), { suggest: bought ? bought.cat : '' });
      }),
      goal: goalFor(mk), goalSet: goals[mk] !== undefined, notes: true
    };
  }

  var api = {
    getState: state,
    getMonthTx: monthList,
    setGoal: function (mk, amount) { goals[mk] = amount; return state(); },
    setCredit: function (id, kind, cat, month, friend) { setIn(credits.filter(function (c) { return c.id === id; })[0], kind, cat, month, friend); keepNight(); return state(); },
    sortMany: function (list) {
      var stamp = Date.now();
      var results = list.map(function (s) {
        if (s.kind) {
          var c = credits.filter(function (x) { return x.id === s.id; })[0];
          if (!c.kind) { setIn(c, s.kind, s.cat, '', s.friend); c.stamp = stamp; }
          return { id: s.id, ok: true };
        }
        var t = find(s.id);
        if (t && s.skip) { if (waits(t)) { t.skip = s.skip; t.friend = s.friend || ''; t.stamp = stamp; } return { id: s.id, ok: true }; }
        if (t && s.split && !s.cat) { t.split = s.split; t.cat = buckets[buckets.length - 1].id; t.stamp = stamp; return { id: s.id, ok: true }; }
        if (!known(s.cat)) return { id: s.id, ok: false, error: 'That bucket no longer exists.' };
        if (!t) return { id: s.id, ok: false, error: 'That payment is no longer in the sheet.' };
        if (s.split) t.split = s.split;
        if (waits(t)) tx.forEach(function (x) { if ((x === t || (!s.once && x.key === t.key)) && waits(x)) { x.cat = s.cat; x.stamp = stamp; } });
        return { id: s.id, ok: true };
      });
      keepNight();
      return { state: state(), results: results };
    },
    sortOnce: function (id, cat) {
      var t = find(id), stamp = t.stamp;
      if (!t.cat) t.cat = cat;
      else tx.forEach(function (x) { if (x !== t && x.key === t.key && x.stamp === stamp) { x.cat = ''; x.stamp = 0; delete nights[day(Date.now())]; } });
      return state();
    },
    setNotes: function (list) { list.forEach(function (x) { notes[x.id] = x.note; }); return state(); },
    undoSort: function (id) {
      var c = credits.filter(function (x) { return x.id === id; })[0];
      if (c) { setIn(c, '', ''); delete nights[day(Date.now())]; return state(); }
      var t = find(id), stamp = t.stamp;
      if (!waits(t)) { tx.forEach(function (x) { if (x === t || (x.key === t.key && x.stamp === stamp)) reset(x); }); delete nights[day(Date.now())]; }
      return state();
    },
    moveTx: function (id, cat, all) { var t = find(id); t.skip = ''; t.friend = ''; tx.forEach(function (x) { if (x === t || (all && x.key === t.key)) x.cat = cat; }); keepNight(); return state(); },
    // By hand: a cash payment, or your share of something a friend paid for
    addTx: function (o) { if (find(o.id)) return state(); if (o.note) notes[o.id] = o.note; tx.push({ id: o.id, ts: o.ts, at: Date.now(), amount: o.amount, orig: o.name, key: 'HAND ' + o.name.toUpperCase(), source: 'By hand', cat: o.cat, paidBy: o.paidBy || '', split: o.split || null, stamp: Date.now() }); return state(); },
    removeTx: function (id) { tx = tx.filter(function (t) { return t.id !== id; }); return state(); },
    setSplit: function (id, split) { find(id).split = split; return state(); },
    addFriend: function (id, name) { if (!friends.some(function (f) { return f.id === id; })) friends.push({ id: id, name: name }); return state(); },
    renameFriend: function (id, name) { friends.forEach(function (f) { if (f.id === id) f.name = name; }); return state(); },
    removeFriend: function (id) { friends = friends.filter(function (f) { return f.id !== id; }); return state(); },
    settle: function (id, v, sid) { if (!settles.some(function (x) { return x.id === sid; })) settles.push({ id: sid, friend: id, v: v, ts: Date.now() }); return state(); },
    unsettle: function (id) { settles = settles.filter(function (x) { return x.id !== id; }); return state(); },
    payBill: function (id) { if (id) { var t = find(id); reset(t); t.skip = 'bill'; } else bill.other = billView().left; keepNight(); return state(); },
    unpayBill: function () { bill.other = 0; tx.forEach(function (t) { if (t.skip === 'bill' && t.ts > bill.ts) { if (t.auto) t.ts = bill.ts - 1; else reset(t); } }); return state(); },
    // Only in the test version: pretends an email has just arrived
    email: function (what) {
      var left = billView().left;
      if (what === 'part') put(0, 'Card bill payment', 10000, '', { skip: 'bill', auto: true });
      if (what === 'exact') put(0, 'Card bill payment', left, '', { skip: 'bill', auto: true });
      if (what === 'round') put(0, 'PayQuick', Math.ceil(left / 1000) * 1000);
      if (what === 'nosalary') credits.forEach(function (c) { if (c.kind === 'income' && c.month === day(Date.now()).slice(0, 7)) { c.held = c.month; c.month = ''; } });
      if (what === 'salary') credits.forEach(function (c) { if (c.held) { c.month = c.held; c.held = ''; } });
      if (what === 'soon') { var was = bill; newBill(was.amount, was.min, 5); bill.other = was.other; bill.ts = was.ts; }
      if (what === 'bill') { newBill(12480, 620, 18); bill.ts = Date.now(); }
      return state();
    },
    renameVendor: function (key, name) { if (name) names[key] = name; else delete names[key]; return state(); },
    saveBucket: function (b) {
      if (buckets.some(function (x) { return x.id !== b.id && x.label.toLowerCase() === b.label.toLowerCase(); })) throw new Error('You already have a bucket called ' + b.label + '.');
      if (b.id) buckets.forEach(function (x) { if (x.id === b.id) { x.label = b.label; x.color = b.color; x.icon = b.icon; } });
      else buckets.push({ id: 'b' + Date.now().toString(36), label: b.label, color: b.color, icon: b.icon, order: buckets.length + 1 });
      return state();
    },
    deleteBucket: function (id, to) { tx.concat(credits).forEach(function (t) { if (t.cat === id) t.cat = to; }); buckets = buckets.filter(function (b) { return b.id !== id; }); return state(); }
  };

  return function (fn, args) {
    return new Promise(function (ok, no) {
      setTimeout(function () {
        if (demoOffline) { no(fail('offline', 'Could not reach your sheet.')); return; }
        try { ok(JSON.parse(JSON.stringify(api[fn].apply(null, args)))); } catch (e) { no(fail('error', e.message)); }
      }, 220);
    });
  };
})();
function demoSignal() { demoOffline = !demoOffline; if (demoOffline) online(false); else sync(); }
