// Sends the "you're on the waitlist" email to a brand-new signup while the beta
// is closed. Public endpoint (called from the signup flow), so it only emails
// the address provided at signup — the same address that account was created
// with. Mirrors api/notify-signup.js.
//   Env: RESEND_API_KEY (required), WAITLIST_FROM_EMAIL (optional override).

import { waitlistEmail } from './_lib/email-templates.js'
import { cors, readJson, recentSignup, alreadyLogged } from './_lib/guard.js'
import { logEmail } from './_lib/log-email.js'

export default async function handler(req, res) {
  if (cors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return res.status(500).json({ error: 'RESEND_API_KEY not configured' })
  const from = process.env.WAITLIST_FROM_EMAIL || process.env.SIGNUP_FROM_EMAIL || 'LIMITLESS <noreply@limitless-journal.com>'

  const body = readJson(req)
  const email = String(body.email || '').trim().toLowerCase()
  const firstName = String(body.firstName || '').slice(0, 60)
  // Only the person who just created this account, and only once
  const acct = await recentSignup(email)
  if (!acct) return res.status(202).json({ ok: true })
  if (await alreadyLogged(acct.id, 'waitlist')) return res.status(200).json({ ok: true })

  const { subject, html } = waitlistEmail({ first_name: firstName })

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from, to: email, subject, html }),
    })
    if (!r.ok) return res.status(502).json({ error: 'Could not send' })
    await logEmail({ userId: acct.id, recipientEmail: email, emailType: 'waitlist', status: 'sent', sentBy: 'system' })
    return res.status(200).json({ ok: true })
  } catch {
    return res.status(500).json({ error: 'Could not send' })
  }
}
