'use strict';
const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const { n, money, fx, DECISIONS } = RULES;
const help = k => `<button type="button" class="help" data-help="${k}" aria-label="What is ${esc(GLOSSARY[k][0])}?">?</button>`;
const badge = d => d ? `<span class="badge ${d}">${DECISIONS[d]}</span>` : '<span class="badge none">Not decided</span>';
const fact = '<span class="tag fact">FACT</span>', view = '<span class="tag view">MY VIEW</span>';
let settings, sessionId, saveTimer, pending = new Map(), renderSeq = 0;

/* ---------- persistence ---------- */
function save(store, obj) {
  pending.set(store + '/' + obj.id, [store, obj]);
  $('#saved').textContent = 'Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 350);
}
async function flush() {
  clearTimeout(saveTimer);
  const items = [...pending.values()]; pending = new Map();
  if (!items.length) return;
  try {
    for (const [s, o] of items) { if (s === 'stocks') o.updatedAt = new Date().toISOString(); await DB.put(s, o); }
    $('#saved').textContent = 'Saved ✓';
  } catch (e) { $('#saved').textContent = 'SAVE FAILED: ' + e.message; }
}
addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
addEventListener('pagehide', flush);

/* ---------- models ---------- */
function defaultDate() {
  const et = IND.toET(new Date()), d = new Date(et.date + 'T12:00:00Z');
  if (et.time >= '16:00') d.setUTCDate(d.getUTCDate() + 1);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const newSession = id => ({ id, market: { bias: '', notes: '' }, noTrade: false, noTradeReason: '', createdAt: new Date().toISOString() });
const newStock = (sid, ticker) => ({
  id: uid(), sessionId: sid, ticker, company: '', holding: false, heldQty: '', invalidated: false,
  research: { why: '', catalystType: '', catalyst: '', analyst: '', sector: '', sectorBias: '', interpretation: '', sources: [] },
  technical: { source: '', asOf: '', delay: '', taps: {}, dailyCSV: '', intraCSV: '', manual: {}, volumeRead: '', dailyTrend: '', intraTrend: '', assessment: '', reason: '' },
  plan: { trigger: '', entry: '', stop: '', target: '', maxLoss: '', costs: '', shares: '', invalidation: '' },
  draft: { decision: '', note: '' }, decision: null, versions: [], qi: 0, createdAt: new Date().toISOString()
});
const stocksOf = async sid => (await DB.all('stocks')).filter(s => s.sessionId === sid).sort((a, b) => a.createdAt < b.createdAt ? -1 : 1);
const fingerprint = s => JSON.stringify([s.research, s.technical, s.plan, s.holding, s.heldQty, s.invalidated]);
const isStale = s => s.decision && s.decision.fingerprint !== fingerprint(s);
/* The decision only counts while the inputs it was based on are unchanged. */
const current = s => s.decision && !isStale(s) ? s.decision.value : null;

function progress(s) {
  const r = s.research, t = s.technical, p = s.plan;
  return [!!r.catalystType, !!(t.source && t.delay && t.assessment), !!(p.entry && p.stop && p.target && p.invalidation), !!current(s)];
}

/* ---------- wizard questions ---------- */
const STEPS = ['Research', 'Technical', 'Plan', 'Decision'];
const opt = (path, pairs, cur) => `<div class="choices">${pairs.map(([v, l]) => `<label class="choice"><input type="radio" name="${path}" data-bind="${path}" value="${v}" ${cur === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`;
const area = (path, val, ph = '', rows = 4) => `<textarea data-bind="${path}" rows="${rows}" placeholder="${esc(ph)}" aria-label="${esc(ph || path)}">${esc(val)}</textarea>`;
const input = (path, val, type = 'text', ph = '', label = '') => `<input data-bind="${path}" type="${type}" ${type === 'number' ? 'step="any" min="0" inputmode="decimal"' : ''} value="${esc(val)}" placeholder="${esc(ph)}" aria-label="${esc(label || ph || path)}">`;
const field = (label, control) => `<label class="field"><span>${label}</span>${control}</label>`;
const BIAS = [['bullish', '▲ Bullish'], ['neutral', '■ Neutral'], ['bearish', '▼ Bearish']];
const TREND = [['up', '▲ Up'], ['sideways', '■ Sideways'], ['down', '▼ Down']];

const Q = [
  /* 1 Research */
  { step: 0, title: s => `Do you already own ${s.ticker}?`, body: s => opt('holding', [['false', 'No, a new idea'], ['true', 'Yes, I hold it']], String(s.holding)) + (s.holding ? field('Shares held', input('heldQty', s.heldQty, 'number')) + '<p class="hint">In step 3, “entry” means your average purchase price.</p>' : '') },
  { step: 0, title: s => `Why is ${s.ticker} interesting today?`, body: s => field('Company name (optional)', input('company', s.company)) + area('research.why', s.research.why, 'One or two sentences') },
  { step: 0, title: () => 'What is the news or catalyst? ' + help('catalyst'), body: s => opt('research.catalystType', [['earnings', 'Earnings'], ['news', 'Company news'], ['analyst', 'Analyst action'], ['sector', 'Sector / macro'], ['none', 'No clear catalyst']], s.research.catalystType) + `<p>${fact} Write only what was reported.</p>` + area('research.catalyst', s.research.catalyst, 'What happened, when, and who reported it') },
  { step: 0, title: () => 'Any analyst upgrades or downgrades? ' + help('analyst'), body: s => `<p>${fact} Leave empty if you have not checked. Write “None found” if you checked.</p>` + area('research.analyst', s.research.analyst, 'Firm, date, old → new rating or price target', 3) },
  { step: 0, title: () => 'How is the sector doing?', body: (s, x) => field(fact + ' Sector and what you observed', area('research.sector', s.research.sector, 'e.g. Semiconductors; sector ETF up 1.2% at 10:00 ET', 3)) + opt('research.sectorBias', BIAS, s.research.sectorBias) + `<p class="hint">Overall market (set on the Today page): <b>${esc(x.session.market.bias || 'not recorded')}</b></p>` },
  { step: 0, title: () => 'What do you think it means?', body: s => `<p>${view} Your interpretation, kept apart from the facts.</p>` + area('research.interpretation', s.research.interpretation, 'Why this could move the price, and what could make you wrong') },
  { step: 0, title: () => 'Which sources support this?', body: s => s.research.sources.map((src, i) => `<div class="source">${input(`research.sources.${i}.url`, src.url, 'url', 'https://…', 'Source link')}${input(`research.sources.${i}.note`, src.note, 'text', 'What this source says')}<div class="row">${/^https?:\/\//i.test(src.url) ? `<a href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : '<span></span>'}<button type="button" class="link" data-act="delsource" data-i="${i}">Remove</button></div></div>`).join('') + '<button type="button" class="btn ghost" data-act="addsource">+ Add source</button>' },
  /* 2 Technical */
  { step: 1, title: () => 'Where does your market data come from?', body: s => field('Source (broker, charting site…)', input('technical.source', s.technical.source)) + field('Data as of (your local time)', input('technical.asOf', s.technical.asOf, 'datetime-local')) + opt('technical.delay', [['realtime', 'Real-time'], ['delayed', 'Delayed'], ['eod', 'End of day']], s.technical.delay) },
  { step: 1, title: () => 'Import daily price bars (optional)', body: s => csvBody(s, 'dailyCSV', false) },
  { step: 1, title: () => 'Import intraday bars (optional)', body: s => csvBody(s, 'intraCSV', true) },
  { step: 1, title: () => 'Check the numbers', body: (s, x) => {
    const { v, origin, a } = x.ev;
    const rows = [['price', 'Price', ''], ['vwap', 'VWAP', 'vwap'], ['ema9', 'EMA 9', 'ema'], ['ema20', 'EMA 20', 'ema'], ['rsi', 'RSI 14', 'rsi'], ['rvol', 'Relative volume', 'rvol'], ['support', 'Support', 'support'], ['resistance', 'Resistance', 'support']];
    return `<p class="hint">Calculated values come from your CSV${a.frame ? ` (${a.frame} bars, last ${esc(a.lastBar)})` : ''}. Type a value to override it, or to enter it from your chart. Leave unknown values empty.</p>${chart(s, v)}<div class="nums">${rows.map(([k, l, h]) => `<div class="num"><span>${l} ${h ? help(h) : ''}</span>${input('technical.manual.' + k, s.technical.manual[k] ?? '', 'number', a.values[k] != null ? a.values[k].toFixed(2) : 'missing', l)}<small data-origin="${k}" class="${origin[k] === 'MISSING' ? 'missing' : ''}">${origin[k]}</small></div>`).join('')}</div>${a.rvolBasis ? `<p class="hint">RVOL basis: ${esc(a.rvolBasis)}.</p>` : ''}<div data-live="meaning">${meaning(x.ev)}</div>`;
  } },
  { step: 1, title: () => 'What are the trends? ' + help('trend'), body: (s, x) => `<p>Daily chart ${x.ev.a.dailyTrend ? `<small>(rule of thumb from CSV: ${x.ev.a.dailyTrend})</small>` : ''}</p>${opt('technical.dailyTrend', TREND, s.technical.dailyTrend)}<p>Intraday chart ${x.ev.a.intraTrend ? `<small>(rule of thumb from CSV: ${x.ev.a.intraTrend})</small>` : ''}</p>${opt('technical.intraTrend', TREND, s.technical.intraTrend)}` },
  { step: 1, title: () => 'What does the volume tell you? ' + help('volume'), body: (s, x) => (x.ev.a.volume ? `<p>${fact} In the last ${x.ev.a.volume.n} imported bars, <b class="up">${x.ev.a.volume.greenPct}% of volume was in green bars</b> and <b class="down">${100 - x.ev.a.volume.greenPct}% in red bars</b>.</p>` : '<p class="missing">No volume bars imported. Describe what you see on your chart.</p>') + `<p>${view}</p>` + area('technical.volumeRead', s.technical.volumeRead, 'e.g. Large green bars on the breakout, light red bars on the pullback') },
  { step: 1, title: () => 'Your overall technical view? ' + help('assessment'), body: s => opt('technical.assessment', BIAS, s.technical.assessment) + `<p>${view}</p>` + area('technical.reason', s.technical.reason, 'Which observations lead you to this?', 3) },
  /* 3 Plan */
  { step: 2, title: s => (s.holding ? 'What is your average purchase price? ' : 'Where would you enter? ') + help('entry'), body: (s, x) => levelsLine(x.ev) + field('Entry price (USD)', input('plan.entry', s.plan.entry, 'number')) + (s.holding ? '' : field('What must happen before you buy?', area('plan.trigger', s.plan.trigger, 'e.g. Breaks $52 and holds above VWAP with rising volume', 3))) },
  { step: 2, title: () => 'Where is your stop-loss? ' + help('stop'), body: (s, x) => levelsLine(x.ev) + field('Stop-loss (USD)', input('plan.stop', s.plan.stop, 'number')) },
  { step: 2, title: () => 'What is your target? ' + help('target'), body: (s, x) => levelsLine(x.ev) + field('Target price (USD)', input('plan.target', s.plan.target, 'number')) },
  { step: 2, title: () => 'How much can you lose on this trade? ' + help('size'), body: (s, x) => field('Maximum acceptable loss (USD)', input('plan.maxLoss', s.plan.maxLoss, 'number', settings.maxLoss ? 'default ' + settings.maxLoss : 'e.g. 50')) + field('Estimated total broker costs, buy + sell (USD)', input('plan.costs', s.plan.costs, 'number', 'default ' + (settings.costs || 0))) + (s.holding ? '' : field('Shares (empty = use suggestion)', input('plan.shares', s.plan.shares, 'number'))) + `<div data-live="calc">${calc(x.ev.p, s)}</div>` },
  { step: 2, title: () => 'What would invalidate the trade? ' + help('invalidation'), body: s => area('plan.invalidation', s.plan.invalidation, 'e.g. Loses VWAP on heavy volume; market turns sharply red; news is denied') + `<label class="check"><input type="checkbox" data-bind="invalidated" ${s.invalidated ? 'checked' : ''}> One of these has already happened</label>` },
  /* 4 Decision */
  { step: 3, title: s => `Your decision on ${s.ticker}`, body: (s, x) => decisionBody(s, x.ev) }
];

function csvBody(s, key, intra) {
  const res = IND.parseCSV(s.technical[key], intra);
  return `<p class="hint">Export ${intra ? '1, 5 or 15-minute bars (include earlier days for time-of-day RVOL)' : 'at least 3–6 months of daily bars'} with columns <code>time, open, high, low, close, volume</code>. ${intra ? 'Times without a time zone are read as New York time. Pre- and after-market rows are ignored.' : ''} No CSV? Skip and type values on the next screens.</p>
  <label class="btn ghost">Choose CSV file<input type="file" accept=".csv,.txt,text/csv" data-csv="${key}" hidden></label>
  ${area('technical.' + key, s.technical[key], 'Or paste CSV here', 5)}
  <p data-live="csv" data-key="${key}">${csvStatus(res)}</p>`;
}
const csvStatus = r => r.error ? `<span class="missing">${esc(r.error)}</span>` : r.bars.length ? `✓ ${r.bars.length} bars, ${r.bars[0].date} → ${r.bars.at(-1).date}${r.skipped ? ` · <span class="missing">${r.skipped} unreadable rows skipped</span>` : ''}${r.outside ? ` · ${r.outside} outside regular hours ignored` : ''}` : '<span class="hint">Nothing imported.</span>';

const levelsLine = ({ v }) => `<p class="hint">Price ${money(v.price)} · Support ${money(v.support)} · Resistance ${money(v.resistance)} · VWAP ${money(v.vwap)}</p>`;

function meaning({ v }) {
  const out = [];
  if (v.price != null && v.vwap != null) out.push(`Price is ${v.price > v.vwap ? '<b class="up">above</b>' : '<b class="down">below</b>'} VWAP: today's average buyer is ${v.price > v.vwap ? 'in profit' : 'at a loss'}.`);
  if (v.ema9 != null && v.ema20 != null) out.push(`EMA 9 is ${v.ema9 > v.ema20 ? '<b class="up">above</b> EMA 20: short-term momentum points up' : '<b class="down">below</b> EMA 20: short-term momentum points down'}.`);
  if (v.rsi != null) out.push(`RSI ${v.rsi.toFixed(0)}: ${v.rsi > 70 ? 'stretched upward' : v.rsi < 30 ? 'stretched downward' : v.rsi >= 50 ? 'moderately positive momentum' : 'soft momentum'}.`);
  if (v.rvol != null) out.push(`Volume is ${v.rvol.toFixed(1)}× normal: ${v.rvol >= 1.5 ? 'unusual interest' : v.rvol >= 1 ? 'about average' : 'quiet'}.`);
  return out.length ? `<h4>In plain language ${view.replace('MY VIEW', 'INTERPRETATION')}</h4><ul>${out.map(o => `<li>${o}</li>`).join('')}</ul>` : '';
}

function calc(p, s) {
  const box = (l, v, c = '') => `<div class="stat ${c}"><small>${l}</small><b>${v}</b></div>`;
  return `<div class="stats">${s.holding ? box('Shares held', p.shares ?? '—') : box('Suggested shares', p.suggested ?? '—') + box('Planned shares', p.shares ?? '—')}
  ${box('Position value', money(p.value))}${box('Loss if stopped', money(p.risk == null ? null : -p.risk), 'down')}${box('Profit at target', money(p.profit), 'up')}${box('Net risk/reward ' + help('rr'), p.rr == null ? '—' : p.rr.toFixed(2))}</div>
  ${p.errors.map(e => `<p class="missing">⚠ ${esc(e)}</p>`).join('')}${p.overRisk ? '<p class="missing">⚠ This size risks more than your maximum loss.</p>' : ''}${p.overCash ? '<p class="missing">⚠ Position is larger than your account.</p>' : ''}`;
}

const checklist = ev => `<ul class="checks">${ev.checks.map(c => `<li class="${c.ok === true ? 'ok' : c.ok === false ? 'no' : 'unk'}"><i>${c.ok === true ? '✓' : c.ok === false ? '✕' : '?'}</i>${esc(c.label)} <small>${esc(c.detail)}</small></li>`).join('')}</ul>`;
const warnBox = ev => (ev.warnings.length || ev.missing.length) ? `<div class="warn">${ev.warnings.map(w => `<p>⚠ ${esc(w)}</p>`).join('')}${ev.missing.length ? `<p><b>Missing data:</b> ${ev.missing.join(', ')}</p>` : ''}</div>` : '';

function decisionBody(s, ev) {
  const options = s.holding ? ['exit', 'wait', 'avoid'] : ['buy', 'wait', 'avoid'];
  const chosen = s.draft.decision;
  const blocked = d => d === 'buy' && (ev.p.errors.length || ev.v.price == null);
  return `${isStale(s) ? '<p class="warn">You changed the inputs after deciding. Review and record the decision again.</p>' : current(s) ? `<p>Recorded: ${badge(s.decision.value)} on ${new Date(s.decision.at).toLocaleString()}</p>` : ''}
  ${warnBox(ev)}${checklist(ev)}
  <div class="suggest"><small>Rules suggest</small> ${badge(ev.suggestion)}<ul>${ev.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>
  ${s.ai?.decision ? `<p class="warn"><b>AI suggested: ${DECISIONS[s.ai.decision]}</b> (opinion, not recorded). ${esc(s.ai.reason)}</p>` : ''}
  <p><b>You decide.</b> “Avoid” and “Wait” are good outcomes.${s.holding ? ' For a held stock, “Wait” means keep it and watch your stop.' : ''}</p>
  ${opt('draft.decision', options.filter(d => !blocked(d)).map(d => [d, DECISIONS[d]]), chosen)}
  ${!s.holding && blocked('buy') ? '<p class="hint">“Buy candidate” unlocks once there is a price and a complete plan (entry, stop, target, size).</p>' : ''}
  ${field('Your reasoning <small>(required if you differ from the suggestion)</small>', area('draft.note', s.draft.note, 'Short explanation', 3))}
  <button type="button" class="btn primary" data-act="decide">Record decision</button><p id="decerr" class="missing" role="alert"></p>
  ${s.versions.length ? `<details><summary>History (${s.versions.length})</summary>${s.versions.map((v, i) => `<button type="button" class="link" data-act="version" data-i="${i}">${new Date(v.decision.at).toLocaleString()} · ${DECISIONS[v.decision.value]}</button>`).join('')}</details>` : ''}`;
}

/* ---------- quick mode: four screens, mostly taps ---------- */
const YN = [['yes', 'Yes'], ['no', 'No'], ['unsure', 'Not sure']];
const tapQ = (s, k, q, h) => `<p><b>${q}</b> ${help(h)}</p>${opt('technical.taps.' + k, YN, s.technical.taps[k])}`;
const tapOr = (s, ev, k, keys, q, h) => keys.every(x => ev.v[x] != null)
  ? `<p><b>${q}</b><br><small>Answered from your numbers: ${keys.map(x => (x === 'price' ? 'price' : x.toUpperCase()) + ' ' + ev.v[x]).join(', ')}</small></p>` : tapQ(s, k, q, h);
const QUICK = [
  { step: 0, title: s => `Why ${esc(s.ticker)} today? ` + help('catalyst'), body: s => opt('research.catalystType', [['earnings', 'Earnings'], ['news', 'Company news'], ['analyst', 'Analyst action'], ['sector', 'Sector move'], ['none', 'No clear reason']], s.research.catalystType)
    + field('The news in one line', input('research.catalyst', s.research.catalyst, 'text', 'What happened?'))
    + field('Link or where you read it', input('research.sources.0.url', s.research.sources[0].url, 'text', 'Paste a link or type the site name'))
    + '<p><b>Do you already own it?</b></p>' + opt('holding', [['false', 'No'], ['true', 'Yes']], String(s.holding)) + (s.holding ? field('Shares held', input('heldQty', s.heldQty, 'number')) : '') },
  { step: 1, title: () => 'Look at your chart', body: (s, x) => (s.technical.source.startsWith('AI') ? '<p class="warn">Numbers were collected by AI. Check them against your chart.</p>' : '') + field('Price now (USD)', input('technical.manual.price', s.technical.manual.price ?? '', 'number'))
    + '<p><b>Is that price live?</b></p>' + opt('technical.delay', [['realtime', 'Live'], ['delayed', 'Delayed'], ['eod', 'Last close']], s.technical.delay)
    + tapOr(s, x.ev, 'vwap', ['price', 'vwap'], 'Is the price above the VWAP line?', 'vwap') + tapOr(s, x.ev, 'ema', ['ema9', 'ema20'], 'Is the EMA 9 line above EMA 20?', 'ema') + tapOr(s, x.ev, 'rsi', ['rsi'], 'Is RSI between 40 and 70?', 'rsi') + tapOr(s, x.ev, 'rvol', ['rvol'], 'Is volume clearly higher than usual?', 'rvol')
    + '<p><b>Overall, how does it look?</b></p>' + opt('technical.assessment', BIAS, s.technical.assessment) },
  { step: 2, title: () => 'Your plan', body: (s, x) => (s.ai ? '<p class="warn">Filled in by AI as a proposal. Check and change anything you disagree with.</p>' : '') + field((s.holding ? 'Average price you paid ' : 'Buy at ') + help('entry'), input('plan.entry', s.plan.entry, 'number'))
    + field('Sell if it falls to (stop-loss) ' + help('stop'), input('plan.stop', s.plan.stop, 'number'))
    + field('Take profit at (target) ' + help('target'), input('plan.target', s.plan.target, 'number'))
    + (settings.maxLoss ? '' : field('Most you are willing to lose (USD)', input('plan.maxLoss', s.plan.maxLoss, 'number')))
    + `<div data-live="calc">${calc(x.ev.p, s)}</div><p><b>The idea is wrong if…</b></p>`
    + opt('plan.invalidation', [...new Set(['Price drops below VWAP', 'The market turns sharply down', 'The news turns out wrong', s.plan.invalidation].filter(Boolean))].map(v => esc(v)).map(v => [v, v]), s.plan.invalidation) },
  Q.at(-1)
];

const AI_PROMPT = `Research the US stock: TICKER
Search the web now and reply with ONLY one JSON object in a code block, in exactly this shape:

{
  "ticker": "",
  "company": "",
  "why_today": "one sentence",
  "catalyst_type": "earnings | news | analyst | sector | none",
  "catalyst": "the most important recent news, with its date",
  "analyst": "recent upgrades/downgrades with firm and date",
  "sector": "sector and how it is moving",
  "sector_bias": "bullish | neutral | bearish",
  "market": "how the S&P 500 and Nasdaq are moving",
  "market_bias": "bullish | neutral | bearish",
  "data_as_of": "2026-01-31T15:45:00-05:00",
  "data_delay": "realtime | delayed | eod",
  "data_source": "site name",
  "price": null, "vwap": null, "ema9": null, "ema20": null,
  "rsi": null, "rvol": null, "support": null, "resistance": null,
  "sources": [{"url": "https://...", "note": "what this page supports"}],
  "interpretation": "why this could move the price and what could go wrong",
  "daily_trend": "up | sideways | down",
  "intraday_trend": "up | sideways | down",
  "volume_read": "what recent volume shows",
  "assessment": "bullish | neutral | bearish",
  "assessment_reason": "which observations lead to this",
  "plan": {"trigger": "what must happen before buying", "entry": null, "stop": null, "target": null, "invalidation": "what would prove the idea wrong"},
  "suggested_decision": {"value": "buy | wait | avoid", "reason": "short, based on the facts above"}
}

Rules:
- Facts (news, analyst, prices, indicators): never guess, estimate or calculate from memory. If you cannot find it on a page you opened, use null (or "" for text).
- Opinions (bias, trends, interpretation, assessment, plan, suggested_decision): base them only on the facts you found. If the facts are not enough, use "" or null.
- plan is a long (buy) idea: stop below entry, target above entry, levels tied to support and resistance. No price found means no plan.
- "wait" and "avoid" are good answers. Do not force "buy".
- Numbers are plain numbers, no $ or %. rvol is today's volume divided by average volume.
- ema9, ema20, rsi and vwap must be from the same timeframe; say which in data_source.
- data_as_of is the time of the price data, not the time now.
- Every fact needs a link in sources that you actually opened.`;

/* ---------- chart ---------- */
function chart(s, v) {
  const t = s.technical;
  let bars = IND.parseCSV(t.intraCSV, true).bars; const intra = bars.length > 0;
  if (!intra) bars = IND.parseCSV(t.dailyCSV, false).bars;
  if (!bars.length) return '';
  const c = bars.map(b => b.c), N = 60, cut = a => a.slice(-N);
  const lines = [['e9', cut(IND.ema(c, 9))], ['e20', cut(IND.ema(c, 20))]];
  if (intra) lines.push(['vw', cut(IND.vwapSeries(bars))]);
  const w = cut(bars), lo = Math.min(...w.map(b => b.l)), hi = Math.max(...w.map(b => b.h)), pad = (hi - lo) * .05 || 1;
  const W = 600, y = p => 10 + (hi + pad - p) / (hi - lo + 2 * pad) * 190, step = W / N, x = i => i * step + step / 2;
  const maxV = Math.max(...w.map(b => b.v)) || 1;
  const candles = w.map((b, i) => { const k = b.c >= b.o ? 'g' : 'r'; return `<line class="${k}" x1="${x(i)}" x2="${x(i)}" y1="${y(b.h)}" y2="${y(b.l)}"/><rect class="${k}" x="${x(i) - step * .32}" width="${step * .64}" y="${y(Math.max(b.o, b.c))}" height="${Math.max(1, Math.abs(y(b.o) - y(b.c)))}"/><rect class="${k} vol" x="${x(i) - step * .32}" width="${step * .64}" y="${270 - b.v / maxV * 55}" height="${b.v / maxV * 55}"/>`; }).join('');
  const paths = lines.map(([k, a]) => `<polyline class="${k}" points="${a.map((p, i) => p == null || p < lo - pad || p > hi + pad ? '' : `${x(i)},${y(p)}`).join(' ')}"/>`).join('');
  const lv = [v.support, v.resistance].filter(p => p != null && p >= lo - pad && p <= hi + pad).map(p => `<line class="lvl" x1="0" x2="${W}" y1="${y(p)}" y2="${y(p)}"/>`).join('');
  return `<figure><svg viewBox="0 0 ${W} 272" role="img" aria-label="Price and volume chart">${candles}${lv}${paths}</svg><figcaption>${intra ? 'Intraday' : 'Daily'}, last ${w.length} bars · ${money(lo)}–${money(hi)} · <span class="k e9">EMA 9</span> <span class="k e20">EMA 20</span> ${intra ? '<span class="k vw">VWAP</span>' : ''} <span class="k lvl">support/resistance</span></figcaption></figure>`;
}

/* ---------- views ---------- */
async function getSession(id) { return (await DB.get('sessions', id)) || newSession(id); }

async function dashboard() {
  const session = await getSession(sessionId), stocks = await stocksOf(sessionId);
  const all = (await DB.all('sessions')).sort((a, b) => a.id < b.id ? 1 : -1);
  const evs = stocks.map(s => ({ s, ev: RULES.evaluate(s, session, settings) }));
  const top = evs.filter(x => current(x.s) === 'buy').sort((a, b) => b.ev.passed - a.ev.passed || (b.ev.p.rr ?? 0) - (a.ev.p.rr ?? 0));
  const allDecided = stocks.length && stocks.every(current);
  const html = `
  <section class="bar"><label>Session date <input type="date" id="date" value="${sessionId}"></label>
  ${all.length ? `<label>Past sessions <select id="past"><option value="">Choose…</option>${all.map(s => `<option value="${s.id}">${s.id}</option>`).join('')}</select></label>` : ''}</section>
  <section class="card"><h2>How is the overall market?</h2>
    ${opt('market.bias', BIAS, session.market.bias)}
    ${area('market.notes', session.market.notes, 'Observed facts: index futures, S&P 500 / Nasdaq moves, scheduled data releases, source', 2)}
  </section>
  <section><h2>Stocks <small>${stocks.length}/5 · aim for 3–5</small></h2>
    <div class="cards">${evs.map(({ s, ev }) => { const pr = progress(s); return `<article class="card stock ${current(s) || ''}">
      <header><h3>${esc(s.ticker)}</h3>${badge(current(s))}</header>
      <p>${esc(s.research.why || s.research.catalyst || 'Research not started')}</p>
      <ol class="steps">${STEPS.map((l, i) => `<li class="${pr[i] ? 'done' : ''}">${pr[i] ? '✓ ' : ''}${l}</li>`).join('')}</ol>
      <p class="hint">${ev.passed}/${ev.checks.length} checks met · ${ev.unknown} unknown · R/R ${fx(ev.p.rr)}</p>
      <div class="row"><a class="btn" href="#/stock/${s.id}">${current(s) ? 'Review' : 'Continue'}</a><button type="button" class="link" data-act="delstock" data-id="${s.id}">Remove</button></div></article>`; }).join('')}
    ${stocks.length < 5 ? `<form class="card add" id="add"><h3>Add a stock</h3><input name="ticker" required maxlength="8" pattern="[A-Za-z][A-Za-z.\\-]*" placeholder="Ticker, e.g. MSFT" aria-label="Ticker" autocapitalize="characters"><button class="btn primary">Add</button><p class="missing" id="adderr"></p></form>` : ''}
    </div>
  </section>
  <details class="card"><summary><b>Import from your AI assistant</b></summary>
    <p class="hint">Copy the prompt, replace TICKER, and paste the reply here. AI can get numbers wrong: check them against your chart.</p>
    <button type="button" class="btn ghost" data-act="copyprompt">Copy prompt</button>
    <textarea id="aijson" rows="6" placeholder="Paste the JSON reply" aria-label="AI reply"></textarea>
    <button type="button" class="btn primary" data-act="import">Import stock</button> <p id="implog" role="status"></p>
  </details>
  <p><button type="button" class="btn ghost" data-act="demo">Try a demo stock (made-up data)</button></p>
  ${stocks.length ? `<section class="card"><h2>Strongest candidates</h2>${top.length ? `<ol>${top.map(({ s, ev }) => `<li><b>${esc(s.ticker)}</b>: ${ev.passed}/${ev.checks.length} checks, R/R ${fx(ev.p.rr)}</li>`).join('')}</ol><p class="hint">Ordered by checks met, then risk/reward. This is not a probability of profit.</p>` : `<p>No buy candidates${allDecided ? '. <b>No trade is a valid result.</b>' : ' yet.'}</p>`}<a class="btn" href="#/shortlist">Compare all</a></section>` : ''}
  <section class="card"><label class="check"><input type="checkbox" data-bind="noTrade" ${session.noTrade ? 'checked' : ''}> <b>NO TRADE today</b></label>${session.noTrade ? area('noTradeReason', session.noTradeReason, 'Why? e.g. weak market, nothing met my conditions', 2) : ''}</section>`;
  return { html, obj: session, store: 'sessions', after() {
    $('#date').onchange = e => { if (e.target.value) { flush().then(() => { sessionId = e.target.value; render(); }); } };
    const past = $('#past'); if (past) past.onchange = e => { if (e.target.value) { sessionId = e.target.value; render(); } };
    const add = $('#add');
    if (add) add.onsubmit = async e => {
      e.preventDefault();
      const ticker = add.ticker.value.trim().toUpperCase(), list = await stocksOf(sessionId);
      if (list.some(s => s.ticker === ticker)) return void ($('#adderr').textContent = 'Already in this session.');
      if (list.length >= 5) return;
      const s = newStock(sessionId, ticker);
      pending.delete('sessions/' + session.id);
      await DB.put('sessions', session); await DB.put('stocks', s);
      location.hash = '#/stock/' + s.id;
    };
  } };
}

async function wizard(id) {
  const s = await DB.get('stocks', id);
  if (!s) return { html: '<p>Stock not found. <a href="#/">Back</a></p>' };
  sessionId = s.sessionId;
  const session = await getSession(s.sessionId);
  s.technical.taps ||= {};
  if (!s.research.sources.length) s.research.sources.push({ url: '', note: '' });
  const list = settings.mode === 'full' ? Q : QUICK;
  const i = Math.min(Math.max(s.qi, 0), list.length - 1), q = list[i];
  const x = { session, ev: RULES.evaluate(s, session, settings) };
  const first = st => list.findIndex(a => a.step === st), pr = progress(s);
  const html = `<p><a href="#/">← Today</a> · <b>${esc(s.ticker)}</b> · ${s.sessionId} · <button type="button" class="link" data-act="mode">${settings.mode === 'full' ? 'Use quick mode' : 'Use detailed mode'}</button></p>
  <ol class="steps big">${STEPS.map((l, k) => `<li class="${k === q.step ? 'on' : ''} ${pr[k] ? 'done' : ''}"><button type="button" data-act="goto" data-i="${first(k)}">${k + 1}. ${l}</button></li>`).join('')}</ol>
  <progress max="${list.length}" value="${i + 1}" aria-label="Question ${i + 1} of ${list.length}"></progress>
  <section class="card question"><h2>${q.title(s)}</h2>${q.body(s, x)}</section>
  <div class="row nav">${i ? `<button type="button" class="btn ghost" data-act="goto" data-i="${i - 1}">Back</button>` : '<span></span>'}${i < list.length - 1 ? `<button type="button" class="btn primary" data-act="goto" data-i="${i + 1}">Next</button>` : '<a class="btn" href="#/">Done</a>'}</div>`;
  return { html, obj: s, store: 'stocks', session };
}

async function shortlist() {
  const session = await getSession(sessionId), stocks = await stocksOf(sessionId);
  const rank = { buy: 0, exit: 1, wait: 2, avoid: 3 };
  const rows = stocks.map(s => ({ s, ev: RULES.evaluate(s, session, settings) }))
    .sort((a, b) => (rank[current(a.s)] ?? 4) - (rank[current(b.s)] ?? 4) || b.ev.passed - a.ev.passed);
  const heads = ['Stock', 'Reason', 'Catalyst', 'Market & technical', 'Volume', 'Risk/reward', 'Entry', 'Stop', 'Target', 'Final decision'];
  const html = `<h1>Shortlist · ${sessionId}</h1>${session.noTrade ? `<p class="warn"><b>NO TRADE today.</b> ${esc(session.noTradeReason)}</p>` : ''}
  ${rows.length ? `<table class="compare"><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(({ s, ev }) => {
    const cells = [
      `<a href="#/stock/${s.id}"><b>${esc(s.ticker)}</b></a>`, esc(s.research.why || s.research.catalyst) || '—', esc(s.research.catalyst) || '<span class="missing">none recorded</span>',
      `Market: ${esc(session.market.bias || '?')}<br>Technical: ${esc(s.technical.assessment || '?')}<br><small>${ev.passed}/${ev.checks.length} checks${ev.missing.length ? ` · <span class="missing">${ev.missing.length} missing</span>` : ''}${s.technical.delay === 'delayed' ? ' · DELAYED' : s.technical.delay === 'eod' ? ' · END OF DAY' : ''}</small>`,
      ev.v.rvol != null ? `${ev.v.rvol.toFixed(2)}× ${ev.v.rvol >= (n(settings.minRvol) ?? 1.5) ? '✓' : '✕'}` : s.technical.taps?.rvol === 'yes' ? 'Higher than usual (your reading)' : s.technical.taps?.rvol === 'no' ? 'Not higher (your reading)' : '<span class="missing">missing</span>',
      fx(ev.p.rr), money(ev.p.entry), money(ev.p.stop), money(ev.p.target),
      `${badge(current(s))}${current(s) ? `<br><small>${esc(s.decision.explanation)}</small>` : ''}`];
    return `<tr class="${current(s) || ''}">${cells.map((c, i) => `<td data-label="${heads[i]}">${c}</td>`).join('')}</tr>`;
  }).join('')}</tbody></table><button type="button" class="btn ghost" data-act="print">Print / save as PDF</button>` : '<p>No stocks in this session. <a href="#/">Add one</a>.</p>'}`;
  return { html };
}

async function journal(editId) {
  const stocks = await DB.all('stocks'), trades = (await DB.all('trades')).sort((a, b) => a.entryDate < b.entryDate ? 1 : -1);
  const t = trades.find(x => x.id === editId) || {};
  const linkable = stocks.filter(s => s.versions.length).sort((a, b) => a.sessionId < b.sessionId ? 1 : -1);
  const total = trades.map(RULES.tradePL).filter(x => x != null);
  const num = (name, label, req) => field(label, `<input name="${name}" type="number" step="any" min="0" inputmode="decimal" value="${esc(t[name])}" ${req ? 'required' : ''}>`);
  const html = `<h1>Trade journal</h1>
  <form class="card" id="trade"><h2>${t.id ? 'Edit ' + esc(t.ticker) : 'Record a trade'}</h2>
  ${!t.id && !linkable.length ? '<p>Record a decision for a stock first. Trades link to the plan you made beforehand.</p>' : `
  ${t.id ? '' : field('Plan it belongs to', `<select name="stock" required><option value="">Choose…</option>${linkable.map(s => `<option value="${s.id}">${s.ticker} · ${s.sessionId} · ${DECISIONS[s.versions.at(-1).decision.value]}</option>`).join('')}</select>`)}
  <div class="grid">${field('Entry date', `<input type="date" name="entryDate" value="${esc(t.entryDate || sessionId)}" required>`)}${num('entry', 'Actual entry (USD)', true)}${num('qty', 'Quantity', true)}${num('exit', 'Actual exit (empty = still open)')}${field('Exit date', `<input type="date" name="exitDate" value="${esc(t.exitDate)}">`)}${num('costs', 'Total transaction costs (USD)')}</div>
  ${field('Did you follow the original plan?', `<select name="followed"><option value="">Not answered</option>${['Yes', 'Partly', 'No'].map(o => `<option ${t.followed === o ? 'selected' : ''}>${o}</option>`).join('')}</select>`)}
  ${field('Lessons learned', `<textarea name="lessons" rows="3">${esc(t.lessons)}</textarea>`)}
  <button class="btn primary">Save trade</button>`}</form>
  ${trades.length ? `<p>Realised P/L, closed trades: <b class="${total.reduce((a, b) => a + b, 0) >= 0 ? 'up' : 'down'}">${money(total.reduce((a, b) => a + b, 0))}</b> (${total.length})</p>` : ''}
  <div class="cards">${trades.map(x => { const pl = RULES.tradePL(x), p = x.planned.plan; return `<article class="card"><header><h3>${esc(x.ticker)}</h3><b class="${pl >= 0 ? 'up' : 'down'}">${pl == null ? 'Open' : money(pl)}</b></header>
  <p>${esc(x.entryDate)} · ${esc(x.qty)} sh · plan followed: ${esc(x.followed || '?')}</p>
  <p class="hint">Planned ${money(n(p.entry))} / stop ${money(n(p.stop))} / target ${money(n(p.target))}<br>Actual ${money(n(x.entry))} → ${money(n(x.exit))}</p>
  <p>${esc(x.lessons)}</p><div class="row"><a href="#/journal/${x.id}">Edit</a><button type="button" class="link" data-act="original" data-id="${x.id}">Original plan</button><button type="button" class="link" data-act="deltrade" data-id="${x.id}">Delete</button></div></article>`; }).join('')}</div>`;
  return { html, after() {
    const f = $('#trade');
    f.onsubmit = async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(f));
      let rec = t.id ? { ...t } : null;
      if (!rec) {
        const s = stocks.find(k => k.id === d.stock);
        rec = { id: uid(), stockId: s.id, ticker: s.ticker, sessionId: s.sessionId, planned: structuredClone(s.versions.at(-1)) };
      }
      delete d.stock; Object.assign(rec, d);
      await DB.put('trades', rec);
      if (location.hash === '#/journal') render(); else location.hash = '#/journal';
    };
  } };
}

