// Asia Plan v1: the owner's MNQ Asia session plan, inside the journal. Owner only
// (route gated in index.jsx, rows gated by RLS on asia_plan_trades).
// Code judges every trade against the plan (asiaPlan.js). The AI review only explains those numbers.
import React from 'react'
import { Plus, Pencil, Trash2, Image as ImageIcon, X, Sparkles, Clock, Calculator, ShieldAlert, Check } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useStore } from './store.jsx'
import { Seg, Modal, CloseBtn } from './ui.jsx'
import { dayLabel, fmtR, pct, money } from './data.js'
import AppShell, { Empty } from './Shell.jsx'
import Backtest from './Backtest.jsx'
import {
  PLAN_VERSION, MAX_STOP, NIGHT_MAX_TRADES, NIGHT_MAX_LOSSES, NIGHT_MAX_LOSS_USD, WEEK_MAX_LOSS_USD, ATR_MULT, BREAKEVEN_WR,
  ENTRY_TYPES, OUTCOMES, SWEEPS, contractsFor, riskUsd, legInfo, tradeNumbers, checkTrade, result, planStats, milestones, nyClock, nightStatus,
} from './asiaPlan.js'

const TABLE = 'asia_plan_trades'
const YESNO = [[true, 'Yes'], [false, 'No']]
const num = (s) => { const v = Number(String(s ?? '').replace(/[,\s]/g, '')); return s === '' || s === null || s === undefined || Number.isNaN(v) ? null : v }
const str = (v) => (v === null || v === undefined ? '' : String(v))
const label = (list, v) => (list.find((x) => x[0] === v) || [null, '—'])[1]
const usd = (v) => (v === null || v === undefined ? '—' : money(v))
const missingTable = (e) => e && (e.code === '42P01' || e.code === 'PGRST205' || /asia_plan_trades/.test(e.message || ''))
const read = (k, fb) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? fb } catch { return fb } }
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } }
const to12 = (hhmm) => { if (!hhmm) return '—'; const [h, m] = hhmm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const linkBtn = { background: 'none', border: 0, padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer', fontSize: 12, marginLeft: 6 }

const FIELDS = ['night', 'entry_time', 'exit_time', 'direction', 'leg_high', 'leg_low', 'atr', 'pullback', 'leg_after_open', 'entry_type', 'ifvg_closed', 'room_ok', 'opposing_level', 'sweep', 'news_night', 'stop_moved', 'breakeven', 'entry', 'stop', 'target', 'contracts', 'outcome', 'exit_price', 'narrative', 'reason', 'skip_reason', 'notes']
const NUMS = new Set(['leg_high', 'leg_low', 'atr', 'pullback', 'opposing_level', 'entry', 'stop', 'target', 'contracts', 'exit_price'])
const BOOLS = new Set(['leg_after_open', 'ifvg_closed', 'room_ok', 'news_night', 'stop_moved', 'breakeven'])
const blank = (night, kind = 'trade') => ({
  kind, night, entry_time: '', exit_time: '', direction: '', leg_high: '', leg_low: '', atr: '', pullback: '', leg_after_open: null,
  entry_type: 'ifvg5', ifvg_closed: null, room_ok: null, opposing_level: '', sweep: '', news_night: null, stop_moved: null, breakeven: null,
  entry: '', stop: '', target: '', contracts: '', outcome: '', exit_price: '', narrative: '', reason: '', skip_reason: '', notes: '',
})
const fromRow = (r) => ({ ...blank(r.night, r.kind), ...Object.fromEntries(FIELDS.map((k) => [k, BOOLS.has(k) ? (typeof r[k] === 'boolean' ? r[k] : null) : str(r[k])])) })
// Form values -> the shape asiaPlan.js reads and the table stores
const toRow = (f) => Object.fromEntries(FIELDS.map((k) => [k, NUMS.has(k) ? num(f[k]) : BOOLS.has(k) ? f[k] : (String(f[k] ?? '').trim() || null)]))

function Chips({ options, value, onChange, label: lab }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="faint" style={{ fontSize: 12.5 }}>{lab}</span>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {options.map(([v, l]) => (
          <button key={String(v)} type="button" className="chip" aria-pressed={value === v}
            onClick={() => onChange(value === v ? (typeof v === 'boolean' ? null : '') : v)}>{l}</button>
        ))}
      </div>
    </div>
  )
}

function Tile({ k, v, sub, tone }) {
  return (
    <div className="glass col" style={{ padding: '18px 20px', gap: 4 }}>
      <span className="eyebrow">{k}</span>
      <span className={'big num ' + (tone || '')} style={{ fontSize: 22, fontWeight: 600 }}>{v}</span>
      {sub && <span className="faint" style={{ fontSize: 12 }}>{sub}</span>}
    </div>
  )
}

const BREAK_TAG = { background: 'rgba(255,169,161,.16)', color: 'var(--neg)' }
function Verdict({ check, compact }) {
  if (!check) return null
  const ok = check.verdict === 'valid'
  const tag = (
    <span className={ok ? 'tag tag-solid' : 'tag tag-soft'} style={ok ? undefined : BREAK_TAG}>
      {ok ? <Check size={12} /> : <ShieldAlert size={12} />} {ok ? 'VALID' : 'RULE BREAK'}
    </span>
  )
  if (compact) return tag
  return (
    <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
      {tag}
      {check.breaks.map((b, i) => <span key={i} className="neg" style={{ fontSize: 13, lineHeight: 1.5 }}>{b.text}</span>)}
      {check.notes.map((t, i) => <span key={'n' + i} className="faint" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{t}</span>)}
    </div>
  )
}

// Cumulative R, one line, rule breaks marked
function RCurve({ points }) {
  if (points.length < 2) return <span className="muted" style={{ fontSize: 13 }}>The curve appears after two closed trades.</span>
  const W = 1000, H = 240, pad = 30
  const vals = points.map((p) => p.value)
  const max = Math.max(0, ...vals), min = Math.min(0, ...vals), span = max - min || 1
  const x = (i) => pad + (i / (points.length - 1)) * (W - pad * 2)
  const y = (v) => pad + (1 - (v - min) / span) * (H - pad * 2)
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ')
  const last = points[points.length - 1]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }} role="img" aria-label={`Cumulative ${fmtR(last.value, 1)} over ${points.length} trades`}>
      <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} stroke="color-mix(in srgb, var(--fg) 18%, transparent)" />
      <path d={d} fill="none" stroke="var(--fg)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) => (p.valid ? null : <circle key={i} cx={x(i)} cy={y(p.value)} r="6" fill="var(--neg)" />))}
      <circle cx={x(points.length - 1)} cy={y(last.value)} r="6" fill="var(--bg)" stroke="var(--fg)" strokeWidth="3" />
      <text x={W - pad} y={12} textAnchor="end" fill="var(--fg)" style={{ font: '600 16px Inter, sans-serif' }}>Now {fmtR(last.value, 1)}</text>
    </svg>
  )
}

