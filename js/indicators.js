/* Indicators calculated ONLY from bars the user imports. Anything that cannot be calculated is null. */
const IND = (() => {
  const etFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const toET = d => {
    const p = Object.fromEntries(etFmt.formatToParts(d).map(x => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  };
  const pad = n => String(n).padStart(2, '0');

  function parseTime(raw) {
    const s = raw.trim();
    if (/^\d{10}(\d{3})?$/.test(s)) return toET(new Date(s.length === 10 ? s * 1000 : +s));
    if (/(Z|[+-]\d\d:?\d\d)$/.test(s) && s.includes('T')) { const d = new Date(s); return isNaN(d) ? null : toET(d); }
    let m = s.match(/^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d{1,2}):(\d\d))?/);
    if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${pad(m[4])}:${m[5]}` : '' };
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d\d)(?::\d\d)?\s*([AP]M)?)?/i); // US month/day/year
    if (m) {
      let h = m[4] ? +m[4] : null;
      if (h !== null && m[6]) h = (h % 12) + (m[6].toUpperCase() === 'PM' ? 12 : 0);
      return { date: `${m[3]}-${pad(m[1])}-${pad(m[2])}`, time: h === null ? '' : `${pad(h)}:${m[5]}` };
    }
    return null;
  }

  function splitLine(line, sep) {
    const out = []; let cur = '', q = false;
    for (const c of line) {
      if (c === '"') q = !q;
      else if (c === sep && !q) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out.map(x => x.trim());
  }

  function parseCSV(text, intraday) {
    const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return { bars: [], skipped: 0, error: lines.length ? 'Need a header row and at least one data row.' : null };
    const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
    const head = splitLine(lines[0], sep).map(h => h.toLowerCase());
    const find = (...n) => head.findIndex(h => n.includes(h));
    const col = { t: find('time', 'date', 'datetime', 'timestamp', 'date/time'), o: find('open'), h: find('high'), l: find('low'), c: find('close', 'close/last', 'last'), v: find('volume', 'vol') };
    const missing = Object.entries(col).filter(([, i]) => i < 0).map(([k]) => ({ t: 'time/date', o: 'open', h: 'high', l: 'low', c: 'close', v: 'volume' })[k]);
    if (missing.length) return { bars: [], skipped: 0, error: 'Missing column(s): ' + missing.join(', ') };
    const num = x => { const s = String(x || '').replace(/[$\s]/g, '').replace(/,(?=\d{3}(\D|$))/g, ''); return /^-?\d*\.?\d+(e\+?\d+)?$/i.test(s) ? +s : NaN; };
    const map = new Map(); let skipped = 0, outside = 0;
    for (const line of lines.slice(1)) {
      const f = splitLine(line, sep);
      const t = parseTime(f[col.t] || '');
      const b = t && { date: t.date, time: intraday ? t.time : '', o: num(f[col.o]), h: num(f[col.h]), l: num(f[col.l]), c: num(f[col.c]), v: num(f[col.v]) };
      if (!b || ![b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) || b.l <= 0 || b.h < b.l || b.v < 0 || (intraday && !b.time)) { skipped++; continue; }
      if (intraday && (b.time < '09:30' || b.time >= '16:00')) { outside++; continue; }
      map.set(b.date + b.time, b);
    }
    const bars = [...map.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(e => e[1]);
    return { bars, skipped, outside, error: bars.length ? null : 'No usable rows. ' + (intraday ? 'Intraday rows need a date AND time within 09:30–16:00 New York.' : 'Check the date and number format.') };
  }

  function ema(vals, n) {
    const out = Array(vals.length).fill(null);
    if (vals.length < n) return out;
    let e = vals.slice(0, n).reduce((a, b) => a + b, 0) / n;
    out[n - 1] = e;
    for (let i = n; i < vals.length; i++) { e += (vals[i] - e) * 2 / (n + 1); out[i] = e; }
    return out;
  }

  function rsi(vals, n = 14) {
    if (vals.length < n + 1) return null;
    let g = 0, l = 0;
    for (let i = 1; i < vals.length; i++) {
      const d = vals[i] - vals[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (i <= n) { g += up / n; l += dn / n; }
      else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; }
    }
    if (l === 0) return g === 0 ? 50 : 100;
    return 100 - 100 / (1 + g / l);
  }

  /* VWAP series, restarting every day. */
  function vwapSeries(bars) {
    let day, pv = 0, v = 0;
    return bars.map(b => {
      if (b.date !== day) { day = b.date; pv = 0; v = 0; }
      pv += (b.h + b.l + b.c) / 3 * b.v; v += b.v;
      return v ? pv / v : null;
    });
  }

  /* Time-of-day relative volume: today so far vs. earlier days up to the same clock time. */
  function intradayRvol(bars) {
    if (!bars.length) return null;
    const last = bars[bars.length - 1], days = new Map();
    for (const b of bars) if (b.time <= last.time) days.set(b.date, (days.get(b.date) || 0) + b.v);
    const today = days.get(last.date); days.delete(last.date);
    const prev = [...days.values()].slice(-20);
    const avg = prev.reduce((a, b) => a + b, 0) / prev.length;
    return prev.length && avg ? { value: today / avg, days: prev.length } : null;
  }

  function dailyRvol(bars) {
    if (bars.length < 21) return null;
    const avg = bars.slice(-21, -1).reduce((a, b) => a + b.v, 0) / 20;
    return avg ? { value: bars[bars.length - 1].v / avg, days: 20 } : null;
  }

  /* Nearest swing low below / swing high above the price (3 bars each side, last 120 daily bars). */
  function levels(bars, price) {
    const d = bars.slice(-120), lows = [], highs = [], k = 3;
    for (let i = k; i < d.length - k; i++) {
      const w = d.slice(i - k, i + k + 1);
      if (d[i].l === Math.min(...w.map(b => b.l))) lows.push(d[i].l);
      if (d[i].h === Math.max(...w.map(b => b.h))) highs.push(d[i].h);
    }
    const s = lows.filter(x => x < price), r = highs.filter(x => x > price);
    return { support: s.length ? Math.max(...s) : null, resistance: r.length ? Math.min(...r) : null };
  }

  function trend(bars) {
    const c = bars.map(b => b.c), e9 = ema(c, 9).at(-1), e20 = ema(c, 20).at(-1), last = c.at(-1);
    if (e9 == null || e20 == null) return null;
    if (last > e20 && e9 > e20) return 'up';
    if (last < e20 && e9 < e20) return 'down';
    return 'sideways';
  }

  function volumeColours(bars) {
    const w = bars.slice(-20);
    const sum = f => w.filter(f).reduce((a, b) => a + b.v, 0);
    const green = sum(b => b.c >= b.o), red = sum(b => b.c < b.o);
    return green + red ? { greenPct: Math.round(green / (green + red) * 100), n: w.length } : null;
  }

  function analyse(dailyText, intraText) {
    const daily = parseCSV(dailyText, false), intra = parseCSV(intraText, true);
    const D = daily.bars, I = intra.bars;
    const day = I.length ? I.at(-1).date : null;
    const todayI = I.filter(b => b.date === day);
    const price = I.length ? I.at(-1).c : D.length ? D.at(-1).c : null;
    const base = I.length ? I : D, closes = base.map(b => b.c);
    const rv = I.length ? intradayRvol(I) : null, rvd = dailyRvol(D);
    return {
      daily, intra,
      frame: I.length ? 'intraday' : D.length ? 'daily' : null,
      values: {
        price,
        vwap: todayI.length ? vwapSeries(todayI).at(-1) : null,
        ema9: ema(closes, 9).at(-1) ?? null,
        ema20: ema(closes, 20).at(-1) ?? null,
        rsi: rsi(closes),
        rvol: rv ? rv.value : rvd ? rvd.value : null,
        ...(price != null && D.length ? levels(D, price) : { support: null, resistance: null })
      },
      rvolBasis: rv ? `today up to ${I.at(-1).time} ET vs ${rv.days} earlier day(s)${rv.days < 5 ? ' — small sample' : ''}` : rvd ? `daily bar ${D.at(-1).date} vs 20-day average (understated if that day was unfinished)` : '',
      dailyTrend: trend(D), intraTrend: trend(todayI.length >= 20 ? todayI : I),
      volume: volumeColours(I.length ? todayI : D),
      lastBar: I.length ? `${I.at(-1).date} ${I.at(-1).time} ET` : D.length ? D.at(-1).date : null
    };
  }
  return { parseCSV, ema, rsi, vwapSeries, analyse, toET };
})();
if (typeof module !== 'undefined') module.exports = IND;