async function settingsView() {
  const html = `<h1>Settings</h1><section class="card">
  ${field('Account size available for trading (USD, optional)', input('account', settings.account, 'number'))}
  ${field('Default maximum loss per trade (USD)', input('maxLoss', settings.maxLoss, 'number'))}
  ${field('Default total broker costs, buy + sell (USD)', input('costs', settings.costs, 'number'))}
  ${field('Minimum net risk/reward', input('minRR', settings.minRR, 'number'))}
  ${field('Minimum relative volume', input('minRvol', settings.minRvol, 'number'))}</section>
  <section class="card"><h2>Backup</h2><p>Data lives only in this browser. Export regularly, and use export/import to move between devices.</p>
  <button type="button" class="btn" data-act="export">Export backup</button> <label class="btn ghost">Import backup<input type="file" id="imp" accept=".json,application/json" hidden></label></section>`;
  return { html, obj: settings, store: 'settings', after() {
    $('#imp').onchange = async e => {
      const file = e.target.files[0];
      if (!file || !confirm('Importing REPLACES all data in this browser. Continue?')) return;
      try { await flush(); await DB.importAll(JSON.parse(await file.text())); await loadSettings(); alert('Imported.'); render(); }
      catch (err) { alert('Import failed: ' + err.message); }
    };
  } };
}

