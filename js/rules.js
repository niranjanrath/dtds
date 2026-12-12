/* Transparent rules. They SUGGEST; the user decides. */
const RULES = (() => {
  const n = x => (x === '' || x == null || !Number.isFinite(+x)) ? null : +x;
  const money = x => x == null ? '—' : (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
  const fx = (x, d = 2) => x == null ? '—' : x.toFixed(d);
  const DECISIONS = { buy: 'Buy candidate', wait: 'Wait for confirmation', avoid: 'Avoid', exit: 'Exit existing position' };

  /* Effective technical values: typed value wins over calculated value. */
  function values(stock) {
    const t = stock.technical, a = IND.analyse(t.dailyCSV, t.intraCSV), v = {}, origin = {};
    for (const k of ['price', 'vwap', 'ema9', 'ema20', 'rsi', 'rvol', 'support', 'resistance']) {
      const typed = n(t.manual[k]), calc = a.values[k];
      v[k] = typed ?? calc;
      origin[k] = typed != null ? 'entered or imported' : calc != null ? 'calculated from your CSV' : 'MISSING';
    }
    return { v, origin, a };
  }

  function plan(stock, settings) {
    const p = stock.plan;
    const entry = n(p.entry), stop = n(p.stop), target = n(p.target);
    const maxLoss = n(p.maxLoss) ?? n(settings.maxLoss), costs = n(p.costs) ?? n(settings.costs) ?? 0;
    const errors = [];
    if (entry == null || entry <= 0) errors.push('Entry price missing');
    if (stop == null || stop <= 0) errors.push('Stop-loss missing');
    if (target == null || target <= 0) errors.push('Target missing');
    if (entry != null && stop != null && stop >= entry && !stock.holding) errors.push('Stop-loss must be below entry (long trades only)');
    if (entry != null && target != null && target <= entry && !stock.holding) errors.push('Target must be above entry');
    if (stock.holding && stop != null && target != null && stop >= target) errors.push('Stop-loss must be below target');
    let suggested = null;
    if (!stock.holding && entry > 0 && stop > 0 && stop < entry && maxLoss > 0) {
      suggested = Math.max(0, Math.floor((maxLoss - costs) / (entry - stop) + 1e-9));
      const acct = n(settings.account);
      if (acct > 0) suggested = Math.min(suggested, Math.max(0, Math.floor((acct - costs) / entry)));
    }
    const shares = stock.holding ? n(stock.heldQty) : n(p.shares) ?? suggested;
    const ok = !errors.length && shares > 0;
    const risk = ok ? (entry - stop) * shares + costs : null;
    const profit = ok ? (target - entry) * shares - costs : null;
    const rr = ok && risk > 0 ? profit / risk : null;
    if (!errors.length && !(shares > 0)) errors.push(stock.holding ? 'Held quantity missing' : 'Position size is 0: risk per share is too large for your maximum loss');
    return { entry, stop, target, maxLoss, costs, suggested, shares, value: ok ? entry * shares : null, risk, profit, rr, errors, overRisk: risk != null && maxLoss != null && risk > maxLoss + 0.005, overCash: ok && n(settings.account) > 0 && entry * shares > n(settings.account) };
  }

  function evaluate(stock, session, settings) {
    const { v, origin, a } = values(stock), p = plan(stock, settings);
    const r = stock.research, t = stock.technical;
    const minRR = n(settings.minRR) ?? 2, minRvol = n(settings.minRvol) ?? 1.5;
    const has = s => !!(s && String(s).trim());
    const taps = t.taps || {}, tapped = k => taps[k] === 'yes' ? true : taps[k] === 'no' ? false : null;
    const read = k => tapped(k) != null ? `your reading: ${taps[k]}` : 'not recorded';
    const checks = []; // ok: true | false | null(unknown)
    const chk = (label, ok, detail) => checks.push({ label, ok, detail });
    const sourced = r.sources.some(s => has(s.url) || has(s.note));
    chk('Catalyst recorded with a source', has(r.catalyst) && r.catalystType !== 'none' ? sourced : false, has(r.catalyst) ? (sourced ? 'catalyst + source noted' : 'no source') : 'no catalyst recorded');
    chk('Market not bearish', session.market.bias ? session.market.bias !== 'bearish' : null, session.market.bias || 'not recorded');
    chk('Technical view bullish', t.assessment ? t.assessment === 'bullish' : null, t.assessment || 'not assessed');
    chk('Price above VWAP', v.price != null && v.vwap != null ? v.price > v.vwap : tapped('vwap'), v.vwap != null ? `${money(v.price)} vs ${money(v.vwap)}` : read('vwap'));
    chk('EMA 9 above EMA 20', v.ema9 != null && v.ema20 != null ? v.ema9 > v.ema20 : tapped('ema'), v.ema9 != null ? `${fx(v.ema9)} vs ${fx(v.ema20)}` : read('ema'));
    chk('RSI between 40 and 70', v.rsi != null ? v.rsi >= 40 && v.rsi <= 70 : tapped('rsi'), v.rsi != null ? fx(v.rsi, 1) : read('rsi'));
    chk(`Relative volume ≥ ${minRvol}×`, v.rvol != null ? v.rvol >= minRvol : tapped('rvol'), v.rvol != null ? fx(v.rvol) + '×' : read('rvol'));
    chk(`Net risk/reward ≥ ${minRR}`, p.rr != null ? p.rr >= minRR : null, p.rr != null ? fx(p.rr) : 'plan incomplete');

    const avoid = [], wait = [], exit = [], warnings = [], missing = [];
    for (const [k, label] of [['price', 'Price'], ['vwap', 'VWAP'], ['ema9', 'EMA 9'], ['ema20', 'EMA 20'], ['rsi', 'RSI 14'], ['rvol', 'Relative volume'], ['support', 'Support'], ['resistance', 'Resistance']])
      if (origin[k] === 'MISSING' && tapped({ ema9: 'ema', ema20: 'ema' }[k] || k) == null && !(settings.mode !== 'full' && (k === 'support' || k === 'resistance'))) missing.push(label);
    if (!has(t.source)) missing.push('Data source');
    if (!has(t.asOf)) missing.push('Data timestamp');
    if (t.delay === 'delayed') warnings.push('Market data is DELAYED. Re-check live prices before acting.');
    if (t.delay === 'eod') warnings.push('Market data is END OF DAY. It does not show today\'s trading.');
    if (!t.delay) missing.push('Real-time / delayed status');
    if (has(t.asOf)) {
      const age = (Date.parse(session.id + 'T15:30:00Z') - Date.parse(t.asOf)) / 864e5;
      if (age > 4) warnings.push('Market data looks STALE for this session date.');
    }
    if (a.lastBar && a.lastBar.slice(0, 10) < session.id) warnings.push(`Latest imported bar is ${a.lastBar}, before this session's date.`);

    if (stock.holding) {
      if (v.price != null && p.stop != null && v.price <= p.stop) exit.push(`Price ${money(v.price)} is at or below your stop-loss ${money(p.stop)}`);
      if (stock.invalidated) exit.push('You marked an invalidation condition as having happened');
      if (t.assessment === 'bearish') exit.push('Your technical assessment is bearish');
      if (v.price != null && p.target != null && v.price >= p.target) exit.push(`Price reached your target ${money(p.target)}`);
    } else {
      if (stock.invalidated) avoid.push('An invalidation condition has already happened');
      if (t.assessment === 'bearish') avoid.push('Technical assessment is bearish');
      if (p.rr != null && p.rr < minRR) avoid.push(`Net risk/reward ${fx(p.rr)} is below your minimum ${minRR}`);
      if (v.price != null && p.stop != null && v.price <= p.stop) avoid.push('Price is already at or below the planned stop');
    }
    checks.filter(c => c.ok === false).forEach(c => wait.push(`Not met: ${c.label} (${c.detail})`));
    checks.filter(c => c.ok === null).forEach(c => wait.push(`Unknown: ${c.label}`));
    p.errors.forEach(e => wait.push(e));
    if (!has(t.source) || !has(t.asOf) || !t.delay) wait.push('Data source, time or delay status not recorded');
    if (v.price == null) wait.push('No price recorded');
    if (p.overRisk) wait.push('Planned loss exceeds your maximum acceptable loss');
    if (p.overCash) wait.push('Position value exceeds your account size');
    if (!has(stock.plan.invalidation)) wait.push('No invalidation condition written');
    if (!stock.holding && v.price != null && p.entry != null) {
      if (v.price < p.entry * 0.998) wait.push(`Entry ${money(p.entry)} not reached yet (price ${money(v.price)})`);
      else if (v.price > p.entry * 1.01) wait.push('Price is more than 1% above planned entry: do not chase');
    }
    if (warnings.some(w => w.includes('STALE'))) wait.push('Data is stale');

    const suggestion = stock.holding ? (exit.length ? 'exit' : 'wait') : avoid.length ? 'avoid' : wait.length ? 'wait' : 'buy';
    const reasons = suggestion === 'exit' ? exit : suggestion === 'avoid' ? avoid : suggestion === 'wait' ? (wait.length ? wait : ['Holding: no exit condition recorded. Keep monitoring your stop and target.']) : checks.map(c => `${c.label} (${c.detail})`);
    return { v, origin, a, p, checks, missing, warnings, suggestion, reasons, passed: checks.filter(c => c.ok).length, unknown: checks.filter(c => c.ok === null).length };
  }

  function tradePL(t) {
    const e = n(t.entry), x = n(t.exit), q = n(t.qty), c = n(t.costs) ?? 0;
    return e != null && x != null && q != null ? (x - e) * q - c : null;
  }
  return { n, money, fx, values, plan, evaluate, tradePL, DECISIONS };
})();