function SplitTable({ title, rows }) {
  return (
    <section className="glass panel" style={{ gap: 8 }}>
      <h2 style={{ fontSize: 16, fontWeight: 600 }}>{title}</h2>
      {!rows.length && <span className="muted" style={{ fontSize: 13 }}>No valid closed trades yet.</span>}
      {rows.map((r) => (
        <div key={r.label} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.6fr) repeat(3, minmax(0,1fr))', gap: 10, padding: '8px 2px', borderTop: '1px solid var(--line)', fontSize: 13.5 }}>
          <span>{r.label}<span className="faint num" style={{ fontSize: 11.5 }}> · {r.trades}</span></span>
          <span className="num">{r.winRate === null ? '—' : pct(r.winRate)}</span>
          <span className="num">{fmtR(r.avgR)}</span>
          <span className="num">{fmtR(r.totalR, 1)}</span>
        </div>
      ))}
      {rows.length > 0 && <span className="faint" style={{ fontSize: 11.5 }}>Trades · win rate · average R · total R</span>}
    </section>
  )
}

// ── Tonight ─────────────────────────────────────────────────────────────
const PREP = [
  ['ny', 'NY session high and low'],
  ['pd', 'PDH and PDL'],
  ['open', '6:00 PM open'],
  ['pre', 'Pre Asia range, 6:00 to 8:00 PM, high and low'],
  ['fvg', '1H and 4H FVGs within about 100 pts'],
  ['news', 'No major news in the window, not a thin holiday market'],
]
const PREP_BLANK = { done: {}, narrative: '', atr: '' }

function useClock() {
  const [c, setC] = React.useState(() => nyClock())
  React.useEffect(() => { const id = setInterval(() => setC(nyClock()), 30000); return () => clearInterval(id) }, [])
  return c
}

