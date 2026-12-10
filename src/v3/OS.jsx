// LIMITLESS OS, Phase 1: the owner's private command center. Prop firm accounts with full history,
// evaluation spending, payouts, money in and out, balances, the first payout and exports.
// Owner only: routed only for the owner account (index.jsx) and every table is locked to the owner
// by row level security, with an audit copy of every change (migration 20261210120000).
// All numbers come from osMath.js, with the formula shown under each one.
import React from 'react'
import { Plus, Pencil, Trash2, ChevronDown, ChevronUp, Download, RefreshCcw, Info } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useStore } from './store.jsx'
import { Seg, Modal, CloseBtn } from './ui.jsx'
import { todayISO, dayLabel, pct } from './data.js'
import AppShell, { Empty } from './Shell.jsx'
import {
  STATUSES, EVAL_STATUSES, FUNDED_STATUSES, DEAD_STATUSES, COST_KINDS, PAYOUT_STATUSES, MONEY_STATUSES, IN_CATEGORIES, OUT_CATEGORIES,
  BALANCE_ACCOUNTS, FAILURE_CATEGORIES, ALLOCATION_KEYS, WORTH, RECURRING, label, convert, propSummary, moneySummary, spendingSummary, firstPayout, accountProgress, toCSV,
} from './osMath.js'

