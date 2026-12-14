// dshx-agora-council — blind alias shuffle, fault-tolerant JSON parsers,
// Borda Count, four-criteria weighting, and Kendall's W concordance.

import crypto from 'node:crypto'
import { ALIASES } from './presets.js'

/** Separate `<think>...</think>` reasoning traces from main output. */
export function stripReasoningBlocks(text) {
  if (typeof text !== 'string' || !text) return { cleaned: '', reasoning: '' }
  const thinks = []
  const cleaned = text
    .replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner) => {
      const t = String(inner ?? '').trim()
      if (t) thinks.push(t)
      return ''
    })
    .trim()
  return { cleaned, reasoning: thinks.join('\n\n') }
}

/** Deterministic Fisher-Yates shuffle seeded by SHA-256 of sessionId. */
export function assignBlindAliases(seatIds, sessionSeed) {
  const pool = seatIds.map((_, i) => ALIASES[i] ?? `Option${i + 1}`)
  const hash = crypto.createHash('sha256').update(String(sessionSeed ?? '')).digest()
  let state = hash.readUInt32BE(0) ^ hash.readUInt32BE(4) ^ 0x9e3779b9
  const nextRand = () => {
    // xorshift32
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 0x100000000
  }
  const shuffled = [...pool]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  const map = {}
  seatIds.forEach((id, i) => { map[id] = shuffled[i] })
  return map
}

function tryParseJsonObject(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const repair = (s) => s.replace(/,\s*([}\]])/g, '$1')
  for (const candidate of [raw, repair(raw)]) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch { /* try next */ }
  }
  return null
}

/** Robustly extract a JSON object from an LLM response (fenced or inline). */
export function extractJsonObject(text) {
  const { cleaned } = stripReasoningBlocks(text)
  if (!cleaned) return null

  const fencedMatches = [...cleaned.matchAll(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/gi)]
  for (let i = fencedMatches.length - 1; i >= 0; i--) {
    const obj = tryParseJsonObject(fencedMatches[i][1])
    if (obj) return obj
  }

  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start !== -1 && end > start) {
    const obj = tryParseJsonObject(cleaned.slice(start, end + 1))
    if (obj) return obj
  }
  return null
}