function Tonight({ stats, clock, onLog }) {
  const night = clock.night
  const key = `ltj_asia_plan_prep_${night}`
  const [prep, setPrep] = React.useState(() => read(key, PREP_BLANK))
  React.useEffect(() => { setPrep(read(key, PREP_BLANK)) }, [key])
  React.useEffect(() => { write(key, prep) }, [key, prep])
  const [stop, setStop] = React.useState('')
  const s = nightStatus(stats.rows, night)
  const atr = num(prep.atr)
  const sp = num(stop)
  const ct = sp ? contractsFor(sp) : null
  const prepDone = PREP.filter(([k]) => prep.done[k]).length + (prep.narrative.trim() ? 1 : 0) + (atr ? 1 : 0)
  const closed = clock.phase.key === 'closed'

  return (
    <>
      <section className="glass panel" style={{ padding: 22, gap: 12 }}>
        <div className="row" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="ink" style={{ width: 42, height: 42, borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Clock size={18} /></span>
          <span className="col" style={{ flex: 1, minWidth: 180 }}>
            <span className="eyebrow">New York {to12(clock.hhmm)} · night of {dayLabel(night, true)}</span>
            <span className="display" style={{ fontSize: 20, fontWeight: 600 }}>{clock.phase.label}</span>
          </span>
        </div>
        <span className="muted" style={{ fontSize: 13.5 }}>{clock.phase.text}</span>
      </section>

      {s.stopReason && (
        <section className="glass panel" role="alert" style={{ padding: 22, gap: 6, boxShadow: 'inset 0 0 0 1px var(--neg)' }}>
          <span className="row" style={{ gap: 8, fontWeight: 600, fontSize: 17 }}><ShieldAlert size={18} className="neg" /> Stop. {s.stopReason}</span>
          <span className="muted" style={{ fontSize: 13.5 }}>Close the platform. Any trade from here is a rule break.</span>
        </section>
      )}
      {!s.stopReason && stats.currentLossStreak >= 3 && (
        <section className="glass panel" style={{ padding: 18, gap: 4 }}>
          <span style={{ fontWeight: 600 }}>{stats.currentLossStreak} losses in a row.</span>
          <span className="muted" style={{ fontSize: 13 }}>In 40 trades the longest run is usually 6 to 7, sometimes 10 or 11. That is normal. No rule changes mid sample, and no sizing up to win it back.</span>
        </section>
      )}

      <div className="grid g4 m2">
        <Tile k="Trades tonight" v={`${s.trades}/${NIGHT_MAX_TRADES}`} sub={s.open ? `${s.open} open` : 'max 2 a night'} />
        <Tile k="Losses tonight" v={`${s.losses}/${NIGHT_MAX_LOSSES}`} sub="2 losses ends the night" tone={s.losses >= NIGHT_MAX_LOSSES ? 'neg' : ''} />
        <Tile k="Tonight" v={usd(s.nightUsd)} sub={`stop at minus $${NIGHT_MAX_LOSS_USD}`} tone={s.nightUsd < 0 ? 'neg' : s.nightUsd > 0 ? 'pos' : ''} />
        <Tile k="This week" v={usd(s.weekUsd)} sub={`stop at minus $${WEEK_MAX_LOSS_USD.toLocaleString('en-US')}`} tone={s.weekUsd < 0 ? 'neg' : s.weekUsd > 0 ? 'pos' : ''} />
      </div>

      <div className="grid g2">
        <section className="glass panel" aria-label="7:45 PM prep" style={{ padding: 22, gap: 12 }}>
          <div className="row" style={{ gap: 10 }}>
            <h2 style={{ fontSize: 17, fontWeight: 600, flex: 1 }}>7:45 PM prep</h2>
            <span className="num faint">{prepDone}/{PREP.length + 2}</span>
          </div>
          {PREP.map(([k, t]) => (
            <button key={k} type="button" className="row" aria-pressed={!!prep.done[k]} onClick={() => setPrep((p) => ({ ...p, done: { ...p.done, [k]: !p.done[k] } }))}
              style={{ gap: 12, minHeight: 44, background: 'none', border: 0, color: 'inherit', textAlign: 'left', padding: 0, cursor: 'pointer' }}>
              <span aria-hidden style={{ width: 22, height: 22, borderRadius: 7, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: prep.done[k] ? 'var(--fg)' : 'transparent', boxShadow: prep.done[k] ? 'none' : 'inset 0 0 0 1.5px color-mix(in srgb, var(--fg) 35%, transparent)', color: 'var(--bg)' }}>{prep.done[k] && <Check size={14} />}</span>
              <span style={{ fontSize: 14, opacity: prep.done[k] ? 0.55 : 1 }}>{t}</span>
            </button>
          ))}
          <label className="field"><span>Narrative: premium or discount, nearest liquidity above and below</span>
            <input className="input" value={prep.narrative} onChange={(e) => setPrep((p) => ({ ...p, narrative: e.target.value }))} placeholder="In premium. Sell side at the pre Asia low." /></label>
          <div className="row" style={{ gap: 14, alignItems: 'end', flexWrap: 'wrap' }}>
            <label className="field" style={{ width: 140 }}><span>5 min ATR (pts)</span><input className="input num" inputMode="decimal" value={prep.atr} onChange={(e) => setPrep((p) => ({ ...p, atr: e.target.value }))} placeholder="11" /></label>
            <span className="col" style={{ gap: 2, paddingBottom: 8 }}>
              <span className="faint" style={{ fontSize: 12 }}>Minimum leg tonight</span>
              <span className="num display" style={{ fontSize: 20, fontWeight: 600 }}>{atr ? `${Math.round(atr * ATR_MULT * 100) / 100} pts` : '—'}</span>
            </span>
          </div>
        </section>

        <section className="glass panel" aria-label="Size calculator" style={{ padding: 22, gap: 12 }}>
          <div className="row" style={{ gap: 10 }}><Calculator size={17} /><h2 style={{ fontSize: 17, fontWeight: 600 }}>Size</h2></div>
          <label className="field" style={{ maxWidth: 200 }}><span>Stop in points</span><input className="input num" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} placeholder="15" /></label>
          {sp !== null && (sp > MAX_STOP
            ? <span className="neg" style={{ fontWeight: 600 }}>Over 20 pts. No trade.</span>
            : (
              <span className="row" style={{ gap: 22, flexWrap: 'wrap' }}>
                <span className="col"><span className="faint" style={{ fontSize: 12 }}>Contracts</span><span className="num display" style={{ fontSize: 26, fontWeight: 600 }}>{ct}</span></span>
                <span className="col"><span className="faint" style={{ fontSize: 12 }}>Risk, fees in</span><span className="num display" style={{ fontSize: 26, fontWeight: 600 }}>${riskUsd(sp, ct)}</span></span>
                <span className="col"><span className="faint" style={{ fontSize: 12 }}>2R target</span><span className="num display" style={{ fontSize: 26, fontWeight: 600 }}>{Math.round(sp * 2 * 100) / 100} pts</span></span>
              </span>
            ))}
          <span className="faint" style={{ fontSize: 12.5, lineHeight: 1.6 }}>Contracts = floor(200 / (stop × 2 + 2.5)). 10 pts 8 · 12 pts 7 · 15 pts 6 · 18 pts 5 · 20 pts 4.</span>
          {!s.stopReason && !closed && <div className="row"><button type="button" className="btn btn-primary" onClick={onLog}><Plus size={15} /> Check a trade</button></div>}
        </section>
      </div>
    </>
  )
}

// ── The trade form: checks the trade live as it is filled in ─────────────
function TradeForm({ draft, rows, onClose, onSaved }) {
  const { notify, uploadImages, user } = useStore()
  const editing = !!draft.id
  const [f, setF] = React.useState(() => (draft.id ? fromRow(draft) : draft))
  const [keep, setKeep] = React.useState(() => draft.shots || [])
  const [files, setFiles] = React.useState([])
  const [busy, setBusy] = React.useState(false)
  const [err, setErr] = React.useState('')
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v && v.target ? v.target.value : v }))
  const skipped = f.kind === 'skipped'

  const row = toRow(f)
  const probe = { ...row, kind: f.kind, id: draft.id || '__new', created_at: draft.created_at || '9999' }
  const others = rows.filter((r) => r.id !== draft.id)
  const check = skipped ? null : checkTrade(probe, [...others, probe])
  const leg = legInfo(row), nums = tradeNumbers(row), res = result(row)

  const fillStop = () => { if (leg.expectedStop !== null) setF((s) => ({ ...s, stop: str(leg.expectedStop) })) }
  const fillTarget = () => {
    const E = num(f.entry), S = num(f.stop)
    if (E === null || S === null || !f.direction) return
    const side = f.direction === 'long' ? 1 : -1
    setF((s) => ({ ...s, target: str(Math.round((E + side * 2 * Math.abs(E - S)) * 4) / 4) }))
  }
  const fillSize = () => { if (nums.maxContracts) setF((s) => ({ ...s, contracts: str(nums.maxContracts) })) }

  const required = skipped
    ? [['night', 'the night'], ['direction', 'the direction'], ['skip_reason', 'why you skipped it']]
    : [['night', 'the night'], ['entry_time', 'the entry time'], ['direction', 'the direction'], ['leg_high', 'the leg high'], ['leg_low', 'the leg low'], ['atr', 'the 5 min ATR'], ['pullback', 'the pullback extreme'], ['entry_type', 'the entry type'], ['entry', 'the entry'], ['stop', 'the stop'], ['target', 'the target'], ['contracts', 'the contracts'], ['outcome', 'the outcome (or Still open)']]
  const closedOut = f.outcome && f.outcome !== 'open'
  const yesno = skipped ? [] : [['leg_after_open', 'leg formed after 6:00 PM'], ['ifvg_closed', '5 min candle closed through'], ['room_ok', 'room to 2R'], ['news_night', 'news or holiday night'], ...(closedOut ? [['stop_moved', 'stop moved away'], ['breakeven', 'break even move']] : [])]

  const save = async () => {
    const miss = required.filter(([k]) => row[k] === null).map(([, l]) => l)
    const unanswered = yesno.filter(([k]) => f[k] === null).map(([, l]) => l)
    if (miss.length) return setErr(`Add ${miss.join(', ')}.`)
    if (unanswered.length) return setErr(`Answer yes or no: ${unanswered.join(', ')}.`)
    if (f.outcome === 'manual' && row.exit_price === null) return setErr('Add the exit price for a trade you closed early.')
    setErr(''); setBusy(true)
    let urls = [...keep]
    if (files.length) {
      try { urls = urls.concat(await uploadImages(files.map((x) => x.file), user.id)) } catch (e) { notify(`Screenshot upload failed: ${e.message}. The trade saves without it.`, 'err') }
    }
    const payload = { ...row, kind: f.kind, plan_version: PLAN_VERSION, shots: urls }
    const q = editing ? supabase.from(TABLE).update(payload).eq('id', draft.id) : supabase.from(TABLE).insert(payload)
    const { data, error } = await q.select().single()
    setBusy(false)
    if (error) return setErr(error.message)
    files.forEach((x) => URL.revokeObjectURL(x.url))
    if (check && check.verdict === 'rule_break') notify(`Logged as RULE BREAK. ${check.breaks[0].text}`, 'err')
    else notify(skipped ? 'Skipped A+ logged' : editing ? 'Trade updated' : 'Logged as VALID')
    onSaved(data, editing)
  }

  const thumb = { width: 88, height: 60, objectFit: 'cover', borderRadius: 10 }
  const xBtn = { position: 'absolute', top: -8, right: -8, width: 24, height: 24, minHeight: 24 }
  const grid = (min, align = 'end') => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 12, alignItems: align })

  return (
    <Modal open onClose={onClose} label={skipped ? 'Skipped A+ setup' : editing ? 'Edit trade' : 'Check a trade'} maxWidth={820}>
      <div className="col" style={{ gap: 20 }}>
        <div className="row" style={{ gap: 12 }}>
          <div className="col" style={{ flex: 1, gap: 2 }}>
            <h2 style={{ fontSize: 24, fontWeight: 600 }}>{skipped ? 'Skipped A+ setup' : editing ? 'Edit trade' : 'Check a trade'}</h2>
            <span className="muted" style={{ fontSize: 13 }}>{skipped ? 'A setup that met all 5 rules that you did not take. Log why.' : 'Fill it in before you click. The verdict updates as you type. All times New York.'}</span>
          </div>
          <CloseBtn onClick={onClose} />
        </div>

        <div style={grid(150)}>
          <label className="field"><span>Night (date of the 6 PM open)</span><input className="input num" type="date" value={f.night} onChange={set('night')} /></label>
          {!skipped && <label className="field"><span>Entry time</span><input className="input num" type="time" value={f.entry_time} onChange={set('entry_time')} /></label>}
          <Chips label="Direction" options={[['long', 'Long'], ['short', 'Short']]} value={f.direction} onChange={set('direction')} />
        </div>

        <section className="col" style={{ gap: 10 }}>
          <span className="eyebrow">Rules 1 and 2 · the leg and the pullback</span>
          <div style={grid(120)}>
            <label className="field"><span>Leg high</span><input className="input num" inputMode="decimal" value={f.leg_high} onChange={set('leg_high')} /></label>
            <label className="field"><span>Leg low</span><input className="input num" inputMode="decimal" value={f.leg_low} onChange={set('leg_low')} /></label>
            <label className="field"><span>5 min ATR</span><input className="input num" inputMode="decimal" value={f.atr} onChange={set('atr')} /></label>
            <label className="field"><span>Pullback extreme</span><input className="input num" inputMode="decimal" value={f.pullback} onChange={set('pullback')} /></label>
          </div>
          <span className="faint num" style={{ fontSize: 12.5 }}>
            {leg.size !== null ? `Leg ${leg.size} pts` : 'Leg —'}{leg.minLeg !== null ? ` · needs ${leg.minLeg}` : ''}
            {leg.zone ? ` · 0.705 at ${leg.zone[0]} · 0.79 at ${leg.zone[1]}` : ''}{leg.retrace !== null ? ` · pullback reached ${leg.retrace.toFixed(3)}` : ''}
          </span>
          {!skipped && <Chips label="Leg formed after the 6:00 PM reopen?" options={YESNO} value={f.leg_after_open} onChange={set('leg_after_open')} />}
        </section>

        <section className="col" style={{ gap: 12 }}>
          <span className="eyebrow">Rules 3, 4 and 5 · entry, stop, room</span>
          {!skipped && (
            <div style={grid(220, 'start')}>
              <Chips label="Entry" options={ENTRY_TYPES} value={f.entry_type} onChange={set('entry_type')} />
              <Chips label="A 5 min candle closed through the FVG?" options={YESNO} value={f.ifvg_closed} onChange={set('ifvg_closed')} />
            </div>
          )}
          <div style={grid(120)}>
            <label className="field"><span>Entry</span><input className="input num" inputMode="decimal" value={f.entry} onChange={set('entry')} /></label>
            <label className="field"><span>Stop{leg.expectedStop !== null && <button type="button" onClick={fillStop} style={linkBtn}>use {leg.expectedStop}</button>}</span><input className="input num" inputMode="decimal" value={f.stop} onChange={set('stop')} /></label>
            <label className="field"><span>Target<button type="button" onClick={fillTarget} style={linkBtn}>set 2R</button></span><input className="input num" inputMode="decimal" value={f.target} onChange={set('target')} /></label>
            {!skipped && <label className="field"><span>Contracts{nums.maxContracts ? <button type="button" onClick={fillSize} style={linkBtn}>max {nums.maxContracts}</button> : null}</span><input className="input num" inputMode="numeric" value={f.contracts} onChange={set('contracts')} /></label>}
          </div>
          <span className="faint num" style={{ fontSize: 12.5 }}>
            {nums.stopPts !== null ? `Stop ${nums.stopPts} pts` : 'Stop —'}{nums.plannedR !== null ? ` · target ${nums.plannedR}R` : ''}{nums.maxContracts ? ` · max ${nums.maxContracts} contracts` : ''}{nums.risk !== null ? ` · risk $${nums.risk}` : ''}
          </span>
          {!skipped && (
            <div style={grid(220, 'start')}>
              <Chips label="2R target clear of opposing levels?" options={YESNO} value={f.room_ok} onChange={set('room_ok')} />
              <label className="field"><span>Nearest opposing level (optional, checked for you)</span><input className="input num" inputMode="decimal" value={f.opposing_level} onChange={set('opposing_level')} /></label>
            </div>
          )}
          <div style={grid(220, 'start')}>
            <Chips label="Leg started with a sweep of" options={SWEEPS} value={f.sweep} onChange={set('sweep')} />
            {!skipped && <Chips label="Major news or thin holiday market tonight?" options={YESNO} value={f.news_night} onChange={set('news_night')} />}
          </div>
        </section>

        <section className="col" style={{ gap: 12 }}>
          <span className="eyebrow">{skipped ? 'What happened after (optional)' : 'Result'}</span>
          <Chips label={skipped ? 'It would have' : 'Outcome'} options={skipped ? OUTCOMES.filter((o) => o[0] !== 'open') : OUTCOMES} value={f.outcome} onChange={set('outcome')} />
          {closedOut && (
            <div style={grid(140)}>
              {!skipped && <label className="field"><span>Exit time</span><input className="input num" type="time" value={f.exit_time} onChange={set('exit_time')} /></label>}
              {f.outcome === 'manual' && <label className="field"><span>Exit price</span><input className="input num" inputMode="decimal" value={f.exit_price} onChange={set('exit_price')} /></label>}
              <div className="col" style={{ gap: 6 }}>
                <span className="faint" style={{ fontSize: 12.5 }}>Result</span>
                <span className={'num display ' + (res.r > 0 ? 'pos' : res.r < 0 ? 'neg' : '')} style={{ fontSize: 20, fontWeight: 600, minHeight: 44, display: 'flex', alignItems: 'center' }}>{res.r === null ? '—' : skipped ? fmtR(res.r) : `${fmtR(res.r)} · ${usd(res.usd)}`}</span>
              </div>
            </div>
          )}
          {!skipped && closedOut && (
            <div style={grid(220, 'start')}>
              <Chips label="Moved the stop further away?" options={YESNO} value={f.stop_moved} onChange={set('stop_moved')} />
              <Chips label="Moved to break even?" options={YESNO} value={f.breakeven} onChange={set('breakeven')} />
            </div>
          )}
        </section>

        {skipped && <label className="field"><span>Why you skipped it</span><input className="input" value={f.skip_reason} onChange={set('skip_reason')} /></label>}
        <label className="field"><span>Narrative at prep</span><input className="input" value={f.narrative} onChange={set('narrative')} /></label>
        {!skipped && <label className="field"><span>Your reason for the trade, in one sentence</span><input className="input" value={f.reason} onChange={set('reason')} /></label>}

        <div className="col" style={{ gap: 8 }}>
          <span className="faint" style={{ fontSize: 12.5 }}>Screenshots (up to 2)</span>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {keep.map((u) => (
              <span key={u} style={{ position: 'relative' }}><img src={u} alt="" style={thumb} />
                <button type="button" className="icon-btn" aria-label="Remove screenshot" onClick={() => setKeep((k) => k.filter((x) => x !== u))} style={xBtn}><X size={12} /></button></span>
            ))}
            {files.map((x) => (
              <span key={x.url} style={{ position: 'relative' }}><img src={x.url} alt="" style={thumb} />
                <button type="button" className="icon-btn" aria-label="Remove screenshot" onClick={() => setFiles((cur) => cur.filter((y) => y.url !== x.url))} style={xBtn}><X size={12} /></button></span>
            ))}
            {keep.length + files.length < 2 && (
              <label className="chip row" style={{ gap: 6, cursor: 'pointer' }}><ImageIcon size={14} /> Add
                <input type="file" accept="image/*" multiple hidden onChange={(e) => {
                  const imgs = Array.from(e.target.files || []).filter((x) => x.type.startsWith('image/')).slice(0, 2 - keep.length - files.length)
                  setFiles((cur) => [...cur, ...imgs.map((file) => ({ file, url: URL.createObjectURL(file) }))])
                  e.target.value = ''
                }} /></label>
            )}
          </div>
        </div>

        {check && (
          <section className="glass panel" style={{ padding: 16, gap: 8, position: 'sticky', bottom: 0, zIndex: 3, background: 'var(--bg)', boxShadow: '0 -10px 30px color-mix(in srgb, var(--bg) 80%, transparent), inset 0 0 0 1px var(--line)' }} aria-live="polite">
            <Verdict check={check} />
          </section>
        )}
        {err && <span className="neg" style={{ fontSize: 13 }}>{err}</span>}
        <div className="row" style={{ gap: 10, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : editing ? 'Save changes' : skipped ? 'Log skipped setup' : 'Log trade'}</button>
        </div>
      </div>
    </Modal>
  )
}

