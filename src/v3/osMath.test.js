import test from 'node:test'
import assert from 'node:assert/strict'
import { convert, propSummary, moneySummary, firstPayout, accountProgress, passedEvaluation, toCSV, spendingSummary } from './osMath.js'

const acc = (o) => ({ id: o.id, firm: 'Apex', size: 50000, start_balance: 50000, phases: 1, status: 'evaluation', profit_target: 3000, max_dd: 2500, purchased_on: '2026-10-01', ...o })

test('currency: Afl 1.79 to the dollar', () => {
  assert.equal(convert(900, 'USD', 'AWG', 1.79), 1611)
  assert.equal(convert(4750, 'AWG', 'AWG', 1.79), 4750)
  assert.equal(convert(1790, 'AWG', 'USD', 1.79), 1000)
})

test('the brief: Afl 4,750 expected minus US$900 planned leaves about Afl 3,139', () => {
  const money = [
    { flow: 'in', category: 'lithos', amount: 4750, currency: 'AWG', status: 'expected' },
    { flow: 'out', category: 'settlement', amount: 850, currency: 'USD', status: 'expected' },
    { flow: 'out', category: 'contractor', amount: 25, currency: 'USD', status: 'expected', counterparty: 'Emmanuel' },
    { flow: 'out', category: 'contractor', amount: 25, currency: 'USD', status: 'expected', counterparty: 'Sultan' },
  ]
  const m = moneySummary({ money, balances: [{ account: 'cash', amount: 1000, currency: 'AWG', as_of: '2026-12-01' }], settings: { usd_to_awg: 1.79 } }, '2026-12')
  assert.equal(m.expectedIn, 4750)
  assert.equal(m.plannedOut, 1611)
  assert.equal(r(m.expectedIn - m.plannedOut), 3139)
  assert.equal(m.cash, 1000) // expected money is never added to cash
  assert.equal(m.projected, 4139)
  assert.equal(m.month.income, 0) // nothing received yet
})
const r = (v) => Math.round(v * 100) / 100

test('partial payments count only what arrived', () => {
  const money = [{ flow: 'in', category: 'lithos', amount: 4750, paid_amount: 2000, currency: 'AWG', status: 'partial', settled_on: '2026-12-05' }]
  const m = moneySummary({ money, settings: { usd_to_awg: 1.79 } }, '2026-12')
  assert.equal(m.month.income, 2000)
  assert.equal(m.expectedIn, 2750)
})

test('prop totals: spending, pass rate from history, net cash flow', () => {
  const accounts = [acc({ id: 'a', status: 'failed', purchased_on: '2026-09-01' }), acc({ id: 'b', status: 'breached', purchased_on: '2026-09-15' }), acc({ id: 'c', status: 'funded', purchased_on: '2026-10-01' }), acc({ id: 'd', status: 'evaluation', purchased_on: '2026-11-01' })]
  const events = [{ account_id: 'b', to_status: 'funded' }] // b passed, then breached as a funded account
  const costs = [{ account_id: 'a', firm: 'Apex', kind: 'evaluation', amount: 147 }, { account_id: 'b', firm: 'Apex', kind: 'evaluation', amount: 147 }, { account_id: 'b', firm: 'Apex', kind: 'activation', amount: 85 }, { account_id: 'c', firm: 'Apex', kind: 'evaluation', amount: 147 }, { account_id: 'a', firm: 'Apex', kind: 'reset', amount: 80 }, { account_id: 'd', firm: 'Topstep', kind: 'evaluation', amount: 165 }]
  const payouts = [{ account_id: 'c', firm: 'Apex', status: 'received', gross: 2000, received_amount: 1570 }, { account_id: 'c', firm: 'Apex', status: 'requested', gross: 1000 }]
  const s = propSummary({ accounts, events, costs, payouts })
  assert.equal(s.spent, 771)
  assert.equal(s.spentBy.evaluation, 606)
  assert.equal(s.avgEvalCost, 151.5)
  assert.equal(s.passed, 2) // b (via history) and c
  assert.equal(s.failedBeforePass, 1) // only a
  assert.equal(s.passRate, 2 / 3)
  assert.equal(s.attemptsToFirstPass, 2)
  assert.equal(s.lostOnFailed, 227)
  assert.equal(s.paidIn, 1570) // the requested $1,000 is not money in
  assert.equal(s.net, 799)
  assert.equal(s.firms.find((f) => f.firm === 'Topstep').net, -165)
})

