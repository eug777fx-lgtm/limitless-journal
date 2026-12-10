// LIMITLESS OS, Phase 1 math: prop firm accounts, evaluation spending, payouts, money and the first payout.
// Pure functions, no React. Every number the OS shows comes from here, from records the owner entered,
// with the formula written next to it. Expected money is never counted as cash, account profit is never
// counted as money received, and an evaluation pass is never a payout.

export const STATUSES = [
  ['purchased', 'Purchased'], ['evaluation', 'Active evaluation'], ['phase1_passed', 'Phase 1 passed'], ['phase2_passed', 'Phase 2 passed'],
  ['funded', 'Funded'], ['payout_eligible', 'Payout eligible'], ['payout_requested', 'Payout requested'], ['payout_received', 'Payout received'],
  ['failed', 'Failed'], ['breached', 'Breached'], ['inactive', 'Inactive'],
]
export const EVAL_STATUSES = new Set(['purchased', 'evaluation', 'phase1_passed', 'phase2_passed'])
export const FUNDED_STATUSES = new Set(['funded', 'payout_eligible', 'payout_requested', 'payout_received'])
export const DEAD_STATUSES = new Set(['failed', 'breached'])
export const COST_KINDS = [['evaluation', 'Evaluation'], ['reset', 'Reset'], ['activation', 'Activation fee'], ['data', 'Data fee'], ['platform', 'Platform'], ['other', 'Other']]
export const PAYOUT_STATUSES = [['requested', 'Requested'], ['approved', 'Approved'], ['received', 'Received'], ['denied', 'Denied'], ['cancelled', 'Cancelled']]
export const MONEY_STATUSES = [['expected', 'Expected'], ['invoiced', 'Invoiced'], ['partial', 'Partially paid'], ['received', 'Received'], ['overdue', 'Overdue'], ['cancelled', 'Cancelled']]
export const IN_CATEGORIES = [['salary', 'Salary'], ['lithos', 'Lithos Labs'], ['other_income', 'Other income']]
export const OUT_CATEGORIES = [['personal', 'Personal'], ['food', 'Food and eating out'], ['transport', 'Car and transport'], ['phone_internet', 'Phone and internet'], ['entertainment', 'Fun and entertainment'], ['shopping', 'Shopping'], ['family', 'Family contribution'], ['giving', 'Church and giving'], ['business_subs', 'Business subscriptions'], ['trading_platform', 'Trading platform or data'], ['equipment', 'Equipment'], ['settlement', 'Settlement or debt'], ['contractor', 'Contractor or editor'], ['other', 'Other']]
export const BALANCE_ACCOUNTS = [['cash', 'Bank, available'], ['savings', 'Savings'], ['emergency', 'Emergency fund'], ['business', 'Business account']]
export const FAILURE_CATEGORIES = [
  ['rule_break', 'Broke the trading plan'], ['over_risk', 'Risked more than normal'], ['revenge', 'Revenge trading'], ['overtrading', 'Overtrading'],
  ['conditions', 'Traded bad conditions'], ['drawdown', 'Did not respect drawdown'], ['losing_streak', 'Valid losing streak'], ['other', 'Other'],
]
export const WORTH = [['essential', 'Essential'], ['useful', 'Useful'], ['waste', 'Waste']]
export const RECURRING = [['monthly', 'Monthly'], ['yearly', 'Yearly']]
export const ALLOCATION_KEYS = [['savings', 'Savings'], ['trading', 'Trading budget'], ['business', 'Business reserve'], ['personal', 'Personal spending'], ['emergency', 'Emergency fund']]

const n = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v))
const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100
const sum = (a) => r2(a.reduce((s, v) => s + (n(v) || 0), 0))
export const label = (list, v) => (list.find((x) => x[0] === v) || [null, v || '—'])[1]

// Currency. Amounts are stored in the currency they happened in; totals are shown in one.
export function convert(amount, from, to, usdToAwg) {
  const a = n(amount), rate = n(usdToAwg)
  if (a === null) return null
  if (from === to) return a
  if (!rate || rate <= 0) return null
  return r2(from === 'USD' && to === 'AWG' ? a * rate : a / rate)
}

// Did this account ever reach one of these statuses? Uses its history, so a failed account
// that passed phase 1 still counts as having passed phase 1.
export function everReached(account, events, set) {
  if (set.has(account.status)) return true
  return (events || []).some((e) => e.account_id === account.id && set.has(e.to_status))
}
export function passedEvaluation(account, events) {
  const phases = n(account.phases) || 1
  const passSet = new Set(['funded', 'payout_eligible', 'payout_requested', 'payout_received', phases >= 2 ? 'phase2_passed' : 'phase1_passed'])
  return everReached(account, events, passSet)
}

