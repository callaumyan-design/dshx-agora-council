// dshx-agora-council — token cost metering & FX rate cache.
//
// Uses the exact same vendor price book, CNY-native quoting, and four-bucket
// mutually-exclusive token accounting as `dshx-token-cost`, and shares its
// cached USD->CNY rate at `$DSH_HOME/dshx-token-cost/rate.json` so both views
// always agree to the last decimal.

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const PEAK_MULTIPLIER = 2
export const USD_TO_CNY = 7.1
export const PRICES_AS_OF = '2026-12-08'
const RATE_TTL_MS = 24 * 60 * 60 * 1000
const PRICE_FIELDS = ['in', 'out', 'cacheRead', 'cacheWrite']

function cny(amount) {
  return { cny: amount }
}

export const RULES = [
  // Self-hosted local models
  { provider: 'local', match: /.*/, label: '本地模型', in: 0, out: 0, cacheRead: 0, cacheWrite: 0 },
  { provider: 'ollama', match: /.*/, label: '本地模型', in: 0, out: 0, cacheRead: 0, cacheWrite: 0 },

  // DeepSeek (CNY-native off-peak list price; peak is 2x)
  { provider: '*', match: /v4-pro|v4\.1-pro/i, label: 'DeepSeek V4 Pro', in: cny(4.5), out: cny(13.5), cacheRead: cny(0.15) },
  { provider: '*', match: /deepseek.*vision/i, label: 'DeepSeek V4 Flash Vision', in: cny(1), out: cny(4), cacheRead: cny(0.02) },
  { provider: '*', match: /deepseek/i, label: 'DeepSeek Flash', in: cny(1), out: cny(4), cacheRead: cny(0.02) },

  // Alibaba Qwen (CNY-native)
  { provider: '*', match: /qwen4-max/i, label: 'Qwen4 Max', in: cny(10), out: cny(30), cacheRead: cny(0.5), cacheWrite: cny(12.5) },
  { provider: '*', match: /qwen/i, label: 'Qwen', in: cny(4), out: cny(12), cacheRead: cny(0.4) },

  // Anthropic Claude
  { provider: '*', match: /mythos-5-2|mythos-5\.2/i, label: 'Claude Mythos 5.2', in: 8, out: 40, cacheRead: 0.20, cacheWrite: 10 },
  { provider: '*', match: /mythos-5-1|mythos-5\.1/i, label: 'Claude Mythos 5.1', in: 10, out: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  { provider: '*', match: /mythos-5/i, label: 'Claude Mythos 5', in: 10, out: 50, cacheRead: 1, cacheWrite: 12.5 },
  { provider: '*', match: /fable-5-2|fable-5\.2/i, label: 'Claude Fable 5.2', in: 8, out: 40, cacheRead: 0.20, cacheWrite: 10 },
  { provider: '*', match: /fable-5-1|fable-5\.1/i, label: 'Claude Fable 5.1', in: 10, out: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  { provider: '*', match: /opus-5-5|opus-5\.5/i, label: 'Claude Opus 5.5', in: 4, out: 20, cacheRead: 0.20, cacheWrite: 5 },
  { provider: '*', match: /sonnet-5-5|sonnet-5\.5/i, label: 'Claude Sonnet 5.5', in: 2, out: 10, cacheRead: 0.10, cacheWrite: 2.5 },
  { provider: '*', match: /haiku-5-5|haiku-5\.5/i, label: 'Claude Haiku 5.5', in: 0.10, out: 0.50, cacheRead: 0.01, cacheWrite: 0.125 },
  { provider: '*', match: /fable-5/i, label: 'Claude Fable 5', in: 10, out: 50, cacheRead: 1, cacheWrite: 12.5 },
  { provider: '*', match: /opus-5/i, label: 'Claude Opus 5', in: 5, out: 25, cacheRead: 0.50, cacheWrite: 6.25 },
  { provider: '*', match: /sonnet-5/i, label: 'Claude Sonnet 5', in: 2, out: 10, cacheRead: 0.20, cacheWrite: 2.5 },
  { provider: '*', match: /opus-4-8|opus-4\.8/i, label: 'Claude Opus 4.8', in: 5, out: 25, cacheRead: 0.50, cacheWrite: 6.25 },
  { provider: '*', match: /opus-4-7|opus-4\.7/i, label: 'Claude Opus 4.7', in: 5, out: 25, cacheRead: 0.50, cacheWrite: 6.25 },
  { provider: '*', match: /opus-4-6|opus-4\.6/i, label: 'Claude Opus 4.6', in: 5, out: 25, cacheRead: 0.50, cacheWrite: 6.25 },
  { provider: '*', match: /opus-4-5|opus-4\.5/i, label: 'Claude Opus 4.5', in: 5, out: 25, cacheRead: 0.50, cacheWrite: 6.25 },
  { provider: '*', match: /sonnet-4-6|sonnet-4\.6/i, label: 'Claude Sonnet 4.6', in: 3, out: 15, cacheRead: 0.30, cacheWrite: 3.75 },
  { provider: '*', match: /sonnet-4-5|sonnet-4\.5/i, label: 'Claude Sonnet 4.5', in: 3, out: 15, cacheRead: 0.30, cacheWrite: 3.75 },
  { provider: '*', match: /haiku-4-5|haiku-4\.5/i, label: 'Claude Haiku 4.5', in: 1, out: 5, cacheRead: 0.10, cacheWrite: 1.25 },
  { provider: '*', match: /haiku/i, label: 'Claude Haiku', in: 1, out: 5, cacheRead: 0.10, cacheWrite: 1.25 },
  { provider: '*', match: /claude/i, label: 'Claude', in: 3, out: 15, cacheRead: 0.30, cacheWrite: 3.75 },

  // OpenAI
  { provider: '*', match: /gpt-6\.3-astra/i, label: 'GPT-6.3 Astra', in: 8, out: 40, cacheRead: 0.40, cacheWrite: 10 },
  { provider: '*', match: /gpt-6\.2-astra/i, label: 'GPT-6.2 Astra', in: 8, out: 40, cacheRead: 0.40, cacheWrite: 10 },
  { provider: '*', match: /gpt-6\.2-sol/i, label: 'GPT-6.2 Sol', in: 2, out: 10, cacheRead: 0.10, cacheWrite: 2.5 },
  { provider: '*', match: /gpt-6\.1-terra/i, label: 'GPT-6.1 Terra', in: 1, out: 5, cacheRead: 0.05, cacheWrite: 1.25 },
  { provider: '*', match: /gpt-6\.1-sol/i, label: 'GPT-6.1 Sol', in: 2, out: 10, cacheRead: 0.10, cacheWrite: 2.5 },
  { provider: '*', match: /gpt-6-astra/i, label: 'GPT-6 Astra', in: 10, out: 50, cacheRead: 1, cacheWrite: 12.5 },
  { provider: '*', match: /gpt-6-sol/i, label: 'GPT-6 Sol', in: 2, out: 10, cacheRead: 0.20, cacheWrite: 2.5 },
  { provider: '*', match: /gpt-6-luna/i, label: 'GPT-6 Luna', in: 0.10, out: 0.50, cacheRead: 0.01, cacheWrite: 0.125 },
  { provider: '*', match: /gpt-5\.6-sol/i, label: 'GPT-5.6 Sol', in: 5, out: 30, cacheRead: 0.50, cacheWrite: 6.25 },
  { provider: '*', match: /gpt-5\.6-terra/i, label: 'GPT-5.6 Terra', in: 2, out: 12, cacheRead: 0.20, cacheWrite: 2.5 },
  { provider: '*', match: /gpt-5\.6-luna/i, label: 'GPT-5.6 Luna', in: 0.20, out: 1.20, cacheRead: 0.02, cacheWrite: 0.25 },
  { provider: '*', match: /oss-120b|gpt-oss/i, label: 'GPT-OSS 120B', in: 0.15, out: 0.60, cacheRead: 0.015 },
  { provider: '*', match: /gpt-4o-mini/i, label: 'GPT-4o Mini', in: 0.15, out: 0.60, cacheRead: 0.075 },
  { provider: '*', match: /gpt-4o|gpt-4\.1/i, label: 'GPT-4o / 4.1', in: 2.5, out: 10, cacheRead: 1.25 },

  // Google Gemini
  { provider: '*', match: /gemini-4-neon/i, label: 'Gemini 4 Neon', in: 3, out: 15, cacheRead: 0.15 },
  { provider: '*', match: /gemini-4-carbon|gemini-4-argon/i, label: 'Gemini 4 Carbon/Argon', in: 4, out: 20, cacheRead: 0.20 },
  { provider: '*', match: /gemini-4-hydrogen/i, label: 'Gemini 4 Hydrogen', in: 1.50, out: 7.50, cacheRead: 0.075 },
  { provider: '*', match: /gemini-4-live/i, label: 'Gemini 4 Live', in: 0.75, out: 4.50, cacheRead: 0.075 },
  { provider: '*', match: /gemini-3\.8-flash|gemini-3\.7-flash|gemini-3\.6-flash|gemini-3-flash-agent/i, label: 'Gemini 3.x Flash', in: 0.75, out: 3.75, cacheRead: 0.075 },
  { provider: '*', match: /gemini-3\.5-flash-lite/i, label: 'Gemini 3.5 Flash Lite', in: 0.30, out: 2.50, cacheRead: 0.03 },
  { provider: '*', match: /gemini-3\.1-flash-lite/i, label: 'Gemini 3.1 Flash Lite', in: 0.25, out: 1.50, cacheRead: 0.025 },
  { provider: '*', match: /gemini-3\.5-flash/i, label: 'Gemini 3.5 Flash', in: 1.50, out: 9, cacheRead: 0.15 },
  { provider: '*', match: /gemini-3\.1-pro|gemini-pro-agent/i, label: 'Gemini 3.1 Pro', in: 2, out: 12, cacheRead: 0.20 },
  { provider: '*', match: /gemini-3-flash/i, label: 'Gemini 3 Flash', in: 0.50, out: 3, cacheRead: 0.05 },
  { provider: '*', match: /gemini-2\.5-pro/i, label: 'Gemini 2.5 Pro', in: 1.25, out: 10, cacheRead: 0.125 },
  { provider: '*', match: /gemini-2\.5-flash/i, label: 'Gemini 2.5 Flash', in: 0.30, out: 2.50, cacheRead: 0.03 },
  { provider: '*', match: /gemini.*image/i, label: 'Gemini Image', in: 0.75, out: 3.75, cacheRead: 0.075 },
  { provider: '*', match: /gemini/i, label: 'Gemini', in: 0.75, out: 3.75, cacheRead: 0.075 },

  // Moonshot / Kimi
  { provider: '*', match: /k3\.1-pro|k3-1-pro/i, label: 'Kimi K3.1 Pro', in: 2, out: 10, cacheRead: 0.20, cacheWrite: 2 },
  { provider: '*', match: /k3-256k|kimi-k3|k3/i, label: 'Kimi K3', in: 3, out: 15, cacheRead: 0.30, cacheWrite: 3 },
  { provider: '*', match: /kimi/i, label: 'Kimi', in: 3, out: 15, cacheRead: 0.30, cacheWrite: 3 },

  // MiniMax
  { provider: '*', match: /minimax-m4|minimax\/m4/i, label: 'MiniMax M4', in: 0.80, out: 3.10, cacheRead: 0.05 },
  { provider: '*', match: /minimax-m3\.1-flash|minimax-m3-1-flash/i, label: 'MiniMax M3.1 Flash', in: 0.15, out: 0.60, cacheRead: 0.015 },
  { provider: '*', match: /minimax/i, label: 'MiniMax', in: 0.80, out: 3.10, cacheRead: 0.05 },

  // Zhipu GLM (CNY-native)
  { provider: '*', match: /glm-5\.3-flash|glm-5-3-flash/i, label: 'GLM-5.3 Flash', in: cny(0.8), out: cny(2.8), cacheRead: cny(0.23) },
  { provider: '*', match: /glm/i, label: 'GLM-5.3', in: cny(8), out: cny(28), cacheRead: cny(2) },

  // xAI Grok
  { provider: '*', match: /grok-4\.7/i, label: 'Grok 4.7', in: 2, out: 6, cacheRead: 0.50 },
  { provider: '*', match: /grok-4\.6/i, label: 'Grok 4.6', in: 2, out: 6, cacheRead: 0.50 },
  { provider: '*', match: /grok.*image|grok-imagine/i, label: 'Grok Imagine', in: 2, out: 10, cacheRead: 0.20 },
  { provider: '*', match: /grok-4-fast/i, label: 'Grok 4 Fast', in: 0.20, out: 0.50, cacheRead: 0.05 },
  { provider: '*', match: /grok-code-fast/i, label: 'Grok Code Fast', in: 0.20, out: 1.50, cacheRead: 0.02 },
  { provider: '*', match: /grok/i, label: 'Grok', in: 2, out: 6, cacheRead: 0.50 },

  // Catch-all unpriced
  { provider: '*', match: /.*/, label: '未定价模型', in: 2, out: 10, cacheRead: 0.20, unpriced: true },
]

function quotesInCny(rule) {
  return PRICE_FIELDS.some((f) => rule[f] !== undefined && typeof rule[f] !== 'number')
}

function validRate(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 2 && v <= 20 ? v : USD_TO_CNY
}

export function rateFor(provider, model, usdToCny = USD_TO_CNY) {
  const p = typeof provider === 'string' ? provider : ''
  const m = typeof model === 'string' && model.length > 0 ? model : p
  const fx = validRate(usdToCny)
  for (const rule of RULES) {
    if (rule.provider !== '*' && rule.provider !== p) continue
    if (!rule.match.test(m)) continue
    if (!quotesInCny(rule)) return rule
    const resolved = { ...rule }
    for (const f of PRICE_FIELDS) {
      if (resolved[f] !== undefined && typeof resolved[f] !== 'number') {
        resolved[f] = resolved[f].cny / fx
      }
    }
    return resolved
  }
  return { label: '未知模型', in: 0, out: 0, cacheRead: 0, cacheWrite: 0, unpriced: true }
}

export function costOf(rate, tokens) {
  const perM = (n, price) => ((Number(n) || 0) * (Number(price) || 0)) / 1e6
  const cr = rate.cacheRead === undefined ? rate.in : rate.cacheRead
  return (
    perM(tokens?.input, rate.in) +
    perM(tokens?.output, rate.out) +
    perM(tokens?.cacheRead, cr) +
    perM(tokens?.cacheWrite, rate.cacheWrite ?? 0)
  )
}

export function callCost(provider, model, tokens, usdToCny = USD_TO_CNY) {
  const fx = validRate(usdToCny)
  const rate = rateFor(provider, model, fx)
  const usd = costOf(rate, tokens)
  return {
    label: rate.label,
    priced: rate.unpriced !== true,
    costUsd: usd,
    costCny: usd * fx,
  }
}

export function dayKey(ms) {
  const d = new Date(Number.isFinite(ms) ? ms : Date.now())
  const pad = (n) => (n < 10 ? '0' + String(n) : String(n))
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Summarize an array of usageCalls (for one session or across sessions). */
export function summarizeUsageCalls(usageCalls, usdToCny = USD_TO_CNY) {
  const fx = validRate(usdToCny)
  const byModel = new Map()
  let input = 0
  let output = 0
  let cacheRead = 0
  let cacheWrite = 0
  let reasoning = 0
  let calls = 0
  let costUsd = 0

  for (const c of Array.isArray(usageCalls) ? usageCalls : []) {
    if (!c || typeof c !== 'object') continue
    const inp = Number(c.input) || 0
    const out = Number(c.output) || 0
    const cr = Number(c.cacheRead) || 0
    const cw = Number(c.cacheWrite) || 0
    const rs = Number(c.reasoning) || 0
    const info = callCost(c.provider, c.model, { input: inp, output: out, cacheRead: cr, cacheWrite: cw }, fx)
    input += inp
    output += out
    cacheRead += cr
    cacheWrite += cw
    reasoning += rs
    calls += 1
    costUsd += info.costUsd

    const route = `${c.provider || ''}/${c.model || ''}`
    let row = byModel.get(info.label)
    if (!row) {
      row = {
        label: info.label,
        priced: info.priced,
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: 0,
        total: 0,
        calls: 0,
        costUsd: 0,
        costCny: 0,
        routes: [],
      }
      byModel.set(info.label, row)
    }
    row.input += inp
    row.output += out
    row.cacheRead += cr
    row.cacheWrite += cw
    row.reasoning += rs
    row.total += inp + out + cr + cw
    row.calls += 1
    row.costUsd += info.costUsd
    row.costCny = row.costUsd * fx
    if (route !== '/' && !row.routes.includes(route)) row.routes.push(route)
  }

  const total = input + output + cacheRead + cacheWrite
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    reasoning,
    total,
    calls,
    costUsd,
    costCny: costUsd * fx,
    usdToCny: fx,
    byModel: [...byModel.values()].sort((a, b) => b.costUsd - a.costUsd || b.total - a.total),
  }
}

/** Aggregate cost across multiple saved council sessions for the 度支费用 panel. */
export function aggregateSessionsCost(sessions, { days = 30, usdToCny = USD_TO_CNY, nowMs = Date.now() } = {}) {
  const fx = validRate(usdToCny)
  const limitDays = Number(days) > 0 ? Math.min(3650, Math.round(Number(days))) : 0
  const cutoffKey = limitDays > 0 ? dayKey(nowMs - (limitDays - 1) * 86400000) : ''

  const dayMap = new Map()
  const modelMap = new Map()
  const recentSessions = []
  let totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 0, calls: 0, sessions: 0, costUsd: 0, costCny: 0 }

  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s || typeof s !== 'object') continue
    const sTs = Date.parse(s.createdAt || '') || nowMs
    const sDay = dayKey(sTs)
    if (cutoffKey && sDay < cutoffKey) continue

    const callsArr = Array.isArray(s.usageCalls) ? s.usageCalls : []
    const sum = summarizeUsageCalls(callsArr, fx)
    totals.sessions += 1
    totals.input += sum.input
    totals.output += sum.output
    totals.cacheRead += sum.cacheRead
    totals.cacheWrite += sum.cacheWrite
    totals.reasoning += sum.reasoning
    totals.total += sum.total
    totals.calls += sum.calls
    totals.costUsd += sum.costUsd

    recentSessions.push({
      sessionId: s.sessionId,
      question: s.question || '',
      mode: s.mode || 'deep_debate',
      source: s.source || 'ui',
      createdAt: s.createdAt || '',
      totalTokens: sum.total,
      calls: sum.calls,
      costUsd: sum.costUsd,
      costCny: sum.costCny,
    })

    for (const c of callsArr) {
      const cDay = dayKey(Number(c.tsMs) || sTs)
      if (cutoffKey && cDay < cutoffKey) continue
      const inp = Number(c.input) || 0
      const out = Number(c.output) || 0
      const cr = Number(c.cacheRead) || 0
      const cw = Number(c.cacheWrite) || 0
      const rs = Number(c.reasoning) || 0
      const info = callCost(c.provider, c.model, { input: inp, output: out, cacheRead: cr, cacheWrite: cw }, fx)
      const route = `${c.provider || ''}/${c.model || ''}`

      let dRow = dayMap.get(cDay)
      if (!dRow) {
        dRow = { date: cDay, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 0, calls: 0, sessionIds: new Set(), costUsd: 0, costCny: 0 }
        dayMap.set(cDay, dRow)
      }
      dRow.input += inp
      dRow.output += out
      dRow.cacheRead += cr
      dRow.cacheWrite += cw
      dRow.reasoning += rs
      dRow.total += inp + out + cr + cw
      dRow.calls += 1
      dRow.sessionIds.add(s.sessionId)
      dRow.costUsd += info.costUsd
      dRow.costCny = dRow.costUsd * fx

      let mRow = modelMap.get(info.label)
      if (!mRow) {
        mRow = { label: info.label, priced: info.priced, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 0, calls: 0, costUsd: 0, costCny: 0, routes: [] }
        modelMap.set(info.label, mRow)
      }
      mRow.input += inp
      mRow.output += out
      mRow.cacheRead += cr
      mRow.cacheWrite += cw
      mRow.reasoning += rs
      mRow.total += inp + out + cr + cw
      mRow.calls += 1
      mRow.costUsd += info.costUsd
      mRow.costCny = mRow.costUsd * fx
      if (route !== '/' && !mRow.routes.includes(route)) mRow.routes.push(route)
    }
  }

  totals.costCny = totals.costUsd * fx
  const byDay = [...dayMap.values()]
    .map(({ sessionIds, ...rest }) => ({ ...rest, sessions: sessionIds.size }))
    .sort((a, b) => (a.date < b.date ? 1 : -1))
  const byModel = [...modelMap.values()].sort((a, b) => b.costUsd - a.costUsd || b.total - a.total)
  recentSessions.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))

  return {
    days: limitDays,
    pricesAsOf: PRICES_AS_OF,
    peakMultiplier: PEAK_MULTIPLIER,
    totals,
    byDay,
    byModel,
    recentSessions: recentSessions.slice(0, 30),
  }
}

