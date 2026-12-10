import { cors, getUser, readJson } from './_lib/guard.js'
import asiaReview from './_lib/asiaReview.js'

export default async function handler(req, res) {
  // /api/asia-review is rewritten here (vercel.json): the owner's Asia Plan review
  if (String(req.query?.kind || '') === 'asia') return asiaReview(req, res)
  if (cors(req, res)) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  // Signed in traders only: every call costs money on the AI key
  const user = await getUser(req)
  if (!user) return res.status(401).json({ error: 'Please sign in again.' })

  const body = readJson(req)
  const rules = typeof body.rules === 'string' ? body.rules.trim().slice(0, 4000) : ''
  if (!rules) return res.status(400).json({ error: 'Missing rules text' })

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return res.status(500).json({ error: 'ANTHROPIC_API_KEY not configured on server' })

  const prompt = `Based on these trading rules, generate a concise pre-trade checklist of 6-8 actionable items a trader should check before entering a trade. Return ONLY a JSON array of strings, nothing else. No markdown, no code fences, no prose.

Rules:
${rules}`

  try {
    const anthropicRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5',
        max_tokens: 600,
        messages: [{ role: 'user', content: prompt }],
      }),
    })

    const data = await anthropicRes.json()
    if (!anthropicRes.ok) {
      console.error('generate-checklist: AI error', anthropicRes.status, data?.error?.message)
      return res.status(502).json({ error: 'Could not generate the checklist right now' })
    }

    const text = (data?.content?.[0]?.text || '').trim()
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()

    let items = null
    try { items = JSON.parse(cleaned) } catch {
      const match = cleaned.match(/\[[\s\S]*\]/)
      if (match) { try { items = JSON.parse(match[0]) } catch {} }
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(502).json({ error: 'Could not generate the checklist right now' })
    }

    const clean = items
      .filter(s => typeof s === 'string' && s.trim())
      .map(s => s.trim())
      .slice(0, 12)

    res.status(200).json({ items: clean })
  } catch (err) {
    console.error('generate-checklist:', err.message)
    res.status(500).json({ error: 'Request failed' })
  }
}