/* ---------- router + events ---------- */
let ctx = {}, lastRoute = '';
async function render() {
  const seq = ++renderSeq;
  await flush();
  const [, route = '', id] = location.hash.split('/');
  const view = route === 'stock' ? await wizard(id) : route === 'shortlist' ? await shortlist() : route === 'journal' ? await journal(id) : route === 'settings' ? await settingsView() : await dashboard();
  if (seq !== renderSeq) return;
  const key = location.hash + '|' + (view.obj?.qi ?? '');
  const y = scrollY;
  ctx = view; app.innerHTML = view.html; view.after?.();
  scrollTo(0, key === lastRoute ? y : 0); lastRoute = key;
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === route));
}

function setPath(obj, path, value) {
  const keys = path.split('.'), last = keys.pop();
  keys.reduce((o, k) => o[k], obj)[last] = value;
}

app.addEventListener('input', e => {
  const el = e.target, path = el.dataset.bind;
  if (!path || !ctx.obj) return;
  let value = el.type === 'checkbox' ? el.checked : el.value;
  if (path === 'holding') { value = value === 'true'; ctx.obj.draft.decision = ''; }
  setPath(ctx.obj, path, value);
  /* Quick mode records when you checked the chart. */
  if (ctx.store === 'stocks' && settings.mode !== 'full' && (path === 'technical.delay' || path === 'technical.manual.price') && !ctx.obj.technical.source.startsWith('AI')) {
    const d = new Date(), t = ctx.obj.technical;
    t.asOf = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    t.source ||= 'My own chart';
  }
  save(ctx.store, ctx.obj);
  if (ctx.store === 'stocks') live(el);
});
/* Re-render only for controls that change what is on screen. */
app.addEventListener('change', e => {
  const p = e.target.dataset.bind;
  if (e.target.dataset.csv) return loadCSV(e.target);
  if (p === 'holding' || p === 'noTrade') return render();
  /* Update only the status line: a full re-render here would swallow a tap on "Next". */
  if (ctx.store === 'stocks' && /CSV$/.test(p || '')) {
    const key = p.split('.')[1], out = $(`[data-live=csv][data-key=${key}]`);
    if (out) out.innerHTML = csvStatus(IND.parseCSV(ctx.obj.technical[key], key === 'intraCSV'));
  }
});

