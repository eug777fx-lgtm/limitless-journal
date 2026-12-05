// Asia Plan v1: MNQ in prop firm evaluations, 8:00 PM to 12:00 AM New York time.
// Every rule check, the sizing, the nightly and weekly limits, the stats and the milestone
// reviews live here as pure functions, so the page, the AI review route and the tests all
// judge a trade the same way. Nothing here invents data: a check needs the numbers logged.

export const PLAN_VERSION = 'asia-plan-v1'
export const PT_VALUE = 2 // MNQ: $2 per point per contract
export const FEES = 2.5 // fees and slippage per contract, round trip
export const RISK_USD = 200
export const MAX_STOP = 20
export const TICK = 0.25
export const STOP_TICKS = 2
export const ATR_MULT = 3
export const OTE_LO = 0.705
export const OTE_HI = 0.79
export const TARGET_R = 2
export const NIGHT_MAX_TRADES = 2
export const NIGHT_MAX_LOSSES = 2
export const NIGHT_MAX_LOSS_USD = 400
export const WEEK_MAX_LOSS_USD = 1000
export const BREAKEVEN_WR = 0.36

// Minutes after the 6:00 PM New York reopen
export const PREP_AT = 105 // 7:45 PM
export const WINDOW_START = 120 // 8:00 PM
export const WINDOW_END = 360 // 12:00 AM, no new trades from here
export const REVIEW_AT = 450 // 1:30 AM, close if below +1R
export const HARD_EXIT = 480 // 2:00 AM, flat before London

export const ENTRY_TYPES = [['ifvg5', '5m IFVG close'], ['ifvg1', '1m IFVG'], ['limit', 'Limit at 0.705'], ['other', 'Other']]
export const OUTCOMES = [['win', 'Target hit'], ['loss', 'Stopped out'], ['manual', 'Closed early'], ['open', 'Still open']]
export const SWEEPS = [['pre_asia', 'Pre Asia high or low'], ['ny', 'NY high or low'], ['none', 'No sweep']]

const n = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v))
const r2 = (v) => Math.round(v * 100) / 100
const sum = (a) => a.reduce((s, v) => s + v, 0)

// Contracts that keep the risk at or under $200, fees included: 10 pts 8, 12 pts 7, 15 pts 6, 18 pts 5, 20 pts 4.
export function contractsFor(stopPts) {
  const s = n(stopPts)
  if (!s || s <= 0) return 0
  return Math.floor(RISK_USD / (s * PT_VALUE + FEES))
}
export const riskUsd = (stopPts, contracts) => r2((n(contracts) || 0) * ((n(stopPts) || 0) * PT_VALUE + FEES))

// "20:15" New York time -> minutes after the 6:00 PM reopen (0 to 1439)
export function sinceOpen(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return null
  const h = Number(m[1]), mi = Number(m[2])
  if (h > 23 || mi > 59) return null
  return (h * 60 + mi - 18 * 60 + 1440) % 1440
}

const sideOf = (d) => (d === 'long' ? 1 : d === 'short' ? -1 : 0)

// The leg, the pullback and the levels the plan uses.
// Long: the leg runs up from leg_low to leg_high, the pullback comes back down.
// Short: the leg runs down from leg_high to leg_low, the pullback comes back up.
export function legInfo(t) {
  const H = n(t.leg_high), L = n(t.leg_low), P = n(t.pullback), A = n(t.atr), side = sideOf(t.direction)
  const size = H !== null && L !== null && H > L ? r2(H - L) : null
  const minLeg = A !== null && A > 0 ? r2(A * ATR_MULT) : null
  if (size === null || !side) return { size, minLeg, retrace: null, zone: null, expectedStop: null }
  const at = (f) => r2(side > 0 ? H - f * size : L + f * size)
  const retrace = P === null ? null : r2((side > 0 ? H - P : P - L) / size * 1000) / 1000
  const expectedStop = P === null ? null : r2(P - side * STOP_TICKS * TICK)
  return { size, minLeg, retrace, zone: [at(OTE_LO), at(OTE_HI)], expectedStop }
}