test('an evaluation pass is not a payout, and account profit is not money received', () => {
  const accounts = [acc({ id: 'c', status: 'funded', balance: 51200 })]
  const fp = firstPayout({ accounts, payouts: [], settings: {} })
  assert.equal(fp.funded.profit, 1200)
  assert.equal(fp.funded.remaining, 800)
  assert.equal(fp.received, null)
  assert.equal(fp.done, false)
  const p = propSummary({ accounts, costs: [] })
  assert.equal(p.paidIn, 0)
})

test('two phase accounts pass only after phase 2', () => {
  assert.equal(passedEvaluation(acc({ id: 'x', phases: 2, status: 'phase1_passed' }), []), false)
  assert.equal(passedEvaluation(acc({ id: 'x', phases: 2, status: 'phase2_passed' }), []), true)
  assert.equal(passedEvaluation(acc({ id: 'x', phases: 1, status: 'phase1_passed' }), []), true)
})

test('drawdown room from a static floor or a typed floor', () => {
  assert.deepEqual(accountProgress(acc({ id: 'x', balance: 50800 })).room, 3300)
  assert.deepEqual(accountProgress(acc({ id: 'x', balance: 50800, dd_floor: 50100 })).room, 700)
})

test('trading budget from the allocation', () => {
  const m = moneySummary({ money: [{ flow: 'in', category: 'salary', amount: 3000, currency: 'AWG', status: 'received', settled_on: '2026-12-01' }], costs: [{ kind: 'evaluation', amount: 100, currency: 'USD', paid_on: '2026-12-03' }], settings: { usd_to_awg: 1.79, allocations: { trading: 10 } } }, '2026-12')
  assert.equal(m.tradingBudget, 300)
  assert.equal(m.tradingSpentMonth, 179)
  assert.equal(m.tradingLeft, 121)
})

test('CSV keeps negatives, blocks formulas', () => {
  const csv = toCSV([{ a: -189, b: '=HYPERLINK("x")', c: 'x, y' }])
  assert.equal(csv, 'a,b,c\n-189,"\'=HYPERLINK(""x"")","x, y"')
})

test('where the money goes: categories, waste, subscriptions per month', () => {
  const money = [
    { id: 1, flow: 'out', category: 'business_subs', amount: 120, currency: 'USD', status: 'received', settled_on: '2026-12-02', worth: 'waste', recurring: 'yearly', counterparty: 'Unused app' },
    { id: 2, flow: 'out', category: 'personal', amount: 200, currency: 'AWG', status: 'received', settled_on: '2026-12-04', worth: 'essential' },
    { id: 3, flow: 'out', category: 'business_subs', amount: 20, currency: 'USD', status: 'received', settled_on: '2026-12-05', worth: 'useful', recurring: 'monthly', counterparty: 'Claude' },
    { id: 4, flow: 'in', category: 'lithos', amount: null, currency: 'AWG', status: 'expected', counterparty: 'Client 3' },
    { id: 5, flow: 'out', category: 'personal', amount: 50, currency: 'AWG', status: 'received', settled_on: '2026-11-30' },
  ]
  const s = spendingSummary({ money, costs: [{ kind: 'evaluation', amount: 100, currency: 'USD', paid_on: '2026-12-03' }], settings: { usd_to_awg: 1.79 } }, '2026-12')
  assert.equal(s.waste, 214.8)
  assert.equal(s.byWorth.essential, 200)
  assert.equal(s.total, 214.8 + 200 + 35.8 + 179)
  assert.equal(s.byCategory[0].k, 'business_subs')
  assert.equal(s.subsMonthly, r(17.9 + 35.8))
  assert.equal(s.wasteSubsMonthly, 17.9)
  const m = moneySummary({ money, settings: { usd_to_awg: 1.79 } }, '2026-12')
  assert.equal(m.expectedIn, 0) // an expected payment with no amount yet adds nothing
})