// Prop firm totals. Spending is money paid; payouts are money that actually arrived.
export function propSummary({ accounts = [], events = [], costs = [], payouts = [] }) {
  const evalCosts = costs.filter((c) => c.kind === 'evaluation')
  const spentBy = Object.fromEntries(COST_KINDS.map(([k]) => [k, sum(costs.filter((c) => c.kind === k).map((c) => c.amount))]))
  const spent = sum(costs.map((c) => c.amount))
  const passed = accounts.filter((a) => passedEvaluation(a, events))
  const dead = accounts.filter((a) => DEAD_STATUSES.has(a.status))
  const failedBeforePass = dead.filter((a) => !passedEvaluation(a, events))
  const decided = passed.length + failedBeforePass.length
  const received = payouts.filter((p) => p.status === 'received')
  const paidIn = sum(received.map((p) => p.received_amount))
  const requestedGross = sum(payouts.filter((p) => ['requested', 'approved'].includes(p.status)).map((p) => p.gross))

  // Evaluations bought before the first pass, in purchase order
  const byDate = [...accounts].sort((a, b) => String(a.purchased_on || a.created_at || '').localeCompare(String(b.purchased_on || b.created_at || '')))
  const firstPass = byDate.findIndex((a) => passedEvaluation(a, events))

  const perFirm = new Map()
  const firmOf = (x) => (x.firm || 'Unknown').trim()
  const bump = (firm, k, v) => { if (!perFirm.has(firm)) perFirm.set(firm, { firm, accounts: 0, passed: 0, failed: 0, spent: 0, received: 0 }); perFirm.get(firm)[k] = r2(perFirm.get(firm)[k] + v) }
  accounts.forEach((a) => { bump(firmOf(a), 'accounts', 1); if (passedEvaluation(a, events)) bump(firmOf(a), 'passed', 1); if (DEAD_STATUSES.has(a.status)) bump(firmOf(a), 'failed', 1) })
  costs.forEach((c) => bump(firmOf(c), 'spent', n(c.amount) || 0))
  received.forEach((p) => bump(firmOf(p), 'received', n(p.received_amount) || 0))
  const firms = [...perFirm.values()].map((f) => ({ ...f, net: r2(f.received - f.spent) })).sort((a, b) => b.net - a.net || b.accounts - a.accounts)

  return {
    accounts: accounts.length,
    activeEvaluations: accounts.filter((a) => EVAL_STATUSES.has(a.status) && a.status !== 'purchased').length,
    funded: accounts.filter((a) => FUNDED_STATUSES.has(a.status)).length,
    passed: passed.length,
    failed: dead.length,
    failedBeforePass: failedBeforePass.length,
    passRate: decided ? passed.length / decided : null,
    decided,
    evaluationsBought: evalCosts.length,
    spent, spentBy,
    avgEvalCost: evalCosts.length ? r2(spentBy.evaluation / evalCosts.length) : null,
    attemptsToFirstPass: firstPass === -1 ? null : firstPass + 1,
    lostOnFailed: sum(costs.filter((c) => c.account_id && failedBeforePass.some((a) => a.id === c.account_id)).map((c) => c.amount)),
    payoutsReceived: received.length,
    paidIn,
    requestedGross,
    net: r2(paidIn - spent),
    returnOnSpend: spent > 0 ? r2((paidIn - spent) / spent) : null,
    firms,
  }
}

// Current profit and drawdown room on one account, from its own numbers.
export function accountProgress(a) {
  const size = n(a.size), bal = n(a.balance), target = n(a.profit_target), maxDd = n(a.max_dd), start = n(a.start_balance) ?? size
  const profit = bal !== null && start !== null ? r2(bal - start) : null
  return {
    profit,
    toTarget: target !== null && profit !== null ? r2(Math.max(0, target - profit)) : null,
    targetPct: target && profit !== null ? Math.max(0, Math.min(1, profit / target)) : null,
    // Static drawdown floor = start minus max drawdown. Trailing rules differ by firm, so the owner can type the floor.
    floor: n(a.dd_floor) ?? (start !== null && maxDd !== null ? r2(start - maxDd) : null),
    room: bal !== null ? (() => { const f = n(a.dd_floor) ?? (start !== null && maxDd !== null ? start - maxDd : null); return f === null ? null : r2(bal - f) })() : null,
  }
}

const inMonth = (d, ym) => !!d && String(d).slice(0, 7) === ym

