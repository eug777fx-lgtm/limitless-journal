// Notifies the admin when a new user signs up (approval needed).
// Sends via Resend to a fixed admin inbox. Public endpoint (called from the
// signup flow), so it only ever emails the hardcoded admin — never the caller.
//   Env: RESEND_API_KEY (required), SIGNUP_FROM_EMAIL (optional override).

import { signupNotification } from './_lib/email-templates.js'
import { cors, readJson, recentSignup, alreadyLogged } from './_lib/guard.js'
import { logEmail } from './_lib/log-email.js'

const ADMIN_TO = 'eug777fx@gmail.com'

export default async function handler(req, res) {
  if (cors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return res.status(500).json({ error: 'RESEND_API_KEY not configured' })
  const from = process.env.SIGNUP_FROM_EMAIL || 'LIMITLESS <noreply@limitless-journal.com>'

  const body = readJson(req)
  const { email } = body
  // Only for an account that was really just created, and only once per account
  const acct = await recentSignup(email)
  if (!acct) return res.status(202).json({ ok: true })
  if (await alreadyLogged(acct.id, 'signup_notification')) return res.status(200).json({ ok: true })
  const clip = (v, n) => String(v || '').slice(0, n)
  const name = String(body.name || '').slice(0, 120)
  const phone = clip(body.phone, 40)
  const marketFocus = clip(body.marketFocus, 80)
  const [first_raw, ...rest] = name.trim().split(/\s+/)
  const first_name = first_raw || ''
  const when = new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) + ' ET'

  const { subject, html } = signupNotification({ first_name, last_name: rest.join(' ').slice(0, 80), email: String(email).slice(0, 254), phone, market_focus: marketFocus, when })

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from, to: ADMIN_TO, subject, html }),
    })
    if (!r.ok) return res.status(502).json({ error: 'Could not send' })
    await logEmail({ userId: acct.id, recipientEmail: ADMIN_TO, emailType: 'signup_notification', status: 'sent', sentBy: 'system' })
    return res.status(200).json({ ok: true })
  } catch {
    return res.status(500).json({ error: 'Could not send' })
  }
}