// ── Trades list ─────────────────────────────────────────────────────────
function TradeList({ rows, onEdit, onDelete, confirmId }) {
  const [open, setOpen] = React.useState(null)
  if (!rows.length) return <Empty title="No Asia trades yet." body="Use Check a trade before you click. It tells you VALID or RULE BREAK, and the size." />
  return (
    <section className="glass panel" aria-label="Trades" style={{ gap: 0, padding: '6px 18px' }}>
      {[...rows].reverse().map((r) => (
        <div key={r.id} style={{ borderTop: '1px solid var(--line)', padding: '10px 0' }}>
          <div className="row" style={{ gap: 12, minHeight: 48, flexWrap: 'wrap' }}>
            <button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className="col" style={{ flex: 1, minWidth: 150, background: 'none', border: 0, color: 'inherit', textAlign: 'left', padding: 0, cursor: 'pointer' }}>
              <span style={{ fontWeight: 600 }}>{dayLabel(r.night, true)}{r.entry_time ? ` · ${to12(r.entry_time)}` : ''}</span>
              <span className="faint" style={{ fontSize: 12 }}>{[r.direction === 'long' ? 'Long' : r.direction === 'short' ? 'Short' : null, r.check ? `stop ${r.check.num.stopPts ?? '—'} pts · ${r.contracts ?? '—'} ct` : r.skip_reason, r.sweep ? label(SWEEPS, r.sweep) : null].filter(Boolean).join(' · ')}</span>
            </button>
            {r.check ? <Verdict check={r.check} compact /> : <span className="tag tag-soft">Skipped A+</span>}
            <span className={'num ' + (r.res.r > 0 ? 'pos' : r.res.r < 0 ? 'neg' : 'faint')} style={{ minWidth: 110, textAlign: 'right', fontWeight: 600 }}>
              {r.kind !== 'skipped' && r.outcome === 'open' ? 'Open' : r.res.r === null ? '—' : `${fmtR(r.res.r, 1)}${r.kind !== 'skipped' ? ' · ' + usd(r.res.usd) : ''}`}
            </span>
            <button type="button" className="icon-btn well" aria-label="Edit" onClick={() => onEdit(r)}><Pencil size={14} /></button>
            <button type="button" className={confirmId === r.id ? 'btn btn-sm' : 'icon-btn well'} aria-label="Delete" onClick={() => onDelete(r.id)}
              style={confirmId === r.id ? { background: 'rgba(255,169,161,.2)', color: 'var(--neg)' } : undefined}>
              {confirmId === r.id ? 'Tap again to delete' : <Trash2 size={14} />}
            </button>
          </div>
          {open === r.id && (
            <div className="col" style={{ gap: 8, padding: '8px 0 4px' }}>
              {r.check && <Verdict check={r.check} />}
              <span className="faint num" style={{ fontSize: 12.5 }}>
                {[r.check && r.check.leg.size != null ? `Leg ${r.check.leg.size} pts` : null, r.check && r.check.leg.retrace != null ? `pullback ${r.check.leg.retrace.toFixed(3)}` : null, r.entry != null ? `entry ${r.entry}` : null, r.stop != null ? `stop ${r.stop}` : null, r.target != null ? `target ${r.target}` : null, r.check && r.check.num.risk != null ? `risk $${r.check.num.risk}` : null, r.kind !== 'skipped' ? label(ENTRY_TYPES, r.entry_type) : null].filter(Boolean).join(' · ')}
              </span>
              {r.narrative && <span className="muted" style={{ fontSize: 13 }}>Narrative: {r.narrative}</span>}
              {r.reason && <span style={{ fontSize: 13.5 }}>{r.reason}</span>}
              {(r.shots || []).length > 0 && <div className="row" style={{ gap: 8 }}>{r.shots.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="Chart screenshot" style={{ width: 120, height: 80, objectFit: 'cover', borderRadius: 10 }} /></a>)}</div>}
            </div>
          )}
        </div>
      ))}
    </section>
  )
}

