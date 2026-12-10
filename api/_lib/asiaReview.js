// Asia Plan review (served at /api/asia-review through a rewrite to generate-checklist, because the
// Hobby plan allows 12 functions): a short, honest coach note written from the owner's logged trades only.
// Owner account only. The verdicts and stats are computed by src/v3/asiaPlan.js (the same code
// the page uses), so the model only explains numbers it was given and never makes them up.
import { cors, requireAdmin, readJson, sbGet } from './guard.js'
import { planStats, milestones, ENTRY_TYPES, SWEEPS } from '../../src/v3/asiaPlan.js'

const PLAN = `Asia session plan, MNQ in prop firm evaluations, New York time.
Window 8:00 PM to 12:00 AM. Close below +1R at 1:30 AM is optional, flat by 2:00 AM.
All 5 must be true: 1) 5 min leg of 3 x ATR or more formed after 6:00 PM. 2) Pullback into 0.705 to 0.79. 3) 5 min IFVG close in the trade direction is the entry. 4) Stop 2 ticks beyond the extreme since 0.705 was touched, 20 pts max. 5) The 2R target is not beyond an opposing level. Target 2R.
Never: blind limit at 0.705, 1 min IFVG, trades after 12:00 AM or held past 2:00 AM, moving the stop away, break even moves.
Risk $200 a trade, max 2 trades a night, stop after 2 losses or minus $400 a night, minus $1,000 a week.
About 36% wins at 2R is break even after costs. Every 10 trades: rule following. 20 trades: under 25% wins means stop and review. 40 trades: 38% or more with average R above 0 means the selection adds an edge, 30% to 38% keep collecting, under 30% stop trading Asia and review.`

const label = (list, v) => (list.find((x) => x[0] === v) || [null, v || 'n/a'])[1]

export default async function handler(req, res) {
  if (cors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAdmin(req, res)
  if (!user) return
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return res.status(500).json({ error: 'The AI key is not set on the server.' })
  const body = readJson(req)
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 600) : ''

  let rows
  try {
    rows = await sbGet(`asia_plan_trades?user_id=eq.${encodeURIComponent(user.id)}&select=*&order=night.asc&limit=1000`)
  } catch {
    return res.status(502).json({ error: 'Could not read your trades.' })
  }
  const st = planStats(rows || [])
  if (!st.all.trades && !st.skipped.count) return res.status(200).json({ text: 'No closed trades logged yet. Log your first Asia trade and I can review it.' })
  const ms = milestones(st)

  const lines = st.rows.slice(-40).map((x) => {
    if (x.kind === 'skipped') return `${x.night} SKIPPED A+ ${x.direction || ''} reason: ${x.skip_reason || 'none given'}${x.outcome && x.outcome !== 'open' ? `, would have been ${x.res.r === null ? 'unknown' : x.res.r + 'R'}` : ''}`
    const c = x.check
    return [
      x.night, x.entry_time || '?', x.direction, c.verdict === 'valid' ? 'VALID' : 'RULE BREAK',
      c.breaks.length ? `(${c.breaks.map((b) => b.rule).join(', ')})` : '',
      `leg ${c.leg.size ?? '?'}pts`, `stop ${c.num.stopPts ?? '?'}pts`, `${x.contracts ?? '?'} ct`,
      `entry ${label(ENTRY_TYPES, x.entry_type)}`, `sweep ${label(SWEEPS, x.sweep)}`,
      x.outcome === 'open' ? 'OPEN' : `${x.res.r}R ${x.res.usd < 0 ? '-' : '+'}$${Math.abs(x.res.usd)}`,
      x.reason ? `why: ${String(x.reason).slice(0, 140)}` : '',
    ].filter(Boolean).join(' | ')
  })

  const pctOf = (v) => (v === null ? 'n/a' : Math.round(v * 100) + '%')
  const sum = (s) => `${s.trades} trades, ${s.wins} wins, ${s.losses} losses, win rate ${pctOf(s.winRate)}, average ${s.avgR ?? 'n/a'}R, total ${s.totalR}R and ${s.totalUsd < 0 ? '-' : '+'}$${Math.abs(s.totalUsd)}`
  const splits = (name, list) => `${name}: ` + (list.length ? list.map((g) => `${g.label} ${g.trades} trades ${pctOf(g.winRate)} avg ${g.avgR}R`).join('; ') : 'none yet')
  const facts = [
    `All closed trades: ${sum(st.all)}.`,
    `VALID only: ${sum(st.valid)}.`,
    `RULE BREAK only: ${sum(st.broken)}.`,
    `Rule following ${pctOf(st.ruleRate)} overall, ${pctOf(st.last10RuleRate)} last 10. Broken rules count: ${JSON.stringify(st.breakCounts)}.`,
    `Current losing streak ${st.currentLossStreak}, longest ${st.maxLossStreak}, max drawdown ${st.maxDD}R. Open trades ${st.open}.`,
    `Skipped A+ setups: ${st.skipped.count}${st.skipped.known.trades ? `, of which ${st.skipped.known.trades} with a known outcome: ${st.skipped.known.totalR}R` : ''}.`,
    splits('Valid by sweep tag', st.bySweep), splits('Valid by hour', st.byTime), splits('Valid by leg size', st.byLeg), splits('Valid by side', st.bySide),
    `Milestones reached: ${ms.items.map((m) => `${m.at}: ${m.title}. ${m.body}`).join(' ') || 'none yet.'} ${ms.next ? ms.next + '.' : ''}`,
  ].join('\n')

  const prompt = `You are Eugene's Asia session trading plan coach. His plan:\n${PLAN}\n\nHis logged data, computed by code (these numbers are exact, use only them):\n${facts}\n\nLast trades, oldest first:\n${lines.join('\n')}\n\n${question ? `His question: ${question}\n\n` : ''}Write his review. Rules for you: short, direct, honest, trader to trader. Plain text, no markdown headings, no tables, no dashes as punctuation. At most 8 short lines. Use only the numbers above, never invent or estimate data, never promise profit, never suggest changing a rule before 40 valid trades. Separate valid trades from rule breaks. If the sample is small, say what it can't tell yet. If the data shows tilt, revenge trading, broken limits or a streak of rule breaks, say so plainly and tell him to stop for the night. If 40 valid trades show an edge, say what the winners have in common from the splits.`

  const call = (model) => fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: 700, messages: [{ role: 'user', content: prompt }] }),
  })
  try {
    let r = await call('claude-sonnet-4-5')
    if (!r.ok && (r.status === 404 || r.status === 400)) r = await call('claude-haiku-4-5')
    const data = await r.json()
    if (!r.ok) {
      console.error('asia-review: AI error', r.status, data?.error?.message)
      return res.status(502).json({ error: 'The review could not be written right now.' })
    }
    const text = (data?.content || []).map((c) => c.text || '').join('').trim()
    return res.status(200).json({ text, trades: st.all.trades, at: new Date().toISOString() })
  } catch (e) {
    console.error('asia-review:', e.message)
    return res.status(500).json({ error: 'Request failed' })
  }
}
