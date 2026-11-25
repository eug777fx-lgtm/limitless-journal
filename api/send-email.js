// Sends a plain email from the admin panel via Resend (bulk email to selected traders,
// ticket replies). Admin only: the caller's Supabase token is checked server side, so
// this can never be used to send mail to arbitrary people.
// Env: RESEND_API_KEY, ADMIN_FROM_EMAIL (optional, defaults to the noreply sender),
//      SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// POST { to: string | string[], subject: string, message: string }  (Authorization: Bearer <token>)

import { cors, requireAdmin, esc, readJson } from './_lib/guard.js'

const MAX_TO = 300

export default async function handler(req, res) {
  if (cors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.ADMIN_FROM_EMAIL || 'LIMITLESS <noreply@limitless-journal.com>'
  if (!apiKey) return res.status(500).json({ error: 'Email is not configured' })

  const admin = await requireAdmin(req, res)
  if (!admin) return

  const body = readJson(req)
  let { to } = body
  const subject = String(body.subject || '').trim().slice(0, 200)
  const message = String(body.message || '').trim().slice(0, 20000)
  if (!to || !subject || !message) return res.status(400).json({ error: 'Missing to / subject / message' })
  if (!Array.isArray(to)) to = [to]
  to = [...new Set(to.filter((e) => typeof e === 'string' && /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(e.trim())).map((e) => e.trim().toLowerCase()))]
  if (to.length === 0) return res.status(400).json({ error: 'No valid recipients' })
  if (to.length > MAX_TO) return res.status(400).json({ error: `Up to ${MAX_TO} recipients at a time` })

  // the message is plain text: escape it, keep line breaks
  const html = `<!doctype html><html><body style="font-family:-apple-system,sans-serif;line-height:1.6;color:#222;max-width:600px;margin:0 auto;padding:24px;">${esc(message).replace(/\n/g, '<br>')}<hr style="border:none;border-top:1px solid #eee;margin:24px 0"><p style="font-size:11px;color:#888">Sent from LIMITLESS</p></body></html>`

  const results = []
  for (const addr of to) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ from, to: addr, subject, html }),
      })
      results.push(r.ok ? { ok: true } : { ok: false, reason: `${addr}: ${r.status}` })
    } catch (e) { results.push({ ok: false, reason: `${addr}: ${e.message}` }) }
    await new Promise((r) => setTimeout(r, 120)) // stay under Resend's 10 requests a second
  }
  const sent = results.filter((r) => r.ok).length
  const failed = results.filter((r) => !r.ok).map((r) => r.reason)
  return res.status(sent === 0 ? 502 : 200).json({ sent, total: to.length, failed })
}
