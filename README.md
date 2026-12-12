# DTDS — Daily Trading Decision System

## Run
    cd dtds
    python3 -m http.server 8080      # open http://localhost:8080

To install on a phone, host the folder on any HTTPS static host (e.g. GitHub Pages).
Opening index.html directly may work, but without install or offline support.

## Quick and detailed mode
Quick (default): four screens, mostly Yes/No taps read from your own chart.
Detailed: the full question-by-question wizard with CSV import. Switch at the top of any stock.
"Try a demo stock" adds made-up data for testing.

## Import from an AI assistant
Today > Import from your AI assistant > Copy prompt. Replace TICKER, run it in an assistant that can
search the web, paste the reply. It adds one stock. (Settings > Import backup is different: it replaces everything.)

## Daily routine
1. Today: check the session date, record the market condition.
2. Add 3–5 tickers; answer the wizard (Research → Technical → Plan → Decision).
3. Shortlist: compare. Mark NO TRADE if nothing qualifies.
4. Journal: record what you actually did.

First time: set maximum loss, broker costs and account size under Settings.

## Market data
The app fetches nothing. You import CSV bars (time, open, high, low, close, volume)
or type values. Unknown values show as MISSING.
- EMA 9/20 and RSI 14 (Wilder) use intraday bars if imported, else daily bars.
- VWAP uses regular-session intraday bars, typical price, reset daily. It depends on
  bar size and data feed, so it can differ slightly from your broker.
- RVOL: today so far vs earlier days at the same time (intraday), else last daily bar vs prior 20.
- Support/resistance: nearest 3-bar swing low/high in the last 120 daily bars.
- US dates/times with slashes are read as month/day/year.

## Decision rules (suggestion only)
Avoid: bearish view, net R/R below minimum, stop already breached, or invalidated.
Wait: any check unmet or unknown, entry not reached, price >1% past entry, data incomplete.
Buy candidate: everything met. Exit (held stocks): stop hit, target hit, invalidated, or bearish.

## Limits
Long trades only. USD only (convert EUR costs yourself). Market holidays are not detected.
Data stays in one browser; export backups from Settings.