export function tradeNumbers(t) {
  const E = n(t.entry), S = n(t.stop), T = n(t.target), side = sideOf(t.direction)
  const stopPts = E !== null && S !== null ? r2(Math.abs(E - S)) : null
  const stopSideOk = E !== null && S !== null && side ? (side > 0 ? S < E : S > E) : null
  const plannedR = stopPts && T !== null && side ? r2((side * (T - E)) / stopPts) : null
  const maxContracts = stopPts ? contractsFor(stopPts) : null
  const contracts = n(t.contracts)
  return { stopPts, stopSideOk, plannedR, maxContracts, contracts, risk: stopPts && contracts ? riskUsd(stopPts, contracts) : null }
}

// Result in R and dollars (fees in). Win = target, loss = stop, closed early = exit price.
export function result(t) {
  const { stopPts } = tradeNumbers(t)
  const E = n(t.entry), side = sideOf(t.direction), c = n(t.contracts) || 0
  const exit = t.outcome === 'win' ? n(t.target) : t.outcome === 'loss' ? n(t.stop) : t.outcome === 'manual' ? n(t.exit_price) : null
  if (exit === null || E === null || !side || !stopPts) return { r: null, usd: null, pts: null }
  const pts = r2(side * (exit - E))
  return { pts, r: r2(pts / stopPts), usd: r2(pts * PT_VALUE * c - FEES * c) }
}

// The week a night belongs to, as the Monday date. Sunday's reopen starts the new week.
export function weekOf(nightISO) {
  const d = new Date(nightISO + 'T12:00:00Z')
  const dow = d.getUTCDay()
  if (dow === 0) d.setUTCDate(d.getUTCDate() + 1)
  else if (dow === 6) d.setUTCDate(d.getUTCDate() + 2)
  else d.setUTCDate(d.getUTCDate() - (dow - 1))
  return d.toISOString().slice(0, 10)
}

const order = (a, b) => (String(a.night) + String(sinceOpen(a.entry_time) ?? 9999).padStart(4, '0') + (a.created_at || ''))
  .localeCompare(String(b.night) + String(sinceOpen(b.entry_time) ?? 9999).padStart(4, '0') + (b.created_at || ''))
export const isTrade = (t) => (t.kind || 'trade') === 'trade'

// Limits already used before this trade, from earlier trades the same night and week.
export function limitsBefore(t, rows) {
  const earlier = (rows || []).filter((x) => x !== t && x.id !== t.id && isTrade(x) && order(x, t) < 0)
  const night = earlier.filter((x) => x.night === t.night)
  const week = earlier.filter((x) => weekOf(x.night) === weekOf(t.night))
  const res = (list) => list.map(result)
  const nr = res(night), wr = res(week)
  return {
    nightTrades: night.length,
    nightLosses: nr.filter((x) => x.r !== null && x.r < 0).length,
    nightUsd: r2(sum(nr.map((x) => x.usd || 0))),
    weekUsd: r2(sum(wr.map((x) => x.usd || 0))),
  }
}