// ------------------------------------------------ shared FX rate cache

let cachedRate = null

async function readRateFile(file) {
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'))
    if (parsed && typeof parsed.rate === 'number' && Number.isFinite(parsed.rate) && parsed.rate >= 2 && parsed.rate <= 20 && Number.isFinite(parsed.fetchedAt)) {
      return { value: parsed.rate, source: String(parsed.source || 'cache'), fetchedAt: parsed.fetchedAt, isFallback: false }
    }
  } catch { /* absent */ }
  return null
}

/**
 * Resolve USD->CNY rate, preferring `dshx-token-cost`'s shared cache so both
 * panels report identical yuan figures.
 */
export async function resolveExchangeRate({ dataDir, allowFetch = false } = {}) {
  const now = Date.now()
  if (cachedRate && !cachedRate.isFallback && now - cachedRate.fetchedAt < RATE_TTL_MS) {
    return cachedRate
  }

  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const tokenCostRateFile = path.join(dshHome, 'dshx-token-cost', 'rate.json')
  const ownRateFile = dataDir ? path.join(dataDir, 'rate.json') : path.join(dshHome, 'dshx-agora-council', 'rate.json')

  const shared = await readRateFile(tokenCostRateFile)
  if (shared && now - shared.fetchedAt < RATE_TTL_MS) {
    cachedRate = shared
    return shared
  }
  const own = await readRateFile(ownRateFile)
  if (own && now - own.fetchedAt < RATE_TTL_MS) {
    cachedRate = own
    return own
  }

  if (allowFetch && typeof fetch === 'function') {
    const sources = [
      { name: 'er-api', url: 'https://open.er-api.com/v6/latest/USD', pick: (p) => Number(p?.rates?.CNY) },
      { name: 'frankfurter', url: 'https://api.frankfurter.app/latest?from=USD&to=CNY', pick: (p) => Number(p?.rates?.CNY) },
    ]
    for (const src of sources) {
      try {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 5000)
        const res = await fetch(src.url, { signal: ctrl.signal })
        clearTimeout(timer)
        if (!res.ok) continue
        const rate = src.pick(await res.json())
        if (Number.isFinite(rate) && rate >= 2 && rate <= 20) {
          const entry = { value: rate, source: src.name, fetchedAt: Date.now(), isFallback: false }
          cachedRate = entry
          try {
            await fs.mkdir(path.dirname(ownRateFile), { recursive: true })
            await fs.writeFile(ownRateFile + '.tmp', JSON.stringify({ rate, fetchedAt: entry.fetchedAt, source: src.name }), 'utf8')
            await fs.rename(ownRateFile + '.tmp', ownRateFile)
          } catch { /* ignore */ }
          return entry
        }
      } catch { /* try next */ }
    }
  }

  const stale = shared || own
  if (stale) {
    cachedRate = stale
    return stale
  }
  return { value: USD_TO_CNY, source: 'fallback', fetchedAt: null, isFallback: true }
}
