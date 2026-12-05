import test from 'node:test'
import assert from 'node:assert/strict'
import { contractsFor, checkTrade, result, planStats, milestones, nightStatus, weekOf, sinceOpen, legInfo } from './asiaPlan.js'

// A clean long: leg 21000 to 21040 (40 pts, ATR 11 so 33 needed), pullback to 21011 (0.725),
// stop 2 ticks under at 21010.5, entry 21025 (14.5 pts), target 2R = 21054, 6 contracts.
const good = (o = {}) => ({
  kind: 'trade', night: '2026-12-01', entry_time: '20:40', direction: 'long',
  leg_high: 21040, leg_low: 21000, atr: 11, pullback: 21011, leg_after_open: true,
  entry_type: 'ifvg5', ifvg_closed: true, entry: 21025, stop: 21010.5, target: 21054,
  room_ok: true, news_night: false, stop_moved: false, breakeven: false, contracts: 6, outcome: 'win', ...o,
})
const rules = (c) => c.breaks.map((b) => b.rule)

test('sizing table from the plan', () => {
  assert.deepEqual([10, 12, 15, 18, 20].map(contractsFor), [8, 7, 6, 5, 4])
})

test('a clean setup is VALID', () => {
  const c = checkTrade(good())
  assert.equal(c.verdict, 'valid', JSON.stringify(c.breaks))
  assert.equal(legInfo(good()).retrace, 0.725)
})

test('each broken rule is named', () => {
  assert.deepEqual(rules(checkTrade(good({ atr: 14 }))), ['leg']) // needs 42
  assert.deepEqual(rules(checkTrade(good({ pullback: 21015, stop: 21014.5, target: 21046 }))), ['ote']) // 0.625
  assert.deepEqual(rules(checkTrade(good({ entry_type: 'limit' }))), ['entry'])
  assert.deepEqual(rules(checkTrade(good({ entry_type: 'ifvg1' }))), ['entry'])
  assert.deepEqual(rules(checkTrade(good({ stop: 21008, target: 21059, contracts: 5 }))), ['stop']) // not 2 ticks beyond
  assert.deepEqual(rules(checkTrade(good({ room_ok: false }))), ['room'])
  assert.deepEqual(rules(checkTrade(good({ opposing_level: 21050 }))), ['room'])
  assert.deepEqual(rules(checkTrade(good({ target: 21070 }))), ['target'])
  assert.deepEqual(rules(checkTrade(good({ entry_time: '00:05' }))), ['time'])
  assert.deepEqual(rules(checkTrade(good({ entry_time: '19:55' }))), ['time'])
  assert.deepEqual(rules(checkTrade(good({ exit_time: '02:15', outcome: 'manual', exit_price: 21030 }))), ['hold'])
  assert.deepEqual(rules(checkTrade(good({ stop_moved: true }))), ['stop_moved'])
  assert.deepEqual(rules(checkTrade(good({ breakeven: true }))), ['breakeven'])
  assert.deepEqual(rules(checkTrade(good({ news_night: true }))), ['news'])
  assert.deepEqual(rules(checkTrade(good({ contracts: 7 }))), ['size'])
})

test('a stop over 20 pts is no trade', () => {
  const t = good({ leg_high: 21080, pullback: 21021.5, stop: 21021, entry: 21043, target: 21087, atr: 11, contracts: 4 })
  assert.ok(rules(checkTrade(t)).includes('stop'))
})

test('fewer contracts is a note, not a break', () => {
  const c = checkTrade(good({ contracts: 3 }))
  assert.equal(c.verdict, 'valid')
  assert.equal(c.notes.length, 1)
})

test('results in R and dollars, fees in', () => {
  assert.deepEqual(result(good()), { pts: 29, r: 2, usd: 333 }) // 29*2*6 - 15
  assert.deepEqual(result(good({ outcome: 'loss' })), { pts: -14.5, r: -1, usd: -189 })
  assert.equal(result(good({ outcome: 'open' })).r, null)
})

test('night and week limits', () => {
  const a = good({ id: 'a', entry_time: '20:10', outcome: 'loss' })
  const b = good({ id: 'b', entry_time: '21:10', outcome: 'loss' })
  const c = good({ id: 'c', entry_time: '22:10' })
  assert.deepEqual(rules(checkTrade(c, [a, b, c])), ['night'])
  assert.equal(nightStatus([a, b], '2026-12-01').stopReason, 'Two losses tonight. Done for the night.')
  const week = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-03'].map((night, i) => good({ id: 'w' + i, night, entry_time: i === 4 ? '21:00' : '20:10', outcome: 'loss', contracts: 6 }))
  // 5 losses of $189 = $945, not yet at $1,000
  const sixth = good({ id: 'x', night: '2026-12-04', outcome: 'loss' })
  assert.ok(!rules(checkTrade(sixth, [...week, sixth])).includes('week'))
  const seventh = good({ id: 'y', night: '2026-12-04', entry_time: '21:00' })
  assert.ok(rules(checkTrade(seventh, [...week, sixth, seventh])).includes('week'))
})

test('weeks start with the Sunday reopen', () => {
  assert.equal(weekOf('2026-11-29'), '2026-11-30') // Sunday night -> Monday's week
  assert.equal(weekOf('2026-12-04'), '2026-11-30')
  assert.equal(sinceOpen('18:00'), 0)
  assert.equal(sinceOpen('00:00'), 360)
})

test('stats keep VALID and RULE BREAK apart, milestones by the numbers', () => {
  const rows = []
  for (let i = 0; i < 10; i++) rows.push(good({ id: 'v' + i, night: `2026-11-${String(i + 2).padStart(2, '0')}`, outcome: i % 3 === 0 ? 'win' : 'loss' }))
  rows.push(good({ id: 'bad', night: '2026-11-20', entry_type: 'limit', outcome: 'win' }))
  const st = planStats(rows)
  assert.equal(st.all.trades, 11)
  assert.equal(st.valid.trades, 10)
  assert.equal(st.broken.trades, 1)
  assert.equal(st.valid.wins, 4)
  const m = milestones(st)
  assert.equal(m.items[0].kind, 'warn')
})

test('40 valid trades: the edge verdict', () => {
  const rows = Array.from({ length: 40 }, (_, i) => good({ id: 'e' + i, night: new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10), outcome: i % 5 < 2 ? 'win' : 'loss' }))
  const st = planStats(rows)
  assert.equal(st.valid.winRate, 0.4)
  assert.equal(milestones(st).items.find((x) => x.at === 40).kind, 'edge')
})