// ── Stats ───────────────────────────────────────────────────────────────
const RULE_NAMES = { leg: 'Leg', ote: 'Pullback to 0.705', entry: 'Entry', stop: 'Stop', room: 'Room', target: 'Target 2R', time: 'Time window', hold: 'Held past 2 AM', news: 'News night', stop_moved: 'Stop moved', breakeven: 'Break even', size: 'Size', night: 'Night limit', week: 'Week limit' }
const COLS = 'minmax(0,1.2fr) repeat(5, minmax(0,1fr))'

function StatsView({ st }) {
  const row = (name, s) => (
    <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '10px 2px', borderTop: '1px solid var(--line)', fontSize: 14 }}>
      <span style={{ fontWeight: 600 }}>{name}</span>
      <span className="num">{s.trades}</span>
      <span className="num">{s.winRate === null ? '—' : pct(s.winRate)}</span>
      <span className="num">{fmtR(s.avgR)}</span>
      <span className={'num ' + (s.totalR > 0 ? 'pos' : s.totalR < 0 ? 'neg' : '')}>{fmtR(s.totalR, 1)}</span>
      <span className={'num ' + (s.totalUsd > 0 ? 'pos' : s.totalUsd < 0 ? 'neg' : '')}>{usd(s.totalUsd)}</span>
    </div>
  )
  const breaks = Object.entries(st.breakCounts).sort((a, b) => b[1] - a[1])
  return (
    <>
      <section className="glass panel" style={{ padding: 22, gap: 4, overflowX: 'auto' }}>
        <div style={{ minWidth: 520 }}>
          <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '0 2px 6px', fontSize: 12 }} className="faint">
            <span>Closed trades</span><span>Trades</span><span>Win rate</span><span>Avg R</span><span>Total R</span><span>Total $</span>
          </div>
          {row('Valid', st.valid)}{row('Rule break', st.broken)}{row('All', st.all)}
        </div>
        <span className="faint" style={{ fontSize: 12, marginTop: 6 }}>At 2R, break even is about {Math.round(BREAKEVEN_WR * 100)}% wins after costs. The plan is judged on valid trades only.</span>
      </section>
      <div className="grid g4 m2">
        <Tile k="Rule following" v={st.ruleRate === null ? '—' : pct(st.ruleRate)} sub={st.last10RuleRate === null ? 'goal 100%' : `last 10: ${pct(st.last10RuleRate)}`} />
        <Tile k="Losing streak" v={st.currentLossStreak} sub={`longest ${st.maxLossStreak}`} />
        <Tile k="Max drawdown" v={st.maxDD ? '−' + st.maxDD.toFixed(1) + 'R' : '0R'} sub="peak to trough" />
        <Tile k="Skipped A+" v={st.skipped.count} sub={st.skipped.known.trades ? `${st.skipped.known.trades} known: ${fmtR(st.skipped.known.totalR, 1)}` : 'setups you passed on'} />
      </div>
      <section className="glass panel" style={{ padding: 22, gap: 10 }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}><h2 style={{ fontSize: 17, fontWeight: 600, flex: 1 }}>Cumulative R, all closed trades</h2><span className="faint" style={{ fontSize: 12 }}>dots are rule breaks</span></div>
        <RCurve points={st.curve} />
      </section>
      {breaks.length > 0 && (
        <section className="glass panel" style={{ padding: 22, gap: 4 }}>
          <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 4 }}>Rules broken</h2>
          {breaks.map(([k, v]) => <div key={k} className="row" style={{ borderTop: '1px solid var(--line)', padding: '9px 0', fontSize: 14 }}><span style={{ flex: 1 }}>{RULE_NAMES[k] || k}</span><span className="num neg">{v}</span></div>)}
        </section>
      )}
      <div className="grid g2">
        <SplitTable title="Valid trades by sweep tag" rows={st.bySweep} />
        <SplitTable title="Valid trades by hour" rows={st.byTime} />
        <SplitTable title="Valid trades by leg size" rows={st.byLeg} />
        <SplitTable title="Valid trades, long vs short" rows={st.bySide} />
      </div>
    </>
  )
}

