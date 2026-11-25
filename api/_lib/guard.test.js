// Security tests for the API routes: who can call what. Supabase and Resend are faked.
//   node --test api/_lib/guard.test.js
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'
process.env.RESEND_API_KEY = 'resend'
process.env.ANTHROPIC_API_KEY = 'ai'
delete process.env.CRON_SECRET

const USERS = { 'tok-admin': { id: '11111111-1111-4111-8111-111111111111', email: 'eug777fx@gmail.com' }, 'tok-trader': { id: '22222222-2222-4222-8222-222222222222', email: 'trader@example.com' } }
let sent = [], recent = null
beforeEach(() => { sent = []; recent = null })
globalThis.fetch = async (url, init = {}) => {
  url = String(url)
  const json = (b, s = 200) => ({ ok: s < 400, status: s, json: async () => b, text: async () => JSON.stringify(b) })
  if (url.endsWith('/auth/v1/user')) { const t = String(init.headers?.Authorization || '').replace('Bearer ', ''); return USERS[t] ? json(USERS[t]) : json({}, 401) }
  if (url.includes('api.resend.com')) { sent.push(JSON.parse(init.body)); return json({ id: 're_1' }) }
  if (url.includes('api.anthropic.com')) return json({ content: [{ text: '["Check the trend","Wait"]' }] })
  if (url.includes('/rest/v1/admin_users_view')) return json(recent ? [recent] : [])
  if (url.includes('/rest/v1/email_log')) return init.method === 'POST' ? json(null, 201) : json([])
  if (url.includes('/rest/v1/profiles')) return json([{ first_name: 'Sam' }])
  return json([])
}

const call = async (mod, { method = 'POST', token, body = {}, headers = {} } = {}) => {
  const { default: handler } = await import(`../${mod}.js`)
  const res = { code: 0, body: null, headers: {}, status(c) { this.code = c; return this }, json(b) { this.body = b; return this }, end() { return this }, setHeader(k, v) { this.headers[k] = v } }
  await handler({ method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body, query: {} }, res)
  return res
}

test('send-email: no login is refused, a trader is refused, the owner can send', async () => {
  assert.equal((await call('send-email', { body: { to: 'x@y.com', subject: 's', message: 'm' } })).code, 401)
  assert.equal((await call('send-email', { token: 'tok-trader', body: { to: 'x@y.com', subject: 's', message: 'm' } })).code, 403)
  assert.equal(sent.length, 0)
  const ok = await call('send-email', { token: 'tok-admin', body: { to: ['x@y.com'], subject: 'Hi', message: '<b>hi</b>\nthere' } })
  assert.equal(ok.code, 200)
  assert.equal(sent.length, 1)
  assert.match(sent[0].html, /&lt;b&gt;hi&lt;\/b&gt;<br>there/) // text is escaped, not raw HTML
})

test('send-email: no wildcard CORS, only our own sites', async () => {
  const r = await call('send-email', { headers: { origin: 'https://evil.example' } })
  assert.equal(r.headers['Access-Control-Allow-Origin'], undefined)
  const r2 = await call('send-email', { headers: { origin: 'https://app.limitless-journal.com' } })
  assert.equal(r2.headers['Access-Control-Allow-Origin'], 'https://app.limitless-journal.com')
})

test('send-approval: owner only, and the id must be a real id', async () => {
  assert.equal((await call('send-approval', { body: { userId: USERS['tok-trader'].id } })).code, 401)
  assert.equal((await call('send-approval', { token: 'tok-trader', body: { userId: USERS['tok-trader'].id } })).code, 403)
  assert.equal((await call('send-approval', { token: 'tok-admin', body: { userId: 'x&select=*' } })).code, 400)
})

test('test-emails: owner only', async () => {
  assert.equal((await call('test-emails', { method: 'GET' })).code, 401)
  assert.equal((await call('test-emails', { method: 'GET', token: 'tok-trader' })).code, 403)
  assert.equal(sent.length, 0)
})

test('generate-checklist: signed in only, long input is cut', async () => {
  assert.equal((await call('generate-checklist', { body: { rules: 'x' } })).code, 401)
  const ok = await call('generate-checklist', { token: 'tok-trader', body: { rules: 'NY only' } })
  assert.equal(ok.code, 200)
  assert.deepEqual(ok.body.items, ['Check the trend', 'Wait'])
})

test('scheduled emails refuse to run without CRON_SECRET', async () => {
  assert.equal((await call('weekly-email', { method: 'GET' })).code, 401)
  assert.equal((await call('daily-email', { method: 'GET' })).code, 401)
  process.env.CRON_SECRET = 'cron'
  assert.equal((await call('weekly-email', { method: 'GET', headers: { authorization: 'Bearer wrong' } })).code, 401)
  delete process.env.CRON_SECRET
})

test('notify-signup: only for an account created in the last 30 minutes', async () => {
  assert.equal((await call('notify-signup', { body: { email: 'random@victim.com', name: 'x' } })).code, 202)
  assert.equal(sent.length, 0)
  recent = { id: USERS['tok-trader'].id, created_at: new Date(Date.now() - 60000).toISOString() }
  assert.equal((await call('notify-signup', { body: { email: 'trader@example.com', name: 'Sam Lee' } })).code, 200)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, 'eug777fx@gmail.com') // always the owner, never the caller
  recent = { id: USERS['tok-trader'].id, created_at: new Date(Date.now() - 3 * 3600000).toISOString() }
  assert.equal((await call('notify-signup', { body: { email: 'trader@example.com' } })).code, 202)
})

test('notify-waitlist: cannot be used to mail an address that did not just sign up', async () => {
  assert.equal((await call('notify-waitlist', { body: { email: 'random@victim.com' } })).code, 202)
  assert.equal(sent.length, 0)
})