function clampScore(val, fallback = 7.5) {
  const n = Number(val)
  if (!Number.isFinite(n)) return fallback
  return Math.round(Math.max(1, Math.min(10, n)) * 10) / 10
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function weightedCriteria(scores) {
  const logic = clampScore(scores?.logic, 7.5)
  const feasibility = clampScore(scores?.feasibility, 7.5)
  const risk_control = clampScore(scores?.risk_control, 7.5)
  const insight = clampScore(scores?.insight, 7.5)
  return Math.round((logic * 0.3 + feasibility * 0.3 + risk_control * 0.25 + insight * 0.15) * 100) / 100
}

/** Normalize ranking array or string (`Alpha > Gamma > Beta`) to complete valid alias order. */
export function normalizeRanking(rawRanking, validAliases) {
  const found = []
  const lookup = validAliases.map((a) => ({ lower: a.toLowerCase(), canonical: a, re: new RegExp(`\\b${escapeRegex(a.toLowerCase())}\\b`) }))
  let tokens = []
  if (Array.isArray(rawRanking)) {
    tokens = rawRanking.map((item) => String(item ?? ''))
  } else if (typeof rawRanking === 'string') {
    tokens = rawRanking.split(/[>›,\n;→-]+/)
  }
  for (const tok of tokens) {
    const lower = tok.toLowerCase()
    for (const entry of lookup) {
      if (entry.re.test(lower) && !found.includes(entry.canonical)) found.push(entry.canonical)
    }
  }
  for (const a of validAliases) {
    if (!found.includes(a)) found.push(a)
  }
  return found
}

function matchAlias(raw, validAliases) {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return null
  return validAliases.find((a) => s.includes(a.toLowerCase())) ?? null
}

/** Parse Phase 2 blind peer review JSON with resilient regex/baseline fallback. */
export function parsePeerReviewOutput(rawText, validAliases) {
  const obj = extractJsonObject(rawText)
  const critiquesByAlias = new Map()
  let ranking = []

  if (obj) {
    const rawEvals = Array.isArray(obj.evaluations) ? obj.evaluations : Array.isArray(obj.critiques) ? obj.critiques : []
    for (const item of rawEvals) {
      if (!item || typeof item !== 'object') continue
      const matched = matchAlias(item.alias ?? item.target, validAliases)
      if (!matched) continue
      const sc = item.scores && typeof item.scores === 'object' ? item.scores : item
      critiquesByAlias.set(matched, {
        targetAlias: matched,
        scores: {
          logic: clampScore(sc.logic, 7.5),
          feasibility: clampScore(sc.feasibility, 7.5),
          risk_control: clampScore(sc.risk_control, 7.5),
          insight: clampScore(sc.insight, 7.5),
        },
        merit: String(item.merit ?? item.strength ?? '').trim(),
        flaw: String(item.flaw ?? item.critique ?? item.weakness ?? '').trim(),
      })
    }
    if (obj.ranking !== undefined) ranking = normalizeRanking(obj.ranking, validAliases)
  }

  if (ranking.length === 0) {
    const m = String(rawText ?? '').match(/(?:RANKING|排序|排名)\s*[:：]\s*(.+)/i)
    ranking = normalizeRanking(m ? m[1] : String(rawText ?? ''), validAliases)
  }

  const n = Math.max(1, validAliases.length)
  const orderedCritiques = validAliases.map((alias, pos) => {
    const hit = critiquesByAlias.get(alias)
    if (hit) return hit
    const rankIdx = ranking.includes(alias) ? ranking.indexOf(alias) : pos
    const derived = Math.round((8.8 - (rankIdx / Math.max(1, n - 1)) * 2.2) * 10) / 10
    return {
      targetAlias: alias,
      scores: { logic: derived, feasibility: derived, risk_control: derived, insight: derived },
      merit: '思路比较清晰，给出了一定判断依据',
      flaw: '部分前提条件还需结合实际情况进一步核实',
    }
  })

  return { critiques: orderedCritiques, ranking }
}

/** Parse Phase 3 rebuttal JSON or graceful prose fallback. */
export function parseRebuttalOutput(rawText) {
  const { cleaned } = stripReasoningBlocks(rawText)
  const obj = extractJsonObject(cleaned)
  if (obj) {
    let action = String(obj.stance_action ?? 'INTEGRATE').toUpperCase().trim()
    if (!['DEFEND', 'INTEGRATE', 'PIVOT'].includes(action)) action = 'INTEGRATE'
    const rawConf = Number.parseInt(obj.confidence, 10)
    const confidence = Number.isFinite(rawConf) ? Math.max(10, Math.min(99, rawConf)) : 82
    return {
      stanceAction: action,
      keyRebuttal: String(obj.key_rebuttal ?? obj.rebuttal ?? '').trim(),
      concessions: String(obj.concessions ?? obj.integrated_points ?? '').trim(),
      refinedProposal: String(obj.refined_proposal ?? obj.proposal ?? cleaned).trim() || cleaned,
      confidence,
    }
  }
  return {
    stanceAction: 'INTEGRATE',
    keyRebuttal: '',
    concessions: '',
    refinedProposal: cleaned,
    confidence: 80,
  }
}

/** Parse Phase 4 final Borda vote JSON. */
export function parseFinalVoteOutput(rawText, validAliases) {
  const { cleaned } = stripReasoningBlocks(rawText)
  const obj = extractJsonObject(cleaned)
  const scoresByAlias = {}

  if (obj) {
    const ranking = normalizeRanking(obj.ranking ?? [], validAliases)
    const rawScores = obj.scores && typeof obj.scores === 'object' ? obj.scores : {}
    for (const [k, sc] of Object.entries(rawScores)) {
      const matched = matchAlias(k, validAliases)
      if (matched && sc && typeof sc === 'object') {
        scoresByAlias[matched] = {
          logic: clampScore(sc.logic, 8.0),
          feasibility: clampScore(sc.feasibility, 8.0),
          risk_control: clampScore(sc.risk_control, 8.0),
          insight: clampScore(sc.insight, 8.0),
        }
      }
    }
    const endorsed = matchAlias(obj.endorsed_alias, validAliases) ?? ranking[0] ?? validAliases[0] ?? ''
    return {
      ranking,
      scoresByAlias,
      endorsedAlias: endorsed,
      rationale: String(obj.rationale ?? '').trim(),
      caveat: String(obj.caveat ?? '').trim(),
    }
  }

  const ranking = normalizeRanking(cleaned, validAliases)
  return {
    ranking,
    scoresByAlias,
    endorsedAlias: ranking[0] ?? validAliases[0] ?? '',
    rationale: cleaned.slice(0, 260),
    caveat: '',
  }
}

const roundTo = (v, digits) => {
  const f = 10 ** digits
  return Math.round(v * f) / f
}

/**
 * Compute Borda Count, Multi-Criteria Weighted Averages, Kendall's W, and Consensus Index.
 *
 * Supports both full ballots and leave-one-out (LOO) ballots where each voter omits
 * their own proposal (`options.voterAliases`). Self-votes and self-scores are stripped
 * automatically when `voterAliases` is provided so models cannot inflate their own rank.
 */
export function computeConsensusScoreboard(aliases, aliasToSeat, rankings, criteriaMaps, options = {}) {
  const n = aliases.length
  const m = rankings.length
  if (n === 0) {
    return {
      leaderboard: [],
      kendallsW: 0,
      consensusIndex: 0,
      consensusLabel: '无数据',
      voterCount: 0,
      blindMode: 'full',
    }
  }

  const voterAliases = Array.isArray(options?.voterAliases) ? options.voterAliases : null
  const excludeSelf = Boolean(voterAliases && n >= 2 && options?.excludeSelf !== false)

  const bordaPoints = Object.fromEntries(aliases.map((a) => [a, 0]))
  const normBordaSums = Object.fromEntries(aliases.map((a) => [a, 0]))
  const rankSums = Object.fromEntries(aliases.map((a) => [a, 0]))
  const rankCounts = Object.fromEntries(aliases.map((a) => [a, 0]))
  const firstPlaceVotes = Object.fromEntries(aliases.map((a) => [a, 0]))
  const firstPlaceEligible = Object.fromEntries(aliases.map((a) => [a, 0]))

  let usedPartialBallot = false

  rankings.forEach((rList, ballotIdx) => {
    const selfAlias = excludeSelf ? voterAliases[ballotIdx] : null
    const eligibleAliases = selfAlias ? aliases.filter((a) => a !== selfAlias) : aliases
    if (eligibleAliases.length === 0) return
    if (eligibleAliases.length < n) usedPartialBallot = true

    const k = eligibleAliases.length
    const norm = normalizeRanking(rList, eligibleAliases)
    norm.forEach((alias, idx) => {
      rankSums[alias] += idx + 1
      rankCounts[alias] += 1
      bordaPoints[alias] += k - idx
      normBordaSums[alias] += k > 1 ? (k - 1 - idx) / (k - 1) : 0.5
      if (k >= 2) {
        firstPlaceEligible[alias] += 1
        if (idx === 0) firstPlaceVotes[alias] += 1
      }
    })
  })

  const dimAccum = Object.fromEntries(
    aliases.map((a) => [a, { logic: [], feasibility: [], risk_control: [], insight: [] }])
  )
  criteriaMaps.forEach((cmap, ballotIdx) => {
    if (!cmap || typeof cmap !== 'object') return
    const selfAlias = excludeSelf ? voterAliases[ballotIdx] : null
    for (const [alias, sc] of Object.entries(cmap)) {
      if (!dimAccum[alias] || !sc) continue
      if (selfAlias && alias === selfAlias) continue
      dimAccum[alias].logic.push(clampScore(sc.logic, 8.0))
      dimAccum[alias].feasibility.push(clampScore(sc.feasibility, 8.0))
      dimAccum[alias].risk_control.push(clampScore(sc.risk_control, 8.0))
      dimAccum[alias].insight.push(clampScore(sc.insight, 8.0))
    }
  })

  // Kendall's W:
  // - Full ballots: classical W = 12 * sum((R_i - R_bar)^2) / (M^2 * (N^3 - N))
  // - Leave-one-out ballots (N >= 3, k = N - 1): normalized variance of mean external ranks
  //   against the exact theoretical maximum S_max = N * (N + 1) * (N - 2)^2 / (12 * (N - 1))
  let kendallsW = 1.0
  if (m >= 2 && n >= 2) {
    if (!usedPartialBallot) {
      const rBar = (m * (n + 1)) / 2
      const sVal = aliases.reduce((acc, a) => acc + (rankSums[a] - rBar) ** 2, 0)
      const denom = m * m * (n * n * n - n)
      kendallsW = denom > 0 ? roundTo(Math.max(0, Math.min(1, (12 * sVal) / denom)), 3) : 1.0
    } else if (n >= 3) {
      const meanRanks = aliases.map((a) => (rankCounts[a] > 0 ? rankSums[a] / rankCounts[a] : n / 2))
      const grandMean = meanRanks.reduce((a, b) => a + b, 0) / n
      const sVal = meanRanks.reduce((acc, r) => acc + (r - grandMean) ** 2, 0)
      const sMax = (n * (n + 1) * (n - 2) * (n - 2)) / (12 * (n - 1))
      kendallsW = sMax > 0 ? roundTo(Math.max(0, Math.min(1, sVal / sMax)), 3) : 1.0
    } else {
      // N = 2 under LOO: each model scores the other (1 item per ballot, no pairwise ranking)
      kendallsW = 0.5
    }
  }

  const avg = (arr, fallback = 8.0) => (arr.length ? roundTo(arr.reduce((a, b) => a + b, 0) / arr.length, 2) : fallback)

  const leaderboard = aliases.map((alias) => {
    const seat = aliasToSeat[alias] ?? {}
    const rCount = rankCounts[alias]
    const averageRank = rCount > 0 ? roundTo(rankSums[alias] / rCount, 2) : n
    const bordaNormalized = rCount > 0 ? roundTo((normBordaSums[alias] / rCount) * 100, 1) : 50.0
    const dims = dimAccum[alias]
    const logic = avg(dims.logic)
    const feasibility = avg(dims.feasibility)
    const risk_control = avg(dims.risk_control)
    const insight = avg(dims.insight)
    const weighted = roundTo(logic * 0.3 + feasibility * 0.3 + risk_control * 0.25 + insight * 0.15, 2)
    // When N=2 under LOO, Borda is a flat 50 tie, so criteria scores drive the composite rank.
    const compositeScore = usedPartialBallot && n === 2
      ? roundTo(weighted * 10, 1)
      : roundTo(bordaNormalized * 0.55 + weighted * 10 * 0.45, 1)
    return {
      alias,
      seatId: seat.seatId ?? '',
      displayName: seat.displayName ?? alias,
      provider: seat.provider ?? '',
      model: seat.model ?? '',
      stanceName: seat.stanceName ?? '',
      bordaPoints: bordaPoints[alias],
      bordaNormalized,
      averageRank,
      firstPlaceVotes: firstPlaceVotes[alias],
      externalReviewCount: rCount,
      criteria: { logic, feasibility, risk_control, insight, weighted },
      compositeScore,
    }
  })

  leaderboard.sort((a, b) =>
    b.compositeScore - a.compositeScore || a.averageRank - b.averageRank || b.bordaPoints - a.bordaPoints
  )

  const topAlias = leaderboard[0]?.alias
  const topDenom = topAlias && firstPlaceEligible[topAlias] > 0 ? firstPlaceEligible[topAlias] : Math.max(1, m)
  const topShare = leaderboard.length ? leaderboard[0].firstPlaceVotes / topDenom : 0
  const consensusIndex = Math.round((kendallsW * 0.6 + topShare * 0.4) * 100)
  const consensusLabel =
    consensusIndex >= 80
      ? '高度共识 (Strong Convergence)'
      : consensusIndex >= 60
        ? '多数共识 (Majority Alignment)'
        : consensusIndex >= 40
          ? '良性分歧 (Productive Tension)'
          : '深度胶着 (High Divergence)'

  return {
    leaderboard,
    kendallsW,
    consensusIndex,
    consensusLabel,
    voterCount: m,
    blindMode: usedPartialBallot ? 'leave_one_out' : 'full',
  }
}