// Money. Cash is only what the latest balance says. Expected money is listed apart and never added to cash.
export function moneySummary({ money = [], balances = [], costs = [], payouts = [], settings = {} }, ym, to = 'AWG') {
  const rate = n(settings.usd_to_awg) || 1.79
  const c = (amount, cur) => convert(amount, cur || 'USD', to, rate) || 0
  const latest = {}
  for (const b of [...balances].sort((x, y) => String(x.as_of).localeCompare(String(y.as_of)) || String(x.created_at || '').localeCompare(String(y.created_at || '')))) latest[b.account] = b
  const bal = (k) => (latest[k] ? r2(c(latest[k].amount, latest[k].currency)) : null)
  const open = (e) => ['expected', 'invoiced', 'overdue', 'partial'].includes(e.status)
  const outstanding = (e) => Math.max(0, (n(e.amount) || 0) - (e.status === 'partial' ? n(e.paid_amount) || 0 : 0))
  const settledAmount = (e) => (e.status === 'received' ? n(e.amount) || 0 : e.status === 'partial' ? n(e.paid_amount) || 0 : 0)

  const expectedIn = r2(money.filter((e) => e.flow === 'in' && open(e)).reduce((s, e) => s + c(outstanding(e), e.currency), 0))
  const plannedOut = r2(money.filter((e) => e.flow === 'out' && open(e)).reduce((s, e) => s + c(outstanding(e), e.currency), 0))
  const overdue = money.filter((e) => e.status === 'overdue' || (open(e) && e.due_on && e.due_on < new Date().toISOString().slice(0, 10)))

  // This month, money that actually moved: received entries settled this month, payouts received this month, prop costs paid this month
  const month = { income: 0, expenses: 0, byCategory: {} }
  const add = (key, amt) => { month.byCategory[key] = r2((month.byCategory[key] || 0) + amt) }
  money.filter((e) => inMonth(e.settled_on, ym) && settledAmount(e) > 0).forEach((e) => {
    const v = c(settledAmount(e), e.currency)
    if (e.flow === 'in') { month.income += v; add(e.category, v) } else { month.expenses += v; add(e.category, -v) }
  })
  payouts.filter((p) => p.status === 'received' && inMonth(p.received_on, ym)).forEach((p) => { const v = c(p.received_amount, p.currency || 'USD'); month.income += v; add('trading_payout', v) })
  costs.filter((x) => inMonth(x.paid_on, ym)).forEach((x) => { const v = c(x.amount, x.currency || 'USD'); month.expenses += v; add('prop_' + x.kind, -v) })
  month.income = r2(month.income); month.expenses = r2(month.expenses); month.net = r2(month.income - month.expenses)

  const allTimeTradingOut = r2(costs.reduce((s, x) => s + c(x.amount, x.currency || 'USD'), 0) + money.filter((e) => e.flow === 'out' && e.category === 'trading_platform').reduce((s, e) => s + c(settledAmount(e), e.currency), 0))
  const allTimePayouts = r2(payouts.filter((p) => p.status === 'received').reduce((s, p) => s + c(p.received_amount, p.currency || 'USD'), 0))

  // Allocation: the share of this month's received income the owner set aside for each bucket.
  const alloc = settings.allocations || {}
  const allocTotal = ALLOCATION_KEYS.reduce((s, [k]) => s + (n(alloc[k]) || 0), 0)
  const tradingBudget = r2(month.income * ((n(alloc.trading) || 0) / 100))
  const tradingSpentMonth = r2(-((month.byCategory.prop_evaluation || 0) + (month.byCategory.prop_reset || 0) + (month.byCategory.prop_activation || 0) + (month.byCategory.prop_data || 0) + (month.byCategory.prop_platform || 0) + (month.byCategory.prop_other || 0) + (month.byCategory.trading_platform || 0)))

  return {
    currency: to, rate,
    cash: bal('cash'), savings: bal('savings'), emergency: bal('emergency'), business: bal('business'),
    asOf: Object.fromEntries(Object.entries(latest).map(([k, b]) => [k, b.as_of])),
    expectedIn, plannedOut,
    projected: bal('cash') === null ? null : r2(bal('cash') + expectedIn - plannedOut),
    overdue: overdue.length,
    month,
    tradingOut: allTimeTradingOut, tradingIn: allTimePayouts, tradingNet: r2(allTimePayouts - allTimeTradingOut),
    allocTotal,
    tradingBudget, tradingSpentMonth, tradingLeft: r2(tradingBudget - tradingSpentMonth),
  }
}