function live(el) {
  const ev = RULES.evaluate(ctx.obj, ctx.session, settings);
  const c = $('[data-live=calc]'); if (c) c.innerHTML = calc(ev.p, ctx.obj);
  const m = $('[data-live=meaning]'); if (m) m.innerHTML = meaning(ev);
  app.querySelectorAll('[data-origin]').forEach(o => { o.textContent = ev.origin[o.dataset.origin]; o.className = ev.origin[o.dataset.origin] === 'MISSING' ? 'missing' : ''; });
}

async function loadCSV(el) {
  const file = el.files[0]; if (!file) return;
  if (file.size > 3e6) return alert('File is over 3 MB. Export fewer bars.');
  ctx.obj.technical[el.dataset.csv] = await file.text();
  save('stocks', ctx.obj); render();
}

function dialog(html) {
  const d = $('#dlg');
  d.innerHTML = html + '<form method="dialog"><button class="btn">Close</button></form>';
  d.showModal();
}
const snapshotHtml = (ticker, v) => `<h3>${esc(ticker)} · ${new Date(v.decision.at).toLocaleString()}</h3><p>${badge(v.decision.value)}</p><p>${esc(v.decision.explanation)}</p>
${v.ai?.decision ? `<p>AI suggested: ${DECISIONS[v.ai.decision]}. ${esc(v.ai.reason)}</p>` : ''}<h4>Research</h4><p>${fact} ${esc(v.research.catalyst || '—')}<br>${fact} Analyst: ${esc(v.research.analyst || '—')}<br>${view} ${esc(v.research.interpretation || '—')}</p><ul>${v.research.sources.map(s => `<li>${esc(s.url)} ${esc(s.note)}</li>`).join('')}</ul>
<h4>Technical at decision time</h4><p>Source: ${esc(v.technical.source || 'missing')} · ${esc(v.technical.asOf || 'no time')} · ${esc(v.technical.delay || 'delay unknown')}<br>${Object.entries(v.values).map(([k, x]) => `${k}: ${x == null ? 'missing' : x.toFixed(2)}`).join(' · ')}</p>
<p>Chart readings: ${esc(Object.entries(v.technical.taps || {}).map(([k, a]) => k + ': ' + a).join(', ') || 'none')}</p>
<h4>Plan</h4><p>Entry ${money(n(v.plan.entry))} · Stop ${money(n(v.plan.stop))} · Target ${money(n(v.plan.target))} · Shares ${v.calc.shares ?? '—'}<br>Trigger: ${esc(v.plan.trigger || '—')}<br>Invalid if: ${esc(v.plan.invalidation || '—')}</p>`;