// VALID or RULE BREAK, with every broken rule named. Notes are things to know that break no rule.
export function checkTrade(t, rows = []) {
  const breaks = [], notes = []
  const bad = (rule, text) => breaks.push({ rule, text })
  const leg = legInfo(t), num = tradeNumbers(t)

  // 1. Clean leg of 3 x ATR or more, formed after 6:00 PM
  if (t.leg_after_open === false) bad('leg', 'The leg started before the 6:00 PM reopen.')
  if (leg.size !== null && leg.minLeg !== null && leg.size < leg.minLeg) bad('leg', `Leg is ${leg.size} pts. It needs 3 x ATR = ${leg.minLeg} pts or more.`)

  // 2. Pullback into 0.705 to 0.79
  if (leg.retrace !== null) {
    if (leg.retrace < OTE_LO) bad('ote', `Pullback only reached ${leg.retrace.toFixed(3)} of the leg. It must reach 0.705.`)
    else if (leg.retrace >= 1) bad('ote', 'The pullback took out the start of the leg. The leg is gone.')
    else if (leg.retrace > OTE_HI) notes.push(`Pullback went past 0.79 (to ${leg.retrace.toFixed(3)}). Deep, but the zone was touched.`)
  }

  // 3. Entry: 5 minute IFVG close only. Limits at 0.705 and 1 minute entries are never allowed.
  if (t.entry_type === 'limit') bad('entry', 'Blind limit at 0.705. Never allowed.')
  else if (t.entry_type === 'ifvg1') bad('entry', '1 minute IFVG entry. Never allowed: 5 minute only.')
  else if (t.entry_type === 'other') bad('entry', 'Entry was not a 5 minute IFVG close.')
  if (t.entry_type === 'ifvg5' && t.ifvg_closed === false) bad('entry', 'No 5 minute candle closed through the FVG.')

  // 4. Stop 2 ticks beyond the extreme, 20 pts or less
  if (num.stopSideOk === false) bad('stop', 'The stop is on the wrong side of the entry.')
  if (num.stopPts !== null && num.stopPts > MAX_STOP) bad('stop', `Stop is ${num.stopPts} pts. Over 20 pts means no trade.`)
  if (leg.expectedStop !== null && n(t.stop) !== null && Math.abs(n(t.stop) - leg.expectedStop) > TICK + 1e-9) {
    bad('stop', `Stop should be ${leg.expectedStop}, 2 ticks beyond the extreme at ${n(t.pullback)}. It was ${n(t.stop)}.`)
  }

  // 5. Room: the 2R target can't sit beyond an opposing level
  if (t.room_ok === false) bad('room', 'The 2R target sat beyond an opposing level.')
  const lvl = n(t.opposing_level), T = n(t.target), side = sideOf(t.direction)
  if (lvl !== null && T !== null && side && side * (T - lvl) > 0) bad('room', `Target ${T} is beyond the opposing level at ${lvl}.`)

  // Target is 2R
  if (num.plannedR !== null && Math.abs(num.plannedR - TARGET_R) > 0.1) bad('target', `Target is ${num.plannedR}R. The plan target is 2R.`)

  // Session clock
  const m = sinceOpen(t.entry_time)
  if (m !== null && (m < WINDOW_START || m >= WINDOW_END)) bad('time', `Entered at ${t.entry_time}. Trades only from 8:00 PM to 12:00 AM New York time.`)
  const x = sinceOpen(t.exit_time)
  if (x !== null && m !== null && x >= m && x > HARD_EXIT) bad('hold', `Held to ${t.exit_time}. Flat by 2:00 AM, before London.`)
  if (t.outcome === 'open' && x === null) notes.push('Still open. Flat by 2:00 AM. At 1:30 AM, close it if it is below +1R.')

  // Never list
  if (t.news_night === true) bad('news', 'Major news or a thin holiday market inside the window. Skip those nights.')
  if (t.stop_moved === true) bad('stop_moved', 'Stop moved further away. Never allowed.')
  if (t.breakeven === true) bad('breakeven', 'Moved to break even. Not part of this plan.')

  // Sizing
  if (num.maxContracts !== null && num.contracts !== null) {
    if (num.maxContracts === 0) bad('size', 'A stop this wide cannot be sized under $200.')
    else if (num.contracts > num.maxContracts) bad('size', `${num.contracts} contracts risks $${num.risk}. The most for a ${num.stopPts} pt stop is ${num.maxContracts} ($${riskUsd(num.stopPts, num.maxContracts)}).`)
    else if (num.contracts < num.maxContracts) notes.push(`${num.contracts} contracts risked $${num.risk}. The plan allows ${num.maxContracts} for a ${num.stopPts} pt stop.`)
  }

  // Limits
  const lim = limitsBefore(t, rows)
  if (lim.nightTrades >= NIGHT_MAX_TRADES) bad('night', `Trade ${lim.nightTrades + 1} tonight. Max 2 a night.`)
  else if (lim.nightLosses >= NIGHT_MAX_LOSSES) bad('night', 'Two losses already tonight. The night was over.')
  else if (lim.nightUsd <= -NIGHT_MAX_LOSS_USD) bad('night', `Already $${Math.abs(lim.nightUsd)} down tonight. The night was over at minus $400.`)
  if (lim.weekUsd <= -WEEK_MAX_LOSS_USD) bad('week', `Already $${Math.abs(lim.weekUsd)} down this week. No trading until next week.`)

  return { verdict: breaks.length ? 'rule_break' : 'valid', breaks, notes, leg, num, limits: lim }
}

// Every logged row in time order, with its verdict and result.
export function evaluate(rows) {
  const sorted = [...(rows || [])].sort(order)
  return sorted.map((t) => (isTrade(t) ? { ...t, check: checkTrade(t, sorted), res: result(t) } : { ...t, check: null, res: result(t) }))
}