// ── Review: milestones by code, then a Claude note on demand ─────────────
const REVIEW_KEY = 'ltj_asia_plan_review'
function Review({ st }) {
  const ms = milestones(st)
  const [q, setQ] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [out, setOut] = React.useState(() => read(REVIEW_KEY, null))
  const [err, setErr] = React.useState('')
  const ask = async () => {
    setBusy(true); setErr('')
    try {
      const { data } = await supabase.auth.getSession()
      const r = await fetch('/api/asia-review', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data?.session?.access_token || ''}` }, body: JSON.stringify({ question: q }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'The review could not be written right now.')
      const v = { text: j.text, at: j.at || new Date().toISOString(), trades: j.trades || 0, question: q }
      setOut(v); write(REVIEW_KEY, v); setQ('')
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  const tone = (k) => (k === 'stop' ? { boxShadow: 'inset 0 0 0 1px var(--neg)' } : k === 'edge' ? { boxShadow: 'inset 0 0 0 1px var(--pos)' } : undefined)
  return (
    <>
      {!ms.items.length && (
        <section className="glass panel" style={{ padding: 20, gap: 4 }}>
          <span className="eyebrow">Reviews</span>
          <span style={{ fontWeight: 600, fontSize: 16 }}>No review yet.</span>
          <span className="muted" style={{ fontSize: 13.5 }}>The first one comes at 10 closed trades: rule following. Then 20 and 40 valid trades for the results.</span>
        </section>
      )}
      {ms.items.map((m) => (
        <section key={m.at} className="glass panel" style={{ padding: 20, gap: 4, ...tone(m.kind) }}>
          <span className="eyebrow">{m.at} trade review</span>
          <span style={{ fontWeight: 600, fontSize: 16 }}>{m.title}</span>
          <span className={m.kind === 'stop' ? 'neg' : 'muted'} style={{ fontSize: 13.5 }}>{m.body}</span>
        </section>
      ))}
      {ms.next && <span className="faint" style={{ fontSize: 13 }}>{ms.next}. The 20 and 40 trade reviews count valid trades only.</span>}
      <section className="glass panel" style={{ padding: 22, gap: 12 }}>
        <div className="row" style={{ gap: 10 }}><Sparkles size={17} /><h2 style={{ fontSize: 17, fontWeight: 600 }}>Coach review</h2></div>
        <span className="muted" style={{ fontSize: 13 }}>Written by Claude from your logged trades and the numbers above. It only uses what you logged.</span>
        <label className="field"><span>Ask something (optional)</span><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Am I taking worse trades after a loss?" /></label>
        <div className="row"><button type="button" className="btn btn-primary" disabled={busy} onClick={ask}><Sparkles size={14} /> {busy ? 'Reviewing…' : 'Review my trades'}</button></div>
        {err && <span className="neg" style={{ fontSize: 13 }}>{err}</span>}
        {out && out.text && (
          <div className="col" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <span className="faint" style={{ fontSize: 12 }}>{new Date(out.at).toLocaleString()} · {out.trades} closed trades{out.question ? ` · ${out.question}` : ''}</span>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 14.5, lineHeight: 1.6 }}>{out.text}</div>
          </div>
        )}
      </section>
    </>
  )
}

const PLAN_RULES = [
  ['Clock', '6:00 PM reopen: no trading. 7:45 PM prep. 8:00 PM to 12:00 AM trading window, no new trades after. 1:30 AM: an open trade below +1R, consider closing it. 2:00 AM: flat before London. Skip nights with major news in the window or thin holiday markets.'],
  ['Prep', 'NY session high and low, PDH and PDL, 6:00 PM open, pre Asia range (6:00 to 8:00 PM), 1H and 4H FVGs within about 100 pts. One line narrative: premium or discount, nearest liquidity above and below. Note the 5 min ATR: the minimum leg is 3 × ATR, about 33 pts.'],
  ['1 Leg', 'A 5 min swing of at least 3 × ATR that formed after 6:00 PM.'],
  ['2 OTE', 'Price pulls back into 0.705 to 0.79 of that leg.'],
  ['3 Entry', 'A 5 min FVG made by the pullback, pointing against your trade, is closed through by a 5 min candle in your direction. Entry is that close.'],
  ['4 Stop', '2 ticks beyond the extreme made since price touched 0.705. Over 20 pts: no trade.'],
  ['5 Room', 'The 2R target is not beyond an obvious opposing level: pre Asia high or low, Asia high or low, PDH or PDL.'],
  ['Target', '2R. Typical trade: stop 12 to 18 pts, target 25 to 35 pts. Tag whether the leg started with a sweep of the pre Asia or NY high or low.'],
  ['Never', 'Blind limits at 0.705. 1 min IFVG entries. Trades after 12:00 AM or holding past 2:00 AM. Moving a stop further away. Break even moves.'],
  ['Risk', '$200 a trade. Contracts = floor(200 / (stop × 2 + 2.5)). Max 2 trades a night. Stop for the night after 2 losses or minus $400. Weekly stop minus $1,000, then no trading until next week.'],
  ['Streaks', 'In 40 trades the longest losing run is usually 6 to 7, sometimes 10 or 11. Normal. No rule changes mid sample.'],
  ['Reviews', 'Every 10 trades: rule following; below 100% means discipline first. 20 trades: under 25% wins, stop and review. 40 trades: 38% or more with average R above 0, the selection adds an edge; 30% to 38%, keep collecting; under 30%, stop trading Asia and review.'],
]

export default function AsiaPlan() {
  const { notify } = useStore()
  const clock = useClock()
  const [rows, setRows] = React.useState([])
  const [state, setState] = React.useState('loading')
  const [errMsg, setErrMsg] = React.useState('')
  const [tab, setTab] = React.useState('Tonight')
  const [draft, setDraftState] = React.useState(null)
  const [opens, setOpens] = React.useState(0)
  const setDraft = React.useCallback((d) => { if (d) setOpens((k) => k + 1); setDraftState(d) }, [])
  const [confirmId, setConfirmId] = React.useState(null)

  React.useEffect(() => {
    let live = true
    supabase.from(TABLE).select('*').order('night', { ascending: true }).then(({ data, error }) => {
      if (!live) return
      if (error) { setState(missingTable(error) ? 'missing' : 'error'); setErrMsg(error.message); return }
      setRows(data || []); setState('ready')
    })
    return () => { live = false }
  }, [])

  const st = React.useMemo(() => planStats(rows), [rows])
  const onSaved = (row, wasEdit) => { setRows((cur) => (wasEdit ? cur.map((r) => (r.id === row.id ? row : r)) : [...cur, row])); setDraft(null) }
  const remove = async (id) => {
    if (confirmId !== id) { setConfirmId(id); setTimeout(() => setConfirmId((c) => (c === id ? null : c)), 4000); return }
    const { error } = await supabase.from(TABLE).delete().eq('id', id)
    if (error) return notify(error.message, 'err')
    setRows((cur) => cur.filter((r) => r.id !== id)); setConfirmId(null); notify('Deleted')
  }
  const newTrade = () => setDraft({ ...blank(clock.night), atr: read(`ltj_asia_plan_prep_${clock.night}`, PREP_BLANK).atr || '', narrative: read(`ltj_asia_plan_prep_${clock.night}`, PREP_BLANK).narrative || '' })
  const newSkip = () => setDraft(blank(clock.night, 'skipped'))
  const data = state === 'ready' && tab !== 'Old model' && tab !== 'Plan'

  return (
    <AppShell route="backtest" word="ASIA" title="Asia plan">
      <div className="wrap col" style={{ gap: 18, paddingBottom: 60 }}>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <span className="muted" style={{ flex: 1, minWidth: 220, fontSize: 13 }}>Asia Plan v1 · MNQ · 5 min IFVG at the OTE, 2R. Only visible to you.</span>
          <Seg options={['Tonight', 'Trades', 'Stats', 'Review', 'Plan', 'Old model']} value={tab} onChange={setTab} label="Section" />
        </div>
        {state === 'loading' && tab !== 'Old model' && tab !== 'Plan' && <span className="muted">Loading…</span>}
        {state === 'missing' && tab !== 'Old model' && tab !== 'Plan' && <Empty title="One setup step left." body="The asia_plan_trades table isn't in the database yet. Run supabase/migrations/20261205120000_asia_plan_trades.sql in the Supabase SQL editor, then reload." />}
        {state === 'error' && tab !== 'Old model' && tab !== 'Plan' && <Empty title="Couldn't load your trades." body={errMsg} />}
        {data && (
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={newTrade}><Plus size={15} /> Check a trade</button>
            <button type="button" className="btn btn-ghost" onClick={newSkip}>Log a skipped A+</button>
            <span className="faint" style={{ fontSize: 12.5, alignSelf: 'center' }}>{st.all.trades} closed · {st.valid.trades} valid · {st.broken.trades} rule breaks{st.open ? ` · ${st.open} open` : ''}</span>
          </div>
        )}
        {data && tab === 'Tonight' && <Tonight stats={st} clock={clock} onLog={newTrade} />}
        {data && tab === 'Trades' && <TradeList rows={st.rows} onEdit={setDraft} onDelete={remove} confirmId={confirmId} />}
        {data && tab === 'Stats' && <StatsView st={st} />}
        {data && tab === 'Review' && <Review st={st} />}
        {tab === 'Plan' && (
          <section className="glass panel" style={{ padding: 24, gap: 4 }}>
            <h2 style={{ fontSize: 19, fontWeight: 600, marginBottom: 8 }}>The plan, {PLAN_VERSION}</h2>
            {PLAN_RULES.map(([k, v]) => (
              <div key={k} style={{ display: 'grid', gridTemplateColumns: '84px minmax(0,1fr)', gap: 12, padding: '10px 0', borderTop: '1px solid var(--line)', fontSize: 13.5, lineHeight: 1.55 }}>
                <span className="faint">{k}</span><span>{v}</span>
              </div>
            ))}
          </section>
        )}
        {tab === 'Old model' && <Backtest embedded />}
      </div>
      {draft && <TradeForm key={opens} draft={draft} rows={rows} onClose={() => setDraft(null)} onSaved={onSaved} />}
    </AppShell>
  )
}