// First payout: evaluation progress, funded progress, eligibility and money received are four separate things.
export function firstPayout({ accounts = [], events = [], payouts = [], settings = {} }) {
  const goal = n(settings.payout_goal_gross) ?? 2000
  const share = n(settings.payout_share) ?? 1570
  const reinvest = n(settings.reinvest_plan) ?? 500
  const funded = accounts.filter((a) => FUNDED_STATUSES.has(a.status))
  const evals = accounts.filter((a) => a.status === 'evaluation' || a.status === 'phase1_passed' || a.status === 'phase2_passed')
  const best = (list) => list.map((a) => ({ a, p: accountProgress(a) })).sort((x, y) => (y.p.profit ?? -1e9) - (x.p.profit ?? -1e9))[0] || null
  const f = best(funded), e = best(evals)
  const received = payouts.filter((p) => p.status === 'received')
  const first = [...received].sort((a, b) => String(a.received_on).localeCompare(String(b.received_on)))[0] || null
  const pending = payouts.filter((p) => ['requested', 'approved'].includes(p.status))
  return {
    goal, share, reinvest,
    evaluation: e ? { account: e.a, profit: e.p.profit, target: n(e.a.profit_target), pct: e.p.targetPct, toTarget: e.p.toTarget } : null,
    funded: f ? { account: f.a, profit: f.p.profit, pct: f.p.profit === null ? null : Math.max(0, Math.min(1, f.p.profit / goal)), remaining: f.p.profit === null ? null : r2(Math.max(0, goal - f.p.profit)), room: f.p.room, daysTraded: n(f.a.days_traded), minDays: n(f.a.min_days) } : null,
    eligible: accounts.some((a) => a.status === 'payout_eligible' || (a.payout_eligible_on && a.payout_eligible_on <= new Date().toISOString().slice(0, 10) && FUNDED_STATUSES.has(a.status))),
    requested: pending.length > 0,
    received: first ? { amount: n(first.received_amount), on: first.received_on } : null,
    done: !!first,
  }
}

// CSV for one table, every column, Excel safe.
export function toCSV(rows) {
  if (!rows.length) return ''
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const cell = (v) => {
    if (v === null || v === undefined) return ''
    let s = typeof v === 'object' ? JSON.stringify(v) : String(v)
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = "'" + s // no formulas when opened in a spreadsheet
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [cols.join(','), ...rows.map((r) => cols.map((k) => cell(r[k])).join(','))].join('\n')
}

// Where the money goes: this month's spending by category and by "worth it", plus what repeats every month.
export function spendingSummary({ money = [], costs = [], settings = {} }, ym, to = 'AWG') {
  const rate = n(settings.usd_to_awg) || 1.79
  const c = (amount, cur) => convert(amount, cur || 'USD', to, rate) || 0
  const paid = (e) => (e.status === 'received' ? n(e.amount) || 0 : e.status === 'partial' ? n(e.paid_amount) || 0 : 0)
  const out = money.filter((e) => e.flow === 'out' && inMonth(e.settled_on, ym) && paid(e) > 0)
  const byCat = {}
  const byWorth = { essential: 0, useful: 0, waste: 0, untagged: 0 }
  for (const e of out) {
    const v = c(paid(e), e.currency)
    byCat[e.category] = r2((byCat[e.category] || 0) + v)
    byWorth[e.worth || 'untagged'] = r2(byWorth[e.worth || 'untagged'] + v)
  }
  const prop = costs.filter((x) => inMonth(x.paid_on, ym))
  const propTotal = r2(prop.reduce((s, x) => s + c(x.amount, x.currency || 'USD'), 0))
  if (propTotal) byCat.prop_firms = propTotal
  const total = r2(Object.values(byCat).reduce((s, v) => s + v, 0))
  const subs = money.filter((e) => e.flow === 'out' && e.recurring && e.status !== 'cancelled')
    .map((e) => ({ id: e.id, who: e.counterparty || e.category, category: e.category, worth: e.worth || null, recurring: e.recurring, perMonth: n(e.amount) === null ? null : r2(c(n(e.amount), e.currency) / (e.recurring === 'yearly' ? 12 : 1)) }))
    .sort((a, b) => (b.perMonth || 0) - (a.perMonth || 0))
  const subsMonthly = r2(subs.reduce((s, x) => s + (x.perMonth || 0), 0))
  return {
    total,
    byCategory: Object.entries(byCat).map(([k, v]) => ({ k, v, share: total ? v / total : 0 })).sort((a, b) => b.v - a.v),
    byWorth,
    waste: byWorth.waste,
    untagged: out.filter((e) => !e.worth).length,
    subs, subsMonthly,
    wasteSubsMonthly: r2(subs.filter((x) => x.worth === 'waste').reduce((s, x) => s + (x.perMonth || 0), 0)),
  }
}