function summarize(list) {
  const done = list.filter((x) => x.res && x.res.r !== null)
  const R = done.map((x) => x.res.r)
  const wins = R.filter((v) => v > 0).length, losses = R.filter((v) => v < 0).length
  return {
    trades: done.length, wins, losses,
    winRate: done.length ? wins / done.length : null,
    avgR: done.length ? r2(sum(R) / done.length) : null,
    totalR: r2(sum(R)),
    totalUsd: r2(sum(done.map((x) => x.res.usd || 0))),
  }
}

const bucketTime = (t) => {
  const m = sinceOpen(t.entry_time)
  if (m === null) return 'Time not logged'
  const h = (Math.floor(m / 60) + 18) % 24
  return (h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`) + ' hour'
}
const bucketLeg = (t) => { const s = legInfo(t).size; return s === null ? 'Unknown' : s < 45 ? 'Leg under 45 pts' : s < 70 ? 'Leg 45 to 70 pts' : 'Leg 70 pts or more' }

function split(list, keyFn) {
  const groups = new Map()
  for (const x of list) { const k = keyFn(x); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x) }
  return [...groups.entries()].map(([label, g]) => ({ label, ...summarize(g) })).filter((g) => g.trades)
}

// Running stats. VALID and RULE BREAK trades are always kept apart.
export function planStats(rows, nowNight = null) {
  const all = evaluate(rows)
  const trades = all.filter((x) => isTrade(x) && x.res.r !== null)
  const valid = trades.filter((x) => x.check.verdict === 'valid')
  const broken = trades.filter((x) => x.check.verdict === 'rule_break')
  let run = 0, maxRun = 0, cum = 0, peak = 0, maxDD = 0
  const curve = []
  for (const x of trades) {
    if (x.res.r < 0) run += 1; else run = 0
    maxRun = Math.max(maxRun, run)
    cum = r2(cum + x.res.r); peak = Math.max(peak, cum); maxDD = Math.max(maxDD, peak - cum)
    curve.push({ night: x.night, value: cum, valid: x.check.verdict === 'valid' })
  }
  const breakCounts = {}
  for (const x of trades) for (const b of x.check.breaks) breakCounts[b.rule] = (breakCounts[b.rule] || 0) + 1
  const skipped = all.filter((x) => x.kind === 'skipped')
  const sweepLabel = (x) => (SWEEPS.find((s) => s[0] === x.sweep) || [null, 'Not tagged'])[1]
  return {
    all: summarize(trades), valid: summarize(valid), broken: summarize(broken),
    open: all.filter((x) => isTrade(x) && x.outcome === 'open').length,
    ruleRate: trades.length ? valid.length / trades.length : null,
    last10RuleRate: trades.length ? trades.slice(-10).filter((x) => x.check.verdict === 'valid').length / Math.min(10, trades.length) : null,
    currentLossStreak: run, maxLossStreak: maxRun, maxDD: r2(maxDD), curve, breakCounts,
    skipped: { count: skipped.length, known: summarize(skipped.filter((x) => ['win', 'loss', 'manual'].includes(x.outcome))) },
    bySweep: split(valid, sweepLabel), byTime: split(valid, bucketTime), byLeg: split(valid, bucketLeg),
    bySide: split(valid, (x) => (x.direction === 'long' ? 'Long' : 'Short')),
    rows: all,
    tonight: nowNight ? nightStatus(all, nowNight) : null,
  }
}

// Tonight and this week: what is used, and whether trading is still allowed.
export function nightStatus(rows, night) {
  const ev = rows.length && rows[0].res ? rows : evaluate(rows)
  const trades = ev.filter((x) => isTrade(x) && x.night === night)
  const week = ev.filter((x) => isTrade(x) && weekOf(x.night) === weekOf(night))
  const usd = (l) => r2(sum(l.map((x) => (x.res && x.res.usd) || 0)))
  const s = {
    trades: trades.length,
    losses: trades.filter((x) => x.res && x.res.r !== null && x.res.r < 0).length,
    nightUsd: usd(trades), weekUsd: usd(week),
    open: trades.filter((x) => x.outcome === 'open').length,
  }
  s.stopReason = s.weekUsd <= -WEEK_MAX_LOSS_USD ? `Down $${Math.abs(s.weekUsd)} this week. Weekly stop hit: no trading until next week.`
    : s.losses >= NIGHT_MAX_LOSSES ? 'Two losses tonight. Done for the night.'
    : s.nightUsd <= -NIGHT_MAX_LOSS_USD ? `Down $${Math.abs(s.nightUsd)} tonight. Done for the night.`
    : s.trades >= NIGHT_MAX_TRADES ? 'Two trades tonight. That is the max. Done for the night.'
    : null
  return s
}

// The reviews the plan asks for, decided by the numbers only.
// Results are judged on VALID trades: a rule break doesn't test the plan.
export function milestones(st) {
  const out = []
  const total = st.all.trades, v = st.valid
  if (total >= 10) {
    const rate = st.ruleRate, last = st.last10RuleRate
    out.push({
      at: 10, kind: rate === 1 ? 'ok' : 'warn',
      title: `Rule following: ${Math.round(rate * 100)}% over ${total} trades, ${Math.round(last * 100)}% over the last 10`,
      body: rate === 1 ? 'Every trade followed the plan. The results can be judged as they come.' : 'Below 100%. Fix the discipline before judging the results.',
    })
  }
  if (v.trades >= 20) {
    const wr = v.winRate
    out.push(wr < 0.25
      ? { at: 20, kind: 'stop', title: `20 valid trades: ${Math.round(wr * 100)}% wins`, body: 'Under 25%. Stop and review before the next trade.' }
      : { at: 20, kind: 'ok', title: `20 valid trades: ${Math.round(wr * 100)}% wins`, body: 'Above the 25% floor. Keep collecting trades. No rule changes.' })
  }
  if (v.trades >= 40) {
    const wr = v.winRate, avg = v.avgR
    const kind = wr >= 0.38 && avg > 0 ? 'edge' : wr < 0.3 ? 'stop' : 'ok'
    out.push({
      at: 40, kind,
      title: `40 valid trades: ${Math.round(wr * 100)}% wins, average ${avg > 0 ? '+' : ''}${avg}R (break even is about 36%)`,
      body: kind === 'edge' ? 'Your selection is adding an edge. See what the winners have in common below.'
        : kind === 'stop' ? 'Under 30%. Stop trading Asia and review.'
        : 'Between 30% and 38%, or average R not above zero. Keep collecting trades. No rule changes.',
    })
  }
  const next = total < 10 ? 10 - total : v.trades < 20 ? 20 - v.trades : v.trades < 40 ? 40 - v.trades : null
  return { items: out, next: next === null ? null : total < 10 ? `${next} more trades to the first rule check` : `${next} more valid trades to the ${v.trades < 20 ? '20' : '40'} trade review` }
}

// New York clock, phase of the night and the night date (a night starts at 6:00 PM).
export function nyClock(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(now).map((x) => [x.type, x.value]))
  const date = `${p.year}-${p.month}-${p.day}`
  const hhmm = `${p.hour}:${p.minute}`
  const h = Number(p.hour)
  const d = new Date(date + 'T12:00:00Z')
  if (h < 12) d.setUTCDate(d.getUTCDate() - 1)
  const night = d.toISOString().slice(0, 10)
  const nightDow = d.getUTCDay() // 5 Friday, 6 Saturday: no Asia session
  const m = sinceOpen(hhmm)
  let phase
  if (nightDow === 5 || nightDow === 6) phase = { key: 'closed', label: 'Market closed', text: 'No Asia session tonight. Futures reopen Sunday at 6:00 PM.' }
  else if (h >= 6 && h < 18) phase = { key: 'day', label: 'Daytime', text: 'Asia opens at 6:00 PM. Prep at 7:45 PM.' }
  else if (m < PREP_AT) phase = { key: 'reopen', label: 'Reopen', text: 'Futures are open. No trading yet. Prep at 7:45 PM.' }
  else if (m < WINDOW_START) phase = { key: 'prep', label: 'Prep', text: 'Mark the levels, write the narrative, note the 5 minute ATR.' }
  else if (m < WINDOW_END) phase = { key: 'window', label: 'Trading window', text: 'Only the setup with all 5 rules true. Max 2 trades.' }
  else if (m < REVIEW_AT) phase = { key: 'manage', label: 'No new trades', text: 'Manage what is open. At 1:30 AM, close it if it is below +1R.' }
  else if (m < HARD_EXIT) phase = { key: 'review', label: 'Close check', text: 'Open trade below +1R: consider closing. Flat by 2:00 AM.' }
  else phase = { key: 'done', label: 'Flat', text: 'Past 2:00 AM. Everything is closed before London.' }
  return { date, hhmm, night, minutes: m, phase }
}