const TABLES = ['os_prop_accounts', 'os_account_events', 'os_prop_costs', 'os_payouts', 'os_money', 'os_balances']
const KEY = { os_prop_accounts: 'accounts', os_account_events: 'events', os_prop_costs: 'costs', os_payouts: 'payouts', os_money: 'money', os_balances: 'balances' }
const DEFAULT_SETTINGS = { base_currency: 'AWG', usd_to_awg: 1.79, allocations: {}, payout_goal_gross: 2000, payout_share: 1570, reinvest_plan: 500 }
const missingTable = (e) => e && (e.code === '42P01' || e.code === 'PGRST205' || /os_[a-z_]+/.test(e.message || '') && /does not exist|schema cache/.test(e.message || ''))
const num = (s) => { const v = Number(String(s ?? '').replace(/[,\s]/g, '')); return s === '' || s === null || s === undefined || Number.isNaN(v) ? null : v }
const fmt = (v, cur = 'USD', cents = false) => {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })
  return (v < 0 ? '−' : '') + (cur === 'AWG' ? 'Afl. ' : '$') + s
}
const tone = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '')
const ymNow = () => todayISO().slice(0, 7)
const monthName = (ym) => new Date(ym + '-15T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

// ── Data ────────────────────────────────────────────────────────────────
function useOsData() {
  const [d, setD] = React.useState({ state: 'loading', settings: DEFAULT_SETTINGS, accounts: [], events: [], costs: [], payouts: [], money: [], balances: [] })
  const load = React.useCallback(async () => {
    const res = await Promise.all([supabase.from('os_settings').select('*').maybeSingle(), ...TABLES.map((t) => supabase.from(t).select('*'))])
    const err = res.find((r) => r.error)
    if (err) return setD((s) => ({ ...s, state: missingTable(err.error) ? 'missing' : 'error', error: err.error.message }))
    const next = { state: 'ready', settings: { ...DEFAULT_SETTINGS, ...(res[0].data || {}) }, hasSettings: !!res[0].data }
    TABLES.forEach((t, i) => { next[KEY[t]] = res[i + 1].data || [] })
    setD(next)
  }, [])
  React.useEffect(() => { load() }, [load])
  return [d, load]
}

// ── Small pieces ────────────────────────────────────────────────────────
function Stat({ k, v, sub, how, t }) {
  const [open, setOpen] = React.useState(false)
  return (
    <div className="glass col" style={{ padding: '16px 18px', gap: 4, minWidth: 0 }}>
      <span className="row" style={{ gap: 6 }}>
        <span className="eyebrow" style={{ flex: 1 }}>{k}</span>
        {how && <button type="button" aria-label={`How ${k} is counted`} aria-expanded={open} onClick={() => setOpen(!open)} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', opacity: 0.5, cursor: 'pointer', minHeight: 20 }}><Info size={13} /></button>}
      </span>
      <span className={'big num ' + (t || '')} style={{ fontSize: 21, fontWeight: 600 }}>{v}</span>
      {sub && <span className="faint" style={{ fontSize: 12 }}>{sub}</span>}
      {open && <span className="muted" style={{ fontSize: 12, lineHeight: 1.5, borderTop: '1px solid var(--line)', paddingTop: 6, marginTop: 2 }}>{how}</span>}
    </div>
  )
}

function Bar({ value, label: lab }) {
  const p = value === null || value === undefined ? 0 : Math.max(0, Math.min(1, value))
  return (
    <div className="col" style={{ gap: 6 }}>
      <div style={{ height: 8, borderRadius: 99, background: 'color-mix(in srgb, var(--fg) 10%, transparent)', overflow: 'hidden' }} role="progressbar" aria-valuenow={Math.round(p * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={lab}>
        <div style={{ width: `${p * 100}%`, height: '100%', background: 'var(--fg)', borderRadius: 99 }} />
      </div>
    </div>
  )
}

const H2 = ({ children, right }) => (
  <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
    <h2 style={{ fontSize: 17, fontWeight: 600, flex: 1 }}>{children}</h2>{right}
  </div>
)

function Rows({ head, rows, empty, cols }) {
  if (!rows.length) return <span className="muted" style={{ fontSize: 13 }}>{empty}</span>
  const grid = { display: 'grid', gridTemplateColumns: cols, gap: 10, alignItems: 'center' }
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 560 }}>
        <div className="faint" style={{ ...grid, fontSize: 12, padding: '0 2px 6px' }}>{head.map((h, i) => <span key={i}>{h}</span>)}</div>
        {rows.map((r, i) => <div key={i} style={{ ...grid, padding: '9px 2px', borderTop: '1px solid var(--line)', fontSize: 13.5 }}>{r.map((c, j) => <span key={j} style={{ minWidth: 0 }}>{c}</span>)}</div>)}
      </div>
    </div>
  )
}

// A form from a list of fields. Required fields are checked before saving.
function FormModal({ title, sub, fields, initial, onClose, onSave, onDelete }) {
  const [f, setF] = React.useState(initial)
  const [busy, setBusy] = React.useState(false)
  const [err, setErr] = React.useState('')
  const [sure, setSure] = React.useState(false)
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e && e.target ? e.target.value : e }))
  const shown = fields.filter((x) => !x.show || x.show(f))
  // A select whose value is not one of its options (e.g. after switching in to out) counts as empty
  const val = (x) => (x.type === 'select' && f[x.k] && !x.options.some((o) => o[0] === f[x.k]) ? '' : f[x.k] ?? '')
  const save = async () => {
    const miss = shown.filter((x) => (x.required || (x.requiredIf && x.requiredIf(f))) && val(x) === '').map((x) => x.label)
    if (miss.length) return setErr(`Add: ${miss.join(', ')}.`)
    const row = {}
    for (const x of shown) row[x.k] = val(x) === '' ? null : x.type === 'num' ? num(f[x.k]) : x.type === 'int' ? (num(f[x.k]) === null ? null : Math.round(num(f[x.k]))) : (f[x.k] === '' ? null : f[x.k])
    for (const x of fields) if (!shown.includes(x) && x.clearWhenHidden) row[x.k] = null
    setBusy(true); setErr('')
    const e = await onSave(row)
    setBusy(false)
    if (e) setErr(e)
  }
  return (
    <Modal open onClose={onClose} label={title} maxWidth={720}>
      <div className="col" style={{ gap: 16 }}>
        <div className="row" style={{ gap: 12 }}>
          <div className="col" style={{ flex: 1, gap: 2 }}>
            <h2 style={{ fontSize: 22, fontWeight: 600 }}>{title}</h2>
            {sub && <span className="muted" style={{ fontSize: 13 }}>{sub}</span>}
          </div>
          <CloseBtn onClick={onClose} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, alignItems: 'end' }}>
          {shown.map((x, xi) => {
            const wide = x.type === 'textarea' || x.wide
            const v = val(x)
            const lab = <span>{x.label}{x.required || (x.requiredIf && x.requiredIf(f)) ? '' : <span className="faint"> ({x.optionalNote || 'optional'})</span>}</span>
            if (x.type === 'select') return (
              <label key={x.k + xi} className="field" style={wide ? { gridColumn: '1 / -1' } : undefined}>{lab}
                <select className="input" value={v} onChange={set(x.k)}>
                  {(!x.required || v === '') && <option value="">{x.required ? 'Pick one' : '—'}</option>}
                  {x.options.map(([o, l]) => <option key={o} value={o}>{l}</option>)}
                </select>
              </label>
            )
            if (x.type === 'textarea') return <label key={x.k} className="field" style={{ gridColumn: '1 / -1' }}>{lab}<textarea className="input" rows={3} value={v} onChange={set(x.k)} style={{ resize: 'vertical', paddingTop: 12 }} /></label>
            return (
              <label key={x.k} className="field" style={wide ? { gridColumn: '1 / -1' } : undefined}>{lab}
                <input className={'input' + (x.type === 'num' || x.type === 'int' || x.type === 'date' ? ' num' : '')} type={x.type === 'date' ? 'date' : 'text'}
                  inputMode={x.type === 'num' ? 'decimal' : x.type === 'int' ? 'numeric' : undefined} placeholder={x.placeholder} value={v} onChange={set(x.k)} />
              </label>
            )
          })}
        </div>
        {err && <span className="neg" style={{ fontSize: 13 }}>{err}</span>}
        <div className="row" style={{ gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {onDelete && (
            <button type="button" className="btn btn-ghost" style={{ marginRight: 'auto', color: sure ? 'var(--neg)' : undefined }}
              onClick={async () => { if (!sure) { setSure(true); return } setBusy(true); const e = await onDelete(); setBusy(false); if (e) setErr(e) }}>
              {sure ? 'Tap again to delete' : 'Delete'}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </Modal>
  )
}

const str = (v) => (v === null || v === undefined ? '' : String(v))
const fromRow = (fields, row, defaults = {}) => Object.fromEntries(fields.map((x) => [x.k, row ? str(row[x.k]) : str(defaults[x.k])]))

// ── Field lists ─────────────────────────────────────────────────────────
const ACCOUNT_FIELDS = [
  { k: 'firm', label: 'Prop firm', type: 'text', required: true, placeholder: 'e.g. Apex' },
  { k: 'label', label: 'Name or internal ID', type: 'text', placeholder: 'e.g. Apex 50K #3 (no full account number)' },
  { k: 'size', label: 'Account size ($)', type: 'num', required: true },
  { k: 'phases', label: 'Evaluation phases', type: 'select', required: true, options: [['1', 'One phase'], ['2', 'Two phases']] },
  { k: 'status', label: 'Status', type: 'select', required: true, options: STATUSES },
  { k: 'purchased_on', label: 'Purchased on', type: 'date', required: true },
  { k: 'activated_on', label: 'Activated on', type: 'date' },
  { k: 'start_balance', label: 'Starting balance ($)', type: 'num' },
  { k: 'balance', label: 'Current balance ($)', type: 'num' },
  { k: 'equity', label: 'Current equity ($)', type: 'num' },
  { k: 'profit_target', label: 'Profit target ($)', type: 'num' },
  { k: 'daily_dd', label: 'Daily drawdown ($)', type: 'num' },
  { k: 'max_dd', label: 'Max drawdown ($)', type: 'num' },
  { k: 'dd_type', label: 'Drawdown type', type: 'select', options: [['static', 'Static'], ['trailing', 'Trailing'], ['eod_trailing', 'End of day trailing']] },
  { k: 'dd_floor', label: 'Current drawdown floor ($)', type: 'num', placeholder: 'from the firm dashboard' },
  { k: 'min_days', label: 'Minimum trading days', type: 'int' },
  { k: 'days_traded', label: 'Days traded so far', type: 'int' },
  { k: 'payout_eligible_on', label: 'Payout eligible on', type: 'date' },
  { k: 'consistency_rule', label: 'Consistency rule', type: 'text', wide: true, placeholder: 'e.g. best day under 30% of total profit' },
  { k: 'payout_rules', label: 'Payout rules', type: 'text', wide: true },
  { k: 'failure_category', label: 'What caused the failure', type: 'select', required: true, options: FAILURE_CATEGORIES, show: (f) => DEAD_STATUSES.has(f.status), clearWhenHidden: true },
  { k: 'failure_cause', label: 'Strategy or execution', type: 'select', required: true, options: [['execution', 'Execution'], ['strategy', 'Strategy'], ['unclear', 'Not clear yet']], show: (f) => DEAD_STATUSES.has(f.status), clearWhenHidden: true },
  { k: 'closed_on', label: 'Failed on', type: 'date', required: true, show: (f) => DEAD_STATUSES.has(f.status) },
  { k: 'failure_note', label: 'What happened, honestly', type: 'textarea', required: true, show: (f) => DEAD_STATUSES.has(f.status), clearWhenHidden: true },
  { k: 'notes', label: 'Notes', type: 'textarea' },
]
const COST_FIELDS = (accounts) => [
  { k: 'paid_on', label: 'Paid on', type: 'date', required: true },
  { k: 'firm', label: 'Prop firm', type: 'text', required: true },
  { k: 'kind', label: 'What for', type: 'select', required: true, options: COST_KINDS },
  { k: 'amount', label: 'Amount paid', type: 'num', required: true },
  { k: 'currency', label: 'Currency', type: 'select', required: true, options: [['USD', 'US$'], ['AWG', 'Afl.']] },
  { k: 'account_size', label: 'Account size ($)', type: 'num' },
  { k: 'account_id', label: 'Account', type: 'select', options: accounts.map((a) => [a.id, `${a.firm} ${a.label || ''} ${a.size ? '$' + Number(a.size).toLocaleString('en-US') : ''}`.trim()]) },
  { k: 'list_price', label: 'List price before discount', type: 'num' },
  { k: 'discount_code', label: 'Discount code', type: 'text' },
  { k: 'payment_method', label: 'Payment method', type: 'text', placeholder: 'e.g. Visa (never the card number)' },
  { k: 'note', label: 'Note', type: 'textarea' },
]
const PAYOUT_FIELDS = (accounts) => [
  { k: 'firm', label: 'Prop firm', type: 'text', required: true },
  { k: 'account_id', label: 'Account', type: 'select', options: accounts.map((a) => [a.id, `${a.firm} ${a.label || ''}`.trim()]) },
  { k: 'status', label: 'Status', type: 'select', required: true, options: PAYOUT_STATUSES },
  { k: 'requested_on', label: 'Requested on', type: 'date' },
  { k: 'gross', label: 'Gross requested ($)', type: 'num' },
  { k: 'split_pct', label: 'Your split (%)', type: 'num', placeholder: '90' },
  { k: 'fees', label: 'Fees ($)', type: 'num' },
  { k: 'received_on', label: 'Arrived in your bank on', type: 'date', required: true, show: (f) => f.status === 'received' },
  { k: 'received_amount', label: 'Amount that arrived', type: 'num', required: true, show: (f) => f.status === 'received' },
  { k: 'currency', label: 'Currency', type: 'select', required: true, options: [['USD', 'US$'], ['AWG', 'Afl.']] },
  { k: 'note', label: 'Note', type: 'textarea' },
]
const MONEY_FIELDS = [
  { k: 'flow', label: 'Money in or out', type: 'select', required: true, options: [['in', 'In'], ['out', 'Out']] },
  { k: 'category', label: 'Category', type: 'select', required: true, options: IN_CATEGORIES, show: (f) => f.flow !== 'out' },
  { k: 'category', label: 'Category', type: 'select', required: true, options: OUT_CATEGORIES, show: (f) => f.flow === 'out' },
  { k: 'amount', label: 'Amount', type: 'num', requiredIf: (f) => f.status === 'received' || f.status === 'partial', optionalNote: 'leave empty until you know it' },
  { k: 'currency', label: 'Currency', type: 'select', required: true, options: [['AWG', 'Afl.'], ['USD', 'US$']] },
  { k: 'status', label: 'Status', type: 'select', required: true, options: MONEY_STATUSES },
  { k: 'worth', label: 'Worth it?', type: 'select', options: WORTH, show: (f) => f.flow === 'out', clearWhenHidden: true },
  { k: 'recurring', label: 'Repeats', type: 'select', options: RECURRING, show: (f) => f.flow === 'out', clearWhenHidden: true },
  { k: 'paid_amount', label: 'Amount paid so far', type: 'num', required: true, show: (f) => f.status === 'partial' },
  { k: 'settled_on', label: 'Paid or received on', type: 'date', required: true, show: (f) => f.status === 'received' || f.status === 'partial' },
  { k: 'due_on', label: 'Due on', type: 'date' },
  { k: 'counterparty', label: 'Who', type: 'text' },
  { k: 'project', label: 'Project', type: 'text' },
  { k: 'note', label: 'Note', type: 'textarea' },
]
const BALANCE_FIELDS = [
  { k: 'account', label: 'Which balance', type: 'select', required: true, options: BALANCE_ACCOUNTS },
  { k: 'amount', label: 'Amount right now', type: 'num', required: true },
  { k: 'currency', label: 'Currency', type: 'select', required: true, options: [['AWG', 'Afl.'], ['USD', 'US$']] },
  { k: 'as_of', label: 'As of', type: 'date', required: true },
  { k: 'note', label: 'Note', type: 'text' },
]

// ── Overview ────────────────────────────────────────────────────────────
function Overview({ d, cur, go }) {
  const p = propSummary(d)
  const m = moneySummary(d, ymNow(), cur)
  const fp = firstPayout(d)
  const sp = spendingSummary(d, ymNow(), cur)
  const usdTo = (v) => convert(v, 'USD', cur, d.settings.usd_to_awg)
  const empty = !d.accounts.length && !d.costs.length && !d.money.length && !d.balances.length
  return (
    <>
      {empty && (
        <section className="glass panel" style={{ padding: 20, gap: 6 }}>
          <span style={{ fontWeight: 600, fontSize: 16 }}>Nothing entered yet.</span>
          <span className="muted" style={{ fontSize: 13.5 }}>Start with your balances in Money, then your prop accounts and what you paid for them. Every number here comes only from what you enter.</span>
        </section>
      )}
      <H2 right={<button type="button" className="btn btn-ghost btn-sm" onClick={() => go('Accounts')}>Accounts</button>}>Trading</H2>
      <div className="grid g4 m2">
        <Stat k="Active evaluations" v={p.activeEvaluations} sub={`${p.accounts} accounts bought in total`} how="Accounts with status Active evaluation, Phase 1 passed or Phase 2 passed." />
        <Stat k="Funded accounts" v={p.funded} sub={`${p.passed} passed · ${p.failed} failed or breached`} how="Funded, Payout eligible, Payout requested or Payout received right now. Passed counts every account that ever reached funded (or its last phase), from its history." />
        <Stat k="Spent on prop firms" v={fmt(usdTo(p.spent), cur)} sub={`${p.evaluationsBought} evaluations · ${fmt(usdTo(p.spentBy.reset), cur)} resets`} how="Sum of every purchase, reset and fee in Spending, as paid." />
        <Stat k="Payouts received" v={fmt(usdTo(p.paidIn), cur)} sub={p.requestedGross ? `${fmt(usdTo(p.requestedGross), cur)} requested, not counted yet` : 'money that reached your bank'} how="Sum of Amount that arrived on payouts marked Received. Requested and approved payouts are not counted." />
        <Stat k="Net prop cash flow" v={fmt(usdTo(p.net), cur)} t={tone(p.net)} sub="received minus spent" how="Payouts received minus everything spent on prop firms. Account profit is not included: it is not your money until it is paid out." />
        <Stat k="Pass rate" v={p.passRate === null ? '—' : pct(p.passRate)} sub={p.decided ? `${p.passed} of ${p.decided} decided accounts` : 'no account decided yet'} how="Accounts that passed divided by accounts that passed or failed before passing. Open evaluations are left out." />
        <Stat k="First payout" v={fp.done ? 'Received' : fp.funded ? fmt(usdTo(fp.funded.remaining), cur) + ' to go' : 'No funded account'} sub={fp.done ? `${fmt(usdTo(fp.received.amount), cur)} on ${dayLabel(fp.received.on, true)}` : `goal ${fmt(usdTo(fp.goal), cur)} gross`} how="Goal minus the profit on your best funded account (balance minus starting balance). An evaluation pass is never counted as a payout." />
        <Stat k="Lost on failed accounts" v={fmt(usdTo(p.lostOnFailed), cur)} sub="spent on accounts that failed before passing" how="Sum of costs linked to accounts that failed or breached before ever passing." />
      </div>

      <H2 right={<button type="button" className="btn btn-ghost btn-sm" onClick={() => go('Money')}>Money</button>}>Money</H2>
      <div className="grid g4 m2">
        <Stat k="Available cash" v={fmt(m.cash, cur)} sub={m.asOf.cash ? `as of ${dayLabel(m.asOf.cash, true)}` : 'add a balance in Money'} how="Your latest Available cash balance. Expected money is never added." />
        <Stat k="Savings" v={fmt(m.savings, cur)} sub={m.asOf.savings ? `as of ${dayLabel(m.asOf.savings, true)}` : 'add a balance in Money'} how="Your latest Savings balance." />
        <Stat k="Expected in" v={fmt(m.expectedIn, cur)} sub="not cash yet" how="Money in marked Expected, Invoiced, Overdue, or the unpaid part of Partially paid." />
        <Stat k="Planned out" v={fmt(m.plannedOut, cur)} sub={m.overdue ? `${m.overdue} overdue` : 'not paid yet'} how="Money out marked Expected, Invoiced, Overdue, or the unpaid part of Partially paid." />
        <Stat k={`Income, ${monthName(ymNow())}`} v={fmt(m.month.income, cur)} sub="received this month" how="Money in received or partly received this month, plus payouts that arrived this month." />
        <Stat k={`Expenses, ${monthName(ymNow())}`} v={fmt(m.month.expenses, cur)} sub="paid this month" how="Money out paid this month, plus prop firm costs paid this month." />
        <Stat k="Wasted this month" v={fmt(sp.waste, cur)} t={sp.waste > 0 ? 'neg' : ''} sub={sp.untagged ? `${sp.untagged} payments not rated yet` : `${fmt(sp.subsMonthly, cur)} a month in subscriptions`} how="Money out paid this month that you rated Waste. Rate each payment Essential, Useful or Waste when you add it." />
        <Stat k="Trading budget left" v={m.allocTotal ? fmt(m.tradingLeft, cur) : '—'} t={tone(m.tradingLeft)} sub={m.allocTotal ? `${fmt(m.tradingBudget, cur)} budget this month` : 'set your allocation in Money'} how="This month's received income × your Trading budget %, minus prop firm and platform costs paid this month." />
      </div>

      <H2>Discipline and personal</H2>
      <section className="glass panel" style={{ padding: 18, gap: 4 }}>
        <span className="muted" style={{ fontSize: 13.5 }}>Rule adherence, missed setups, execution grades, routine and faith check ins come in Phases 2 and 5. Until then they show nothing rather than a made up score. The Asia Plan page already tracks rule following for Asia trades.</span>
      </section>
    </>
  )
}

// ── Accounts ────────────────────────────────────────────────────────────
function Accounts({ d, edit, addAccount }) {
  const [open, setOpen] = React.useState(null)
  const groups = [
    ['Funded', d.accounts.filter((a) => FUNDED_STATUSES.has(a.status))],
    ['In evaluation', d.accounts.filter((a) => EVAL_STATUSES.has(a.status))],
    ['Failed, breached or inactive', d.accounts.filter((a) => DEAD_STATUSES.has(a.status) || a.status === 'inactive')],
  ]
  if (!d.accounts.length) return <Empty title="No prop firm accounts yet." body="Add every account you bought, including the ones that already failed. History is kept, never overwritten." />
  return (
    <>
      {groups.map(([title, list]) => list.length > 0 && (
        <section key={title} className="col" style={{ gap: 10 }}>
          <span className="eyebrow">{title} · {list.length}</span>
          {[...list].sort((a, b) => String(b.purchased_on || '').localeCompare(String(a.purchased_on || ''))).map((a) => {
            const pr = accountProgress(a)
            const spent = d.costs.filter((c) => c.account_id === a.id).reduce((s, c) => s + (num(c.amount) || 0), 0)
            const paid = d.payouts.filter((x) => x.account_id === a.id && x.status === 'received').reduce((s, x) => s + (num(x.received_amount) || 0), 0)
            const hist = d.events.filter((e) => e.account_id === a.id).sort((x, y) => String(y.at).localeCompare(String(x.at)))
            return (
              <section key={a.id} className="glass panel" style={{ padding: 18, gap: 10 }}>
                <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className="col" style={{ flex: 1, minWidth: 180 }}>
                    <span style={{ fontWeight: 600, fontSize: 16 }}>{a.firm}{a.label ? ` · ${a.label}` : ''}</span>
                    <span className="faint" style={{ fontSize: 12.5 }}>{a.size ? '$' + Number(a.size).toLocaleString('en-US') : '—'} · bought {a.purchased_on ? dayLabel(a.purchased_on, true) : '—'} · spent {fmt(spent)}{paid ? ` · paid out ${fmt(paid)}` : ''}</span>
                  </span>
                  <span className={FUNDED_STATUSES.has(a.status) ? 'tag tag-solid' : 'tag tag-soft'}>{label(STATUSES, a.status)}</span>
                  <button type="button" className="icon-btn well" aria-label="Edit account" onClick={() => edit(a)}><Pencil size={14} /></button>
                </div>
                {!DEAD_STATUSES.has(a.status) && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
                    <span className="col" style={{ gap: 6 }}><span className="faint" style={{ fontSize: 12 }}>Profit {a.profit_target ? `of ${fmt(num(a.profit_target))} target` : ''}</span><span className={'num ' + tone(pr.profit)} style={{ fontWeight: 600 }}>{fmt(pr.profit)}</span>{pr.targetPct !== null && <Bar value={pr.targetPct} label="Progress to target" />}</span>
                    <span className="col" style={{ gap: 4 }}><span className="faint" style={{ fontSize: 12 }}>Room above drawdown</span><span className="num" style={{ fontWeight: 600 }}>{fmt(pr.room)}</span><span className="faint" style={{ fontSize: 11.5 }}>{pr.floor !== null ? `floor ${fmt(pr.floor)}` : 'add max drawdown or the floor'}</span></span>
                    <span className="col" style={{ gap: 4 }}><span className="faint" style={{ fontSize: 12 }}>Trading days</span><span className="num" style={{ fontWeight: 600 }}>{a.days_traded ?? '—'}{a.min_days ? ` / ${a.min_days}` : ''}</span></span>
                    {FUNDED_STATUSES.has(a.status) && <span className="col" style={{ gap: 4 }}><span className="faint" style={{ fontSize: 12 }}>Payout eligible</span><span className="num" style={{ fontWeight: 600 }}>{a.payout_eligible_on ? dayLabel(a.payout_eligible_on, true) : '—'}</span></span>}
                  </div>
                )}
                {DEAD_STATUSES.has(a.status) && (
                  <span className="muted" style={{ fontSize: 13.5 }}>{label(FAILURE_CATEGORIES, a.failure_category)} · {a.failure_cause ? label([['execution', 'execution'], ['strategy', 'strategy'], ['unclear', 'not clear yet']], a.failure_cause) : 'cause not set'}{a.failure_note ? `. ${a.failure_note}` : ''}</span>
                )}
                <button type="button" className="row" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)} style={{ gap: 6, background: 'none', border: 0, color: 'inherit', padding: 0, cursor: 'pointer', fontSize: 12.5, opacity: 0.7, alignSelf: 'flex-start' }}>
                  {open === a.id ? <ChevronUp size={14} /> : <ChevronDown size={14} />} History · {hist.length}
                </button>
                {open === a.id && (
                  <div className="col" style={{ gap: 0 }}>
                    {hist.map((e) => (
                      <div key={e.id} className="row" style={{ gap: 10, padding: '7px 0', borderTop: '1px solid var(--line)', fontSize: 13, flexWrap: 'wrap' }}>
                        <span className="faint num" style={{ width: 150 }}>{new Date(e.at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                        <span style={{ flex: 1 }}>{e.kind === 'status' ? (e.from_status ? `${label(STATUSES, e.from_status)} → ${label(STATUSES, e.to_status)}` : `${e.note || 'Added'} as ${label(STATUSES, e.to_status)}`) : e.kind === 'balance' ? `Balance ${fmt(num(e.balance), 'USD', true)}${e.equity !== null && e.equity !== undefined ? ` · equity ${fmt(num(e.equity), 'USD', true)}` : ''}` : e.note}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )
          })}
        </section>
      ))}
      <button type="button" className="btn btn-ghost" onClick={addAccount} style={{ alignSelf: 'flex-start' }}><Plus size={15} /> Add account</button>
    </>
  )
}

// ── Spending ────────────────────────────────────────────────────────────
function Spending({ d, cur, edit }) {
  const p = propSummary(d)
  const u = (v) => convert(v, 'USD', cur, d.settings.usd_to_awg)
  const costs = [...d.costs].sort((a, b) => String(b.paid_on).localeCompare(String(a.paid_on)))
  return (
    <>
      <div className="grid g4 m2">
        <Stat k="Total spent" v={fmt(u(p.spent), cur)} sub={`${d.costs.length} payments`} how="Every evaluation, reset and fee, as paid." />
        <Stat k="Evaluations" v={fmt(u(p.spentBy.evaluation), cur)} sub={`${p.evaluationsBought} bought · average ${fmt(u(p.avgEvalCost), cur)}`} how="Payments marked Evaluation. Average = evaluation total ÷ number of evaluation payments." />
        <Stat k="Resets and fees" v={fmt(u(p.spent - p.spentBy.evaluation), cur)} sub={`${fmt(u(p.spentBy.reset), cur)} resets · ${fmt(u(p.spentBy.activation), cur)} activation`} how="Resets, activation, data, platform and other fees." />
        <Stat k="Attempts to first pass" v={p.attemptsToFirstPass ?? '—'} sub={p.attemptsToFirstPass ? 'accounts bought up to the first pass' : 'no pass yet'} how="Accounts in purchase order, counted up to and including the first one that passed." />
        <Stat k="Pass rate" v={p.passRate === null ? '—' : pct(p.passRate)} sub={`${p.passed} passed · ${p.failedBeforePass} failed before passing`} how="Passed ÷ (passed + failed before passing). Open evaluations are left out." />
        <Stat k="Payouts received" v={fmt(u(p.paidIn), cur)} sub={`${p.payoutsReceived} payouts`} how="Money that arrived in your bank from prop firms." />
        <Stat k="Net prop cash flow" v={fmt(u(p.net), cur)} t={tone(p.net)} sub="received minus spent" how="Payouts received minus total spent." />
        <Stat k="Return on spending" v={p.returnOnSpend === null ? '—' : pct(p.returnOnSpend)} t={tone(p.returnOnSpend)} sub="net ÷ spent" how="(Payouts received − total spent) ÷ total spent. Below 0% means prop firms have cost you more than they paid." />
      </div>
      <section className="glass panel" style={{ padding: 20, gap: 10 }}>
        <H2>By firm</H2>
        <Rows head={['Firm', 'Accounts', 'Passed', 'Failed', 'Spent', 'Received', 'Net']} cols="minmax(0,1.4fr) repeat(6, minmax(0,1fr))" empty="No firms yet."
          rows={p.firms.map((f) => [<span key="f" style={{ fontWeight: 600 }}>{f.firm}</span>, f.accounts, f.passed, f.failed, fmt(u(f.spent), cur), fmt(u(f.received), cur), <span key="n" className={tone(f.net)}>{fmt(u(f.net), cur)}</span>])} />
      </section>
      <section className="glass panel" style={{ padding: 20, gap: 10 }}>
        <H2>Every payment</H2>
        <Rows head={['Paid on', 'Firm', 'What', 'Size', 'Paid', 'Discount', '']} cols="minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,.8fr) minmax(0,.9fr) minmax(0,1fr) 44px" empty="No payments yet."
          rows={costs.map((c) => [dayLabel(c.paid_on, true), c.firm, label(COST_KINDS, c.kind), c.account_size ? '$' + Number(c.account_size).toLocaleString('en-US') : '—', fmt(num(c.amount), c.currency || 'USD', true), c.discount_code || '—',
            <button key="e" type="button" className="icon-btn well" aria-label="Edit payment" onClick={() => edit(c)}><Pencil size={13} /></button>])} />
      </section>
    </>
  )
}

// ── Money ───────────────────────────────────────────────────────────────
function MoneyView({ d, cur, edit, editBalance, saveSettings }) {
  const ym = ymNow()
  const m = moneySummary(d, ym, cur)
  const open = d.money.filter((e) => ['expected', 'invoiced', 'overdue', 'partial'].includes(e.status)).sort((a, b) => String(a.due_on || '9').localeCompare(String(b.due_on || '9')))
  const done = d.money.filter((e) => !open.includes(e)).sort((a, b) => String(b.settled_on || b.created_at).localeCompare(String(a.settled_on || a.created_at)))
  const cat = (e) => label([...IN_CATEGORIES, ...OUT_CATEGORIES], e.category)
  const [alloc, setAlloc] = React.useState(() => ({ ...(d.settings.allocations || {}) }))
  const allocSum = ALLOCATION_KEYS.reduce((s, [k]) => s + (num(alloc[k]) || 0), 0)
  const row = (e) => [
    <span key="w" className="col"><span style={{ fontWeight: 600 }}>{e.counterparty || cat(e)}</span><span className="faint" style={{ fontSize: 11.5 }}>{cat(e)}{e.project ? ` · ${e.project}` : ''}{e.recurring ? ` · ${e.recurring}` : ''}{e.worth ? ` · ${label(WORTH, e.worth).toLowerCase()}` : ''}</span></span>,
    num(e.amount) === null ? <span key="a" className="faint">amount not set</span> : <span key="a" className={e.flow === 'in' ? 'pos' : ''}>{e.flow === 'in' ? '+' : '−'}{fmt(num(e.amount), e.currency).replace('−', '')}</span>,
    label(MONEY_STATUSES, e.status) + (e.status === 'partial' ? ` (${fmt(num(e.paid_amount), e.currency)})` : ''),
    e.settled_on ? dayLabel(e.settled_on, true) : e.due_on ? `due ${dayLabel(e.due_on, true)}` : '—',
    <button key="e" type="button" className="icon-btn well" aria-label="Edit entry" onClick={() => edit(e)}><Pencil size={13} /></button>,
  ]
  const cols = 'minmax(0,1.6fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) 44px'
  return (
    <>
      <div className="grid g4 m2">
        {BALANCE_ACCOUNTS.map(([k, l]) => (
          <button key={k} type="button" className="glass col" onClick={() => editBalance(k)} style={{ padding: '16px 18px', gap: 4, textAlign: 'left', border: 0, color: 'inherit', cursor: 'pointer' }}>
            <span className="eyebrow">{l}</span>
            <span className="big num" style={{ fontSize: 21, fontWeight: 600 }}>{fmt(m[k], cur)}</span>
            <span className="faint" style={{ fontSize: 12 }}>{m.asOf[k] ? `as of ${dayLabel(m.asOf[k], true)} · update` : 'tap to set'}</span>
          </button>
        ))}
      </div>
      <section className="glass panel" style={{ padding: 20, gap: 10 }}>
        <H2>Expected and planned <span className="faint" style={{ fontWeight: 400, fontSize: 13 }}>· not in your cash</span></H2>
        <div className="row" style={{ gap: 22, flexWrap: 'wrap' }}>
          <span className="col"><span className="faint" style={{ fontSize: 12 }}>Expected in</span><span className="num pos" style={{ fontWeight: 600, fontSize: 18 }}>{fmt(m.expectedIn, cur)}</span></span>
          <span className="col"><span className="faint" style={{ fontSize: 12 }}>Planned out</span><span className="num" style={{ fontWeight: 600, fontSize: 18 }}>{fmt(m.plannedOut, cur)}</span></span>
          <span className="col"><span className="faint" style={{ fontSize: 12 }}>Left after both</span><span className="num" style={{ fontWeight: 600, fontSize: 18 }}>{fmt(m.expectedIn - m.plannedOut, cur)}</span></span>
        </div>
        <Rows head={['Who', 'Amount', 'Status', 'When', '']} cols={cols} empty="Nothing expected or planned." rows={open.map(row)} />
      </section>
      <section className="glass panel" style={{ padding: 20, gap: 10 }}>
        <H2>{monthName(ym)}</H2>
        <div className="row" style={{ gap: 22, flexWrap: 'wrap' }}>
          <span className="col"><span className="faint" style={{ fontSize: 12 }}>Income</span><span className="num" style={{ fontWeight: 600, fontSize: 18 }}>{fmt(m.month.income, cur)}</span></span>
          <span className="col"><span className="faint" style={{ fontSize: 12 }}>Expenses</span><span className="num" style={{ fontWeight: 600, fontSize: 18 }}>{fmt(m.month.expenses, cur)}</span></span>
          <span className="col"><span className="faint" style={{ fontSize: 12 }}>Net</span><span className={'num ' + tone(m.month.net)} style={{ fontWeight: 600, fontSize: 18 }}>{fmt(m.month.net, cur)}</span></span>
        </div>
        <Rows head={['Category', 'Amount']} cols="minmax(0,2fr) minmax(0,1fr)" empty="Nothing received or paid this month."
          rows={Object.entries(m.month.byCategory).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(([k, v]) => [k.startsWith('prop_') ? `Prop firm: ${label(COST_KINDS, k.slice(5)).toLowerCase()}` : k === 'trading_payout' ? 'Trading payout' : label([...IN_CATEGORIES, ...OUT_CATEGORIES], k), <span key="v" className={tone(v)}>{fmt(v, cur)}</span>])} />
      </section>
      <WhereItGoes d={d} cur={cur} ym={ym} edit={edit} />
      <section className="glass panel" style={{ padding: 20, gap: 12 }}>
        <H2 right={<span className={'num ' + (allocSum === 100 ? 'faint' : 'neg')} style={{ fontSize: 13 }}>{allocSum}% of 100%</span>}>Allocation of income</H2>
        <span className="muted" style={{ fontSize: 13 }}>The share of each month's received income you set aside for each bucket. Trading budget is what you can spend on prop firms without touching savings.</span>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
          {ALLOCATION_KEYS.map(([k, l]) => <label key={k} className="field"><span>{l} (%)</span><input className="input num" inputMode="decimal" value={alloc[k] ?? ''} onChange={(e) => setAlloc((s) => ({ ...s, [k]: e.target.value }))} /></label>)}
        </div>
        <div className="row" style={{ gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => saveSettings({ allocations: Object.fromEntries(ALLOCATION_KEYS.map(([k]) => [k, num(alloc[k]) || 0])) })}>Save allocation</button>
          {m.allocTotal > 0 && <span className="faint" style={{ fontSize: 12.5 }}>Trading budget this month {fmt(m.tradingBudget, cur)} · spent {fmt(m.tradingSpentMonth, cur)} · left <span className={tone(m.tradingLeft)}>{fmt(m.tradingLeft, cur)}</span></span>}
        </div>
      </section>
      <section className="glass panel" style={{ padding: 20, gap: 10 }}>
        <H2>Received, paid and cancelled</H2>
        <Rows head={['Who', 'Amount', 'Status', 'When', '']} cols={cols} empty="Nothing yet." rows={done.map(row)} />
      </section>
    </>
  )
}

function WhereItGoes({ d, cur, ym, edit }) {
  const sp = spendingSummary(d, ym, cur)
  const catName = (k) => (k === 'prop_firms' ? 'Prop firms' : label(OUT_CATEGORIES, k))
  return (
    <section className="glass panel" style={{ padding: 20, gap: 14 }}>
      <H2>Where your money goes, {monthName(ym)}</H2>
      <div className="row" style={{ gap: 22, flexWrap: 'wrap' }}>
        <span className="col"><span className="faint" style={{ fontSize: 12 }}>Spent</span><span className="num" style={{ fontWeight: 600, fontSize: 18 }}>{fmt(sp.total, cur)}</span></span>
        <span className="col"><span className="faint" style={{ fontSize: 12 }}>Essential</span><span className="num" style={{ fontWeight: 600, fontSize: 18 }}>{fmt(sp.byWorth.essential, cur)}</span></span>
        <span className="col"><span className="faint" style={{ fontSize: 12 }}>Useful</span><span className="num" style={{ fontWeight: 600, fontSize: 18 }}>{fmt(sp.byWorth.useful, cur)}</span></span>
        <span className="col"><span className="faint" style={{ fontSize: 12 }}>Waste</span><span className={'num ' + (sp.waste > 0 ? 'neg' : '')} style={{ fontWeight: 600, fontSize: 18 }}>{fmt(sp.waste, cur)}</span></span>
        {sp.untagged > 0 && <span className="col"><span className="faint" style={{ fontSize: 12 }}>Not rated</span><span className="num" style={{ fontWeight: 600, fontSize: 18 }}>{sp.untagged}</span></span>}
      </div>
      {!sp.byCategory.length && <span className="muted" style={{ fontSize: 13 }}>Nothing paid yet this month. Add money out with its category and rate it Essential, Useful or Waste.</span>}
      {sp.byCategory.map((x) => (
        <div key={x.k} className="col" style={{ gap: 5 }}>
          <div className="row" style={{ gap: 10, fontSize: 13.5 }}><span style={{ flex: 1 }}>{catName(x.k)}</span><span className="num">{fmt(x.v, cur)}</span><span className="num faint" style={{ width: 44, textAlign: 'right' }}>{Math.round(x.share * 100)}%</span></div>
          <Bar value={x.share} label={catName(x.k)} />
        </div>
      ))}
      <div className="col" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
        <div className="row" style={{ gap: 10 }}><span style={{ fontWeight: 600, flex: 1 }}>Subscriptions and repeating costs</span><span className="num" style={{ fontWeight: 600 }}>{fmt(sp.subsMonthly, cur)} a month</span></div>
        {sp.wasteSubsMonthly > 0 && <span className="neg" style={{ fontSize: 13 }}>{fmt(sp.wasteSubsMonthly, cur)} a month goes to things you rated Waste: {fmt(sp.wasteSubsMonthly * 12, cur)} a year if you keep them.</span>}
        <Rows head={['What', 'Rated', 'Per month', '']} cols="minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) 44px" empty="No repeating costs yet. Mark a payment Monthly or Yearly when you add it."
          rows={sp.subs.map((x) => [x.who, x.worth ? label(WORTH, x.worth) : 'not rated', x.perMonth === null ? 'amount not set' : fmt(x.perMonth, cur), <button key="e" type="button" className="icon-btn well" aria-label="Edit" onClick={() => edit(d.money.find((e) => e.id === x.id))}><Pencil size={13} /></button>])} />
      </div>
    </section>
  )
}

// ── First payout ────────────────────────────────────────────────────────
function Payout({ d, cur, edit }) {
  const fp = firstPayout(d)
  const u = (v) => convert(v, 'USD', cur, d.settings.usd_to_awg)
  const steps = [
    ['Evaluation', fp.evaluation ? `${fmt(u(fp.evaluation.profit), cur)} of ${fmt(u(fp.evaluation.target), cur)} target` : fp.funded ? 'Passed' : 'No active evaluation', fp.funded ? 1 : fp.evaluation ? fp.evaluation.pct : 0],
    ['Funded account', fp.funded ? `${fmt(u(fp.funded.profit), cur)} of ${fmt(u(fp.goal), cur)} gross goal · ${fmt(u(fp.funded.remaining), cur)} to go` : 'Not funded yet', fp.funded ? fp.funded.pct : 0],
    ['Payout eligible', fp.eligible ? 'Yes' : 'Not yet', fp.eligible ? 1 : 0],
    ['Money received', fp.received ? `${fmt(u(fp.received.amount), cur)} on ${dayLabel(fp.received.on, true)}` : fp.requested ? 'Requested, not received' : 'Nothing received', fp.received ? 1 : 0],
  ]
  const list = [...d.payouts].sort((a, b) => String(b.requested_on || b.created_at).localeCompare(String(a.requested_on || a.created_at)))
  return (
    <>
      <section className="glass panel" style={{ padding: 22, gap: 16 }}>
        <H2>First payout: {fmt(u(fp.goal), cur)} gross, about {fmt(u(fp.share), cur)} to you</H2>
        {steps.map(([t, s, v], i) => (
          <div key={t} className="col" style={{ gap: 6 }}>
            <div className="row" style={{ gap: 10 }}><span className="num faint" style={{ width: 18 }}>{i + 1}</span><span style={{ fontWeight: 600, flex: 1 }}>{t}</span><span className="muted num" style={{ fontSize: 13 }}>{s}</span></div>
            <Bar value={v} label={t} />
          </div>
        ))}
        {fp.funded && <span className="faint" style={{ fontSize: 12.5 }}>On {fp.funded.account.firm}{fp.funded.account.label ? ` ${fp.funded.account.label}` : ''}: room above drawdown {fmt(u(fp.funded.room), cur)} · days {fp.funded.daysTraded ?? '—'}{fp.funded.minDays ? ` of ${fp.funded.minDays}` : ''}</span>}
        <span className="faint" style={{ fontSize: 12.5 }}>An evaluation pass is not a payout, and account profit is not money until it arrives. After the first payout the plan is to reinvest about {fmt(u(fp.reinvest), cur)}, not all of it.</span>
      </section>
      <section className="glass panel" style={{ padding: 20, gap: 10 }}>
        <H2>Payouts</H2>
        <Rows head={['Firm', 'Status', 'Gross', 'Arrived', 'When', '']} cols="minmax(0,1.2fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) 44px" empty="No payouts yet."
          rows={list.map((x) => [x.firm, label(PAYOUT_STATUSES, x.status), fmt(num(x.gross)), x.status === 'received' ? fmt(num(x.received_amount), x.currency || 'USD') : '—', x.received_on ? dayLabel(x.received_on, true) : x.requested_on ? `asked ${dayLabel(x.requested_on, true)}` : '—',
            <button key="e" type="button" className="icon-btn well" aria-label="Edit payout" onClick={() => edit(x)}><Pencil size={13} /></button>])} />
      </section>
    </>
  )
}

// ── Export and settings ─────────────────────────────────────────────────
function download(name, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function SettingsView({ d, saveSettings }) {
  const [s, setS] = React.useState(() => ({ usd_to_awg: str(d.settings.usd_to_awg), base_currency: d.settings.base_currency, payout_goal_gross: str(d.settings.payout_goal_gross), payout_share: str(d.settings.payout_share), reinvest_plan: str(d.settings.reinvest_plan) }))
  const [audit, setAudit] = React.useState(null)
  const set = (k) => (e) => setS((x) => ({ ...x, [k]: e.target.value }))
  const stamp = todayISO()
  const sets = [['accounts', d.accounts], ['account-history', d.events], ['prop-spending', d.costs], ['payouts', d.payouts], ['money', d.money], ['balances', d.balances]]
  return (
    <>
      <section className="glass panel" style={{ padding: 20, gap: 12 }}>
        <H2>Settings</H2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, alignItems: 'end' }}>
          <label className="field"><span>Afl. per US$1</span><input className="input num" inputMode="decimal" value={s.usd_to_awg} onChange={set('usd_to_awg')} /></label>
          <label className="field"><span>Show totals in</span><select className="input" value={s.base_currency} onChange={set('base_currency')}><option value="AWG">Afl.</option><option value="USD">US$</option></select></label>
          <label className="field"><span>First payout goal, gross ($)</span><input className="input num" inputMode="decimal" value={s.payout_goal_gross} onChange={set('payout_goal_gross')} /></label>
          <label className="field"><span>Your share of it ($)</span><input className="input num" inputMode="decimal" value={s.payout_share} onChange={set('payout_share')} /></label>
          <label className="field"><span>Plan to reinvest ($)</span><input className="input num" inputMode="decimal" value={s.reinvest_plan} onChange={set('reinvest_plan')} /></label>
        </div>
        <div className="row"><button type="button" className="btn btn-primary btn-sm" onClick={() => saveSettings({ usd_to_awg: num(s.usd_to_awg) || 1.79, base_currency: s.base_currency, payout_goal_gross: num(s.payout_goal_gross), payout_share: num(s.payout_share), reinvest_plan: num(s.reinvest_plan) })}>Save settings</button></div>
      </section>
      <section className="glass panel" style={{ padding: 20, gap: 12 }}>
        <H2>Export and backup</H2>
        <span className="muted" style={{ fontSize: 13 }}>CSV per table for spreadsheets, or one JSON file with everything as a backup.</span>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {sets.map(([name, rows]) => <button key={name} type="button" className="btn btn-ghost btn-sm" disabled={!rows.length} onClick={() => download(`limitless-${name}-${stamp}.csv`, toCSV(rows))}><Download size={13} /> {name} ({rows.length})</button>)}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => download(`limitless-os-backup-${stamp}.json`, JSON.stringify({ exported_at: new Date().toISOString(), settings: d.settings, ...Object.fromEntries(sets) }, null, 2), 'application/json')}><Download size={13} /> Full backup</button>
        </div>
      </section>
      <section className="glass panel" style={{ padding: 20, gap: 10 }}>
        <H2 right={<button type="button" className="btn btn-ghost btn-sm" onClick={async () => { const { data } = await supabase.from('os_audit').select('id,at,table_name,action,row_id').order('at', { ascending: false }).limit(60); setAudit(data || []) }}><RefreshCcw size={13} /> {audit ? 'Refresh' : 'Show'}</button>}>Audit log</H2>
        <span className="muted" style={{ fontSize: 13 }}>Every add, change and delete in these tables is copied here with the before and after values. It cannot be edited or deleted from the app.</span>
        {audit && <Rows head={['When', 'Table', 'Change']} cols="minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr)" empty="No changes yet."
          rows={audit.map((x) => [new Date(x.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), x.table_name.replace('os_', '').replace('_', ' '), x.action.toLowerCase()])} />}
      </section>
    </>
  )
}

// ── Page ────────────────────────────────────────────────────────────────
export default function OS() {
  const { notify } = useStore()
  const [d, reload] = useOsData()
  const [tab, setTab] = React.useState('Overview')
  const [form, setForm] = React.useState(null)
  const [cur, setCur] = React.useState(null)
  const shown = cur || d.settings.base_currency || 'AWG'
  const accounts = d.accounts || []

  const write = async (table, row, id) => {
    const q = id ? supabase.from(table).update(row).eq('id', id) : supabase.from(table).insert(row)
    const { error } = await q
    if (error) return error.message
    setForm(null); notify(id ? 'Saved' : 'Added'); reload()
    return null
  }
  const remove = async (table, id) => {
    const { error } = await supabase.from(table).delete().eq('id', id)
    if (error) return error.message
    setForm(null); notify('Deleted'); reload()
    return null
  }
  const saveSettings = async (patch) => {
    const { error } = await supabase.from('os_settings').upsert({ ...(d.hasSettings ? {} : DEFAULT_SETTINGS), ...patch }, { onConflict: 'user_id' })
    if (error) return notify(error.message, 'err')
    notify('Saved'); reload()
  }

  const open = {
    account: (a) => setForm({ title: a ? 'Edit account' : 'Add prop firm account', sub: 'Status changes and balance updates are kept in its history.', fields: ACCOUNT_FIELDS, initial: fromRow(ACCOUNT_FIELDS, a, { phases: '1', status: 'purchased', purchased_on: todayISO() }), table: 'os_prop_accounts', id: a && a.id,
      fix: (r) => ({ ...r, phases: Number(r.phases) || 1, start_balance: r.start_balance ?? r.size, balance: r.balance ?? (a ? null : r.size) }) }),
    cost: (c) => setForm({ title: c ? 'Edit payment' : 'Add prop firm payment', sub: 'Evaluations, resets and fees, as actually paid.', fields: COST_FIELDS(accounts), initial: fromRow(COST_FIELDS(accounts), c, { paid_on: todayISO(), kind: 'evaluation', currency: 'USD' }), table: 'os_prop_costs', id: c && c.id }),
    payout: (p) => setForm({ title: p ? 'Edit payout' : 'Add payout', sub: 'Requested is not received. Only the amount that arrived counts as money.', fields: PAYOUT_FIELDS(accounts), initial: fromRow(PAYOUT_FIELDS(accounts), p, { status: 'requested', requested_on: todayISO(), currency: 'USD' }), table: 'os_payouts', id: p && p.id }),
    money: (m) => setForm({ title: m ? 'Edit entry' : 'Add money in or out', sub: 'Expected money never counts as cash until you mark it received.', fields: MONEY_FIELDS, initial: fromRow(MONEY_FIELDS, m, { flow: 'in', category: 'lithos', currency: 'AWG', status: 'expected' }), table: 'os_money', id: m && m.id }),
    balance: (k) => setForm({ title: 'Update balance', sub: 'A new dated snapshot. Older ones are kept.', fields: BALANCE_FIELDS, initial: fromRow(BALANCE_FIELDS, null, { account: k, currency: 'AWG', as_of: todayISO() }), table: 'os_balances' }),
  }
  const add = { Overview: null, Accounts: ['Add account', () => open.account()], Spending: ['Add payment', () => open.cost()], Money: ['Add money in or out', () => open.money()], Payout: ['Add payout', () => open.payout()], Settings: null }[tab]

  return (
    <AppShell route="os" word="OS" title="Command">
      <div className="wrap col" style={{ gap: 18, paddingBottom: 60 }}>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <span className="muted" style={{ flex: 1, minWidth: 220, fontSize: 13 }}>Your private command center. Only you can see it.</span>
          <Seg options={['Overview', 'Accounts', 'Spending', 'Money', 'Payout', 'Settings']} value={tab} onChange={setTab} label="Section" />
        </div>
        {d.state === 'loading' && <span className="muted">Loading…</span>}
        {d.state === 'missing' && <Empty title="One setup step left." body="The LIMITLESS OS tables aren't in the database yet. Run supabase/migrations/20261210120000_limitless_os_phase1.sql in the Supabase SQL editor, then reload." />}
        {d.state === 'error' && <Empty title="Couldn't load." body={d.error} />}
        {d.state === 'ready' && (
          <>
            <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              {add && <button type="button" className="btn btn-primary" onClick={add[1]}><Plus size={15} /> {add[0]}</button>}
              {tab === 'Accounts' && <button type="button" className="btn btn-ghost" onClick={() => open.cost()}>Add payment</button>}
              <span style={{ flex: 1 }} />
              <Seg options={[{ value: 'AWG', label: 'Afl.' }, { value: 'USD', label: 'US$' }]} value={shown} onChange={setCur} label="Currency" />
            </div>
            {tab === 'Overview' && <Overview d={d} cur={shown} go={setTab} />}
            {tab === 'Accounts' && <Accounts d={d} edit={open.account} addAccount={() => open.account()} />}
            {tab === 'Spending' && <Spending d={d} cur={shown} edit={open.cost} />}
            {tab === 'Money' && <MoneyView key={JSON.stringify(d.settings.allocations)} d={d} cur={shown} edit={open.money} editBalance={open.balance} saveSettings={saveSettings} />}
            {tab === 'Payout' && <Payout d={d} cur={shown} edit={open.payout} />}
            {tab === 'Settings' && <SettingsView d={d} saveSettings={saveSettings} />}
            <span className="faint" style={{ fontSize: 12 }}>Afl. {d.settings.usd_to_awg} = US$1, set in Settings. Amounts are stored in the currency they happened in.</span>
          </>
        )}
      </div>
      {form && (
        <FormModal key={form.title + (form.id || '')} title={form.title} sub={form.sub} fields={form.fields} initial={form.initial} onClose={() => setForm(null)}
          onSave={(row) => write(form.table, form.fix ? form.fix(row) : row, form.id)}
          onDelete={form.id ? () => remove(form.table, form.id) : null} />
      )}
    </AppShell>
  )
}
