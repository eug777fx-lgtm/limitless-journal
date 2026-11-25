// Shared request guards for the API routes.
//  - getUser(req): the signed-in Supabase user behind the request's bearer token, or null.
//  - isAdmin(user): the owner account (same rule as the database's is_admin()).
//  - cors(req, res): only our own sites may call these routes from a browser.
//  - esc(): escape text before it goes into an email's HTML.
//  - readJson(req): parsed body, never throws.

const SUPA_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
export const OWNER_EMAIL = 'eug777fx@gmail.com'

const ORIGINS = [
  /^https:\/\/(app\.|www\.)?limitless-journal\.com$/,
  /^https:\/\/limitless-journal[a-z0-9-]*\.vercel\.app$/,
  /^http:\/\/localhost:\d+$/,
]

export function cors(req, res, methods = 'POST, OPTIONS') {
  const o = req.headers.origin
  if (o && ORIGINS.some((re) => re.test(o))) {
    res.setHeader('Access-Control-Allow-Origin', o)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', methods)
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') { res.status(204).end(); return true }
  return false
}

export async function getUser(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token || !SUPA_URL || !SERVICE_KEY) return null
  try {
    const r = await fetch(`${SUPA_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` } })
    const u = r.ok ? await r.json() : null
    return u && u.id ? u : null
  } catch { return null }
}

export const isAdmin = (user) => !!user && String(user.email || '').toLowerCase() === OWNER_EMAIL

export async function requireAdmin(req, res) {
  const user = await getUser(req)
  if (!user) { res.status(401).json({ error: 'Please sign in again.' }); return null }
  if (!isAdmin(user)) { res.status(403).json({ error: 'Admins only.' }); return null }
  return user
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

export function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body
  if (typeof req.body === 'string') { try { return JSON.parse(req.body) } catch { return {} } }
  return {}
}

// Service-role read through PostgREST (server only).
export async function sbGet(path) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${path}`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } })
  if (!r.ok) throw new Error(`lookup failed (${r.status})`)
  return r.json()
}

// A sign up notice is only sent for an account that really was created in the last
// 30 minutes, and only once. Stops these public routes being used to mail anyone.
export async function recentSignup(email) {
  const e = String(email || '').trim().toLowerCase()
  if (!e || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || e.length > 254) return null
  const rows = await sbGet(`admin_users_view?email=eq.${encodeURIComponent(e)}&select=id,created_at&limit=1`).catch(() => [])
  const u = rows && rows[0]
  if (!u || !u.created_at) return null
  const t = new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(u.created_at) ? u.created_at : u.created_at + 'Z').getTime()
  if (!t || Date.now() - t > 30 * 60 * 1000) return null
  return u
}

export async function alreadyLogged(userId, type) {
  const rows = await sbGet(`email_log?user_id=eq.${encodeURIComponent(userId)}&email_type=eq.${encodeURIComponent(type)}&select=id&limit=1`).catch(() => [])
  return !!(rows && rows.length)
}