/* Made-up values for trying the app; labelled as such everywhere it appears. */
async function demo() {
  const list = await stocksOf(sessionId);
  if (list.length >= 5 || list.some(s => s.ticker === 'DEMO')) return alert('Remove DEMO (or another stock) first.');
  const session = await getSession(sessionId), s = newStock(sessionId, 'DEMO'), d = new Date();
  session.market.bias ||= 'neutral';
  Object.assign(s.research, { why: 'SAMPLE DATA, not real', catalystType: 'news', catalyst: 'SAMPLE: new supply contract', sources: [{ url: 'https://example.com', note: 'sample' }] });
  Object.assign(s.technical, { source: 'Sample data', delay: 'eod', asOf: new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16), assessment: 'bullish', manual: { price: '50' }, taps: { vwap: 'yes', ema: 'yes', rsi: 'yes', rvol: 'yes' } });
  Object.assign(s.plan, { entry: '50', stop: '48.75', target: '53', maxLoss: '50', costs: '4', invalidation: 'Price drops below VWAP' });
  s.qi = 3;
  await DB.put('sessions', session); await DB.put('stocks', s);
  location.hash = '#/stock/' + s.id;
}

/* Imports facts collected by an AI assistant. Only known fields are read; views, plan and decision stay yours. */
async function importStock() {
  const out = m => { $('#implog').textContent = m; };
  let d;
  try {
    const raw = $('#aijson').value, a = raw.indexOf('{'), b = raw.lastIndexOf('}');
    d = JSON.parse(raw.slice(a, b + 1));
  } catch { return out('That is not valid JSON. Paste the whole reply for one stock.'); }
  const text = x => typeof x === 'string' ? x.trim().slice(0, 1000) : '';
  const ticker = text(d.ticker).toUpperCase();
  if (!/^[A-Z][A-Z.\-]{0,7}$/.test(ticker)) return out('No valid "ticker" found.');
  const list = await stocksOf(sessionId);
  if (list.length >= 5) return out('This session already has five stocks.');
  if (list.some(s => s.ticker === ticker)) return out(ticker + ' is already in this session. Remove it first to re-import.');
  const s = newStock(sessionId, ticker), r = s.research, t = s.technical;
  s.company = text(d.company);
  r.catalyst = text(d.catalyst); r.analyst = text(d.analyst); r.sector = text(d.sector);
  r.catalystType = ['earnings', 'news', 'analyst', 'sector', 'none'].includes(d.catalyst_type) ? d.catalyst_type : '';
  r.sources = (Array.isArray(d.sources) ? d.sources : []).filter(x => x && /^https?:\/\//i.test(x.url)).slice(0, 8).map(x => ({ url: text(x.url), note: text(x.note) }));
  for (const k of ['price', 'vwap', 'ema9', 'ema20', 'rsi', 'rvol', 'support', 'resistance'])
    if (typeof d[k] === 'number' && d[k] > 0 && Number.isFinite(d[k])) t.manual[k] = String(d[k]);
  t.source = 'AI-collected: ' + (text(d.data_source) || 'source not stated');
  t.delay = ['realtime', 'delayed', 'eod'].includes(d.data_delay) ? d.data_delay : '';
  const when = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(text(d.data_as_of)) ? d.data_as_of : NaN);
  if (!isNaN(when)) t.asOf = new Date(when - when.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  const pick = (x, ok) => ok.includes(x) ? x : '', price = x => typeof x === 'number' && x > 0 && Number.isFinite(x) ? String(x) : '';
  const mine = x => text(x) ? 'AI: ' + text(x) : '', BIASES = ['bullish', 'neutral', 'bearish'], TRENDS = ['up', 'sideways', 'down'];
  r.why = text(d.why_today); r.sectorBias = pick(d.sector_bias, BIASES); r.interpretation = mine(d.interpretation);
  t.dailyTrend = pick(d.daily_trend, TRENDS); t.intraTrend = pick(d.intraday_trend, TRENDS);
  t.volumeRead = mine(d.volume_read); t.assessment = pick(d.assessment, BIASES); t.reason = mine(d.assessment_reason);
  const p = d.plan || {};
  Object.assign(s.plan, { trigger: text(p.trigger), entry: price(p.entry), stop: price(p.stop), target: price(p.target), invalidation: text(p.invalidation) });
  const sd = d.suggested_decision || {};
  s.ai = { decision: pick(sd.value, ['buy', 'wait', 'avoid']), reason: text(sd.reason) };
  const session = await getSession(sessionId);
  session.market.bias ||= pick(d.market_bias, BIASES);
  if (text(d.market) && !session.market.notes.includes(text(d.market))) session.market.notes = [session.market.notes, 'AI: ' + text(d.market)].filter(Boolean).join('\n');
  await DB.put('sessions', session); await DB.put('stocks', s);
  location.hash = '#/stock/' + s.id;
}

async function decide() {
  const s = ctx.obj, ev = RULES.evaluate(s, ctx.session, settings), d = s.draft.decision, note = s.draft.note.trim();
  const err = m => { $('#decerr').textContent = m; };
  if (!d) return err('Choose a decision first.');
  if (d === 'buy' && (ev.p.errors.length || ev.v.price == null)) return err('A buy candidate needs a price and a complete plan.');
  if (d !== ev.suggestion && note.length < 10) return err('You differ from the suggestion. Write your reasoning (at least 10 characters).');
  const evidence = [s.research.catalyst && 'Catalyst: ' + s.research.catalyst.trim().slice(0, 140), `${ev.passed}/${ev.checks.length} checks met`,
    d === ev.suggestion ? ev.reasons.slice(0, 3).join('; ') : 'Differs from rules (' + DECISIONS[ev.suggestion] + ')',
    ev.missing.length && 'Missing: ' + ev.missing.join(', '), ev.warnings.join(' '), note && 'My reasoning: ' + note].filter(Boolean);
  s.decision = { value: d, at: new Date().toISOString(), explanation: evidence.join('. ').replace(/\.\./g, '.'), fingerprint: fingerprint(s) };
  s.versions.push(structuredClone({ decision: s.decision, research: s.research, technical: { ...s.technical, dailyCSV: '', intraCSV: '' }, plan: s.plan, calc: ev.p, ai: s.ai || null, values: ev.v, checks: ev.checks, market: ctx.session.market }));
  save('stocks', s); await render();
}

document.addEventListener('click', async e => {
  const h = e.target.closest('[data-help]');
  if (h) { e.preventDefault(); const [t, body] = GLOSSARY[h.dataset.help]; return dialog(`<h3>${t}</h3><p>${body}</p>`); }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const { act, i, id } = b.dataset, s = ctx.obj;
  if (act === 'goto') { s.qi = +i; save('stocks', s); render(); }
  else if (act === 'mode') { settings.mode = settings.mode === 'full' ? 'quick' : 'full'; s.qi = 0; save('settings', settings); save('stocks', s); render(); }
  else if (act === 'demo') demo();
  else if (act === 'import') importStock();
  else if (act === 'copyprompt') navigator.clipboard?.writeText(AI_PROMPT).then(() => { b.textContent = 'Copied ✓'; }, () => dialog(`<pre style="white-space:pre-wrap">${esc(AI_PROMPT)}</pre>`)) ?? dialog(`<pre style="white-space:pre-wrap">${esc(AI_PROMPT)}</pre>`);
  else if (act === 'addsource') { s.research.sources.push({ url: '', note: '' }); save('stocks', s); render(); }
  else if (act === 'delsource') { s.research.sources.splice(+i, 1); save('stocks', s); render(); }
  else if (act === 'decide') decide();
  else if (act === 'version') dialog(snapshotHtml(s.ticker, s.versions[+i]));
  else if (act === 'original') { const t = await DB.get('trades', id); dialog(snapshotHtml(t.ticker, t.planned)); }
  else if (act === 'deltrade') { if (confirm('Delete this journal entry?')) { await DB.del('trades', id); render(); } }
  else if (act === 'delstock') {
    if ((await DB.all('trades')).some(t => t.stockId === id)) return alert('This stock has journal trades, so its research is kept.');
    if (confirm('Remove this stock and its research?')) { await DB.del('stocks', id); render(); }
  } else if (act === 'print') print();
  else if (act === 'export') {
    await flush();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(await DB.exportAll())], { type: 'application/json' }));
    a.download = `dtds-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
});

async function loadSettings() { settings = (await DB.get('settings', 'main')) || { id: 'main', account: '', maxLoss: '', costs: '', minRR: '2', minRvol: '1.5' }; }

(async () => {
  try {
    await loadSettings();
    sessionId = defaultDate();
    addEventListener('hashchange', render);
    await render();
    navigator.storage?.persist?.();
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
  } catch (e) { app.innerHTML = `<p class="warn">Could not start: ${esc(e.message)}. Private browsing may block storage.</p>`; }
})();
