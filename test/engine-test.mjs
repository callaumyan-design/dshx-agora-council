import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { applyRuleBasedSeatRoles } from '../presets.js'
import {
  assignBlindAliases,
  computeConsensusScoreboard,
  extractJsonObject,
  normalizeRanking,
  parseFinalVoteOutput,
  parsePeerReviewOutput,
  parseRebuttalOutput,
  stripReasoningBlocks,
} from '../scoring.js'
import { createCouncilToolRegistry, isPrivateIp, parseToolCalls, safeCalculate } from '../tools.js'
import { createStorage, renderDossierMarkdown } from '../storage.js'
import { pickAutoSeats, runDeliberation } from '../engine.js'

let passed = 0
const ok = (cond, label) => {
  assert.ok(cond, label)
  passed += 1
}

// ------------------------------------------------------------------ scoring & parsers
{
  const { cleaned, reasoning } = stripReasoningBlocks('<think>step 1</think>\n结论是 A')
  ok(cleaned === '结论是 A' && reasoning === 'step 1', 'strip <think> block')

  const a1 = assignBlindAliases(['s1', 's2', 's3', 's4'], 'seed-42')
  const a2 = assignBlindAliases(['s1', 's2', 's3', 's4'], 'seed-42')
  ok(JSON.stringify(a1) === JSON.stringify(a2) && new Set(Object.values(a1)).size === 4, 'deterministic blind alias shuffle')

  const obj = extractJsonObject('说明\n```json\n{"a":1,"b":[2,3,],}\n```')
  ok(obj?.a === 1 && obj?.b?.length === 2, 'extractJsonObject repairs trailing commas')

  const rank = normalizeRanking('Gamma > Alpha > Beta', ['Alpha', 'Beta', 'Gamma'])
  ok(rank.join(',') === 'Gamma,Alpha,Beta', 'normalizeRanking string')

  const pr = parsePeerReviewOutput(
    '```json\n{"evaluations":[{"alias":"Alpha","scores":{"logic":9,"feasibility":8.5,"risk_control":8,"insight":9},"merit":"稳","flaw":"慢"}],"ranking":["Alpha","Beta"]}\n```',
    ['Alpha', 'Beta']
  )
  ok(pr.critiques.length === 2 && pr.critiques[0].merit === '稳' && pr.ranking[0] === 'Alpha', 'parsePeerReviewOutput fills missing alias')

  const reb = parseRebuttalOutput('```json\n{"stance_action":"pivot","key_rebuttal":"坚持底线","concessions":"接受成本测算","refined_proposal":"修正方案","confidence":91}\n```')
  ok(reb.stanceAction === 'PIVOT' && reb.confidence === 91 && reb.refinedProposal === '修正方案', 'parseRebuttalOutput')

  const vote = parseFinalVoteOutput('```json\n{"ranking":["Beta","Alpha"],"endorsed_alias":"Beta","rationale":"更务实","caveat":"注意现金流"}\n```', ['Alpha', 'Beta'])
  ok(vote.endorsedAlias === 'Beta' && vote.caveat === '注意现金流', 'parseFinalVoteOutput')

  // Unanimous ranking => Kendall's W === 1.0, consensusIndex === 100
  const sb = computeConsensusScoreboard(
    ['Alpha', 'Beta', 'Gamma'],
    { Alpha: { seatId: 's1', displayName: 'M1' }, Beta: { seatId: 's2', displayName: 'M2' }, Gamma: { seatId: 's3', displayName: 'M3' } },
    [['Beta', 'Alpha', 'Gamma'], ['Beta', 'Alpha', 'Gamma'], ['Beta', 'Alpha', 'Gamma']],
    [
      { Alpha: { logic: 8, feasibility: 8, risk_control: 8, insight: 8 }, Beta: { logic: 9.5, feasibility: 9, risk_control: 9, insight: 9 }, Gamma: { logic: 7, feasibility: 7, risk_control: 7, insight: 7 } },
    ]
  )
  ok(sb.kendallsW === 1 && sb.consensusIndex === 100 && sb.leaderboard[0].alias === 'Beta', 'unanimous Borda + Kendall W = 1')

  // Leave-one-out blind review strips self-votes & self-scores even if model tries to self-promote
  const looSb = computeConsensusScoreboard(
    ['Alpha', 'Beta', 'Gamma'],
    { Alpha: { seatId: 's1', displayName: 'M1' }, Beta: { seatId: 's2', displayName: 'M2' }, Gamma: { seatId: 's3', displayName: 'M3' } },
    [
      ['Alpha', 'Beta', 'Gamma'], // Alpha tries to self-rank #1; after stripping Alpha => Beta > Gamma
      ['Beta', 'Alpha', 'Gamma'], // Beta tries to self-rank #1; after stripping Beta => Alpha > Gamma
      ['Gamma', 'Beta', 'Alpha'], // Gamma tries to self-rank #1; after stripping Gamma => Beta > Alpha
    ],
    [
      { Alpha: { logic: 10, feasibility: 10, risk_control: 10, insight: 10 }, Beta: { logic: 9, feasibility: 9, risk_control: 9, insight: 9 }, Gamma: { logic: 6, feasibility: 6, risk_control: 6, insight: 6 } },
      { Alpha: { logic: 8, feasibility: 8, risk_control: 8, insight: 8 }, Beta: { logic: 10, feasibility: 10, risk_control: 10, insight: 10 }, Gamma: { logic: 6, feasibility: 6, risk_control: 6, insight: 6 } },
      { Alpha: { logic: 8, feasibility: 8, risk_control: 8, insight: 8 }, Beta: { logic: 9, feasibility: 9, risk_control: 9, insight: 9 }, Gamma: { logic: 10, feasibility: 10, risk_control: 10, insight: 10 } },
    ],
    { voterAliases: ['Alpha', 'Beta', 'Gamma'], excludeSelf: true }
  )
  ok(
    looSb.blindMode === 'leave_one_out' &&
    looSb.kendallsW === 1 &&
    looSb.consensusIndex === 100 &&
    looSb.leaderboard[0].alias === 'Beta' &&
    looSb.leaderboard[0].criteria.logic === 9 &&
    looSb.leaderboard[2].alias === 'Gamma' &&
    looSb.leaderboard[2].criteria.logic === 6,
    'leave-one-out strips self-votes & self-scores and recovers exact W = 1'
  )
}

// ------------------------------------------------------------------ safe calculator & SSRF
{
  ok(Math.abs(safeCalculate('compound(100, 0.1, 2) - 121')) < 1e-6, 'compound()')
  ok(Math.abs(safeCalculate('pmt(0.01, 12, 12000) - 1066.185464')) < 1e-4, 'pmt()')
  ok(Math.abs(safeCalculate('2 ^ 3 ^ 2 - 512')) < 1e-9, 'right-associative power')
  ok(safeCalculate('pct(25, 200)') === 12.5, 'pct()')
  assert.throws(() => safeCalculate('process.exit(1)'), 'blocks arbitrary identifiers')
  assert.throws(() => safeCalculate('1 / 0'), 'blocks divide by zero')
  ok(isPrivateIp('127.0.0.1') && isPrivateIp('10.0.0.5') && isPrivateIp('192.168.1.1') && isPrivateIp('169.254.169.254') && isPrivateIp('::1'), 'private IPs blocked')
  ok(!isPrivateIp('93.184.216.34'), 'public IP allowed')

  const calls = parseToolCalls('先算一下 <tool_call>{"name":"calculate","arguments":{"expression":"3*7"}}</tool_call>')
  ok(calls.length === 1 && calls[0].name === 'calculate' && calls[0].arguments.expression === '3*7', 'parseToolCalls')
}

// ------------------------------------------------------------------ presets role assignment
{
  const { seats, assigned } = applyRuleBasedSeatRoles(
    [
      { seatId: 's1', provider: 'deepseek', model: 'deepseek-reasoner', displayName: 'DS', stanceId: 'auto' },
      { seatId: 's2', provider: 'anthropic', model: 'claude-4', displayName: 'Claude', stanceId: 'auto' },
      { seatId: 's3', provider: 'openai', model: 'gpt-5', displayName: 'GPT', stanceId: 'auto' },
    ],
    '微服务拆分还是单体架构？',
    '',
    'deep_debate',
    true
  )
  ok(assigned && new Set(seats.map((s) => s.stanceId)).size === 3, 'distinct auto-assigned stances')
}

// ------------------------------------------------------------------ full engine end-to-end tests
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dshx-agora-test-'))
const storage = createStorage(tmpDir, { maxSessions: 50 })

function makeMockCtx({ failModels = new Set(), emitToolOnce = false, slowMs = 5, slowModelMs = {}, webSearch = null, capturedCalls = null } = {}) {
  let toolFired = false
  return {
    ...(webSearch ? { web: { search: webSearch } } : {}),
    llm: {
      listProviders: () => [
        { id: 'deepseek', name: 'DeepSeek' },
        { id: 'qwencloud', name: 'Qwen' },
        { id: 'openai', name: 'OpenAI' },
      ],
      listModels: async (prov) => {
        if (prov === 'deepseek') return [{ id: 'deepseek-v4', name: 'DeepSeek V4' }]
        if (prov === 'qwencloud') return [{ id: 'qwen4-max', name: 'Qwen4 Max' }]
        if (prov === 'openai') return [{ id: 'gpt-6', name: 'GPT-6' }]
        return []
      },
      async *stream(opts) {
        const delay = Number.isFinite(slowModelMs[opts.model]) ? slowModelMs[opts.model] : slowMs
        if (delay > 0) {
          await new Promise((resolve) => {
            const t = setTimeout(resolve, delay)
            opts.signal?.addEventListener?.('abort', () => { clearTimeout(t); resolve() }, { once: true })
          })
        }
        if (opts.signal?.aborted) {
          yield { type: 'finish', reason: { kind: 'aborted' } }
          return
        }
        if (failModels.has(opts.model)) {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'MOCK_ERR', message: 'model down' } } }
          return
        }
        const sys = opts.messages.find((m) => m.role === 'system')?.content?.[0]?.text || ''
        const usr = opts.messages.filter((m) => m.role === 'user').at(-1)?.content?.[0]?.text || ''
        if (capturedCalls) capturedCalls.push({ model: opts.model, sys, usr })
        let text = ''
        if (sys.includes('分工协调员')) {
          text = JSON.stringify({
            seat_1: { stance_id: 'first_principles', role_title: '核心架构拆解', focus: '聚焦系统边界与复杂度' },
            seat_2: { stance_id: 'devils_advocate', role_title: '风险盲点挑刺', focus: '找出拆分的隐性运维代价' },
            seat_3: { stance_id: 'pragmatic_operator', role_title: '落地路径评估', focus: '评估小团队可执行节奏' },
          })
        } else if (sys.includes('事实预检索规划员')) {
          text = JSON.stringify({ queries: ['PostgreSQL vs TiDB 2026 benchmark', 'modular monolith migration cost'] })
        } else if (emitToolOnce && !toolFired && sys.includes('可用只读查证工具') && !usr.includes('工具查证返回结果')) {
          toolFired = true
          text = '<tool_call>{"name":"calculate","arguments":{"expression":"compound(100, 0.2, 3)"}}</tool_call>'
        } else if (sys.includes('匿名评审')) {
          text = '```json\n{"evaluations":[{"alias":"Alpha","scores":{"logic":8.5,"feasibility":8.8,"risk_control":8.2,"insight":8.4},"merit":"落地稳","flaw":"保守"},{"alias":"Beta","scores":{"logic":9.0,"feasibility":8.2,"risk_control":8.6,"insight":9.1},"merit":"洞察深","flaw":"偏复杂"},{"alias":"Gamma","scores":{"logic":8.0,"feasibility":8.5,"risk_control":8.0,"insight":7.8},"merit":"节奏快","flaw":"缺退路"}],"ranking":["Beta","Alpha","Gamma"]}\n```'
        } else if (sys.includes('不要盲目附和别人')) {
          text = '```json\n{"stance_action":"INTEGRATE","key_rebuttal":"坚持先模块化单体","concessions":"吸收监控与边界约束","refined_proposal":"采用模块化单体并预留清晰接口。","confidence":88}\n```'
        } else if (sys.includes('最终投票的评委')) {
          text = '```json\n{"ranking":["Beta","Alpha","Gamma"],"scores":{"Beta":{"logic":9.2,"feasibility":9.0,"risk_control":8.8,"insight":9.0},"Alpha":{"logic":8.6,"feasibility":8.8,"risk_control":8.5,"insight":8.4},"Gamma":{"logic":8.0,"feasibility":8.2,"risk_control":8.0,"insight":7.9}},"endorsed_alias":"Beta","rationale":"兼顾演进与成本","caveat":"必须守住模块边界"}\n```'
        } else if (sys.includes('决策顾问')) {
          text = '### 一、直接结论\n建议先采用模块化单体，待并发翻倍后再拆分。\n\n### 二、核心理由与权衡\n综合算清人力与运维账。'
        } else {
          text = `**${opts.model} 独立观点**：针对问题给出务实方案（含工具结果：${usr.includes('172.8') ? '172.8' : '无'}）。`
        }
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 80 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }
}

// 1. Auto seat picking maximizes diversity
{
  const auto = await pickAutoSeats(makeMockCtx(), 3)
  ok(auto.length === 3 && new Set(auto.map((s) => s.provider)).size === 3, 'pickAutoSeats picks 3 diverse providers')
}

// 2. Full 5-stage deep_debate with tools + persistence + markdown export
let firstSessionId = ''
{
  const events = []
  const session = await runDeliberation({
    ctx: makeMockCtx({ emitToolOnce: true }),
    storage,
    request: {
      question: '小团队应该先做模块化单体还是直接微服务？',
      context: '6 人后端团队，预算有限',
      mode: 'deep_debate',
      rebuttalRounds: 1,
      enableTools: true,
    },
    onEvent: (e) => events.push(e),
  })
  firstSessionId = session.sessionId
  ok(session.status === 'completed', 'deep_debate completes')
  ok(session.proposals.length === 3, '3 proposals generated')
  ok(session.peerReviews.length === 3, '3 blind peer reviews')
  ok(session.rebuttalRounds.length === 1 && session.rebuttalRounds[0].turns.length === 3, '1 rebuttal round')
  ok(session.finalVotes.length === 3, '3 final votes')
  ok(session.finalScoreboard.consensusIndex === 100 && session.finalScoreboard.kendallsW === 1, 'final scoreboard computed')
  ok(session.toolCalls.length === 1 && session.toolCalls[0].ok && session.toolCalls[0].output.includes('172.8'), 'universal <tool_call> executed & traced')
  ok(session.synthesis.content.includes('模块化单体'), 'chief arbiter synthesis generated')
  ok(session.metrics.totalTokens > 0 && session.metrics.totalCalls >= 13, 'metrics tracked')
  ok(events.some((e) => e.type === 'session_complete'), 'emitted session_complete')

  const loaded = await storage.getSession(firstSessionId)
  ok(loaded && loaded.sessionId === firstSessionId, 'persisted session reloadable')
  const md = renderDossierMarkdown(loaded)
  ok(md.includes('枢机决策白皮书') && md.includes('共识榜单') && md.includes('工具查证账本'), 'Markdown dossier complete')
}

// 3. Follow-up deliberation (fast_council) + tool query_past_decisions
{
  const prior = await storage.getSession(firstSessionId)
  const session = await runDeliberation({
    ctx: makeMockCtx(),
    storage,
    priorSession: prior,
    request: {
      question: '如果预算砍半、工期压到 4 周呢？',
      mode: 'fast_council',
      parentSessionId: prior.sessionId,
      skipCoordinator: true,
    },
  })
  ok(session.status === 'completed' && session.parentSessionId === firstSessionId, 'follow-up links parentSessionId')
  ok(session.rebuttalRounds.length === 0 && session.finalVotes.length === 0, 'fast_council skips rebuttal/vote')
  ok(session.context.includes('前序讨论背景'), 'follow-up injects prior synthesis')

  const reg = createCouncilToolRegistry({
    ctx: {
      web: {
        search: async ({ query, maxResults }) => ({
          content: 'Mock search summary for ' + query,
          sources: [{ title: 'Example Bench', url: 'https://example.com/bench', snippet: 'Postgres wins on simplicity', publishedAt: '2026-12-01' }],
          truncated: false,
        }),
      },
    },
    storage,
  })
  const res = await reg.execute('query_past_decisions', { query: '微服务', limit: 3 })
  ok(res.ok && res.output.includes('微服务'), 'query_past_decisions finds saved dossier')
  const webRes = await reg.execute('web_search', { query: 'Postgres vs TiDB', max_results: 3 })
  ok(webRes.ok && webRes.output.includes('Example Bench') && webRes.output.includes('外部网页'), 'web_search delegates to DSH ctx.web.search with untrusted-data notice')
  ok(reg.names().includes('web_search') && reg.names().includes('fetch_url'), 'web_search and fetch_url enabled by default when tools armed')
}

// 4. Red-Blue mode
{
  const session = await runDeliberation({
    ctx: makeMockCtx(),
    storage,
    request: { question: '是否全面重写老系统？', mode: 'red_blue', rebuttalRounds: 1 },
  })
  ok(session.seats[0].stanceId === 'blue_proponent' && session.seats[1].stanceId === 'red_prosecutor', 'red_blue enforces blue/red stances')
}

// 5. Graceful degradation: 1 healthy seat out of 3
{
  const session = await runDeliberation({
    ctx: makeMockCtx({ failModels: new Set(['qwen4-max', 'gpt-6']) }),
    storage,
    request: { question: '测试单席降级', mode: 'fast_council', skipCoordinator: true },
  })
  ok(session.status === 'completed' && session.synthesis.arbiterName.includes('单席真实结论'), 'single-seat graceful degradation')
}

// 6. Honest failure: 0 healthy seats (zero fake fallback)
{
  const session = await runDeliberation({
    ctx: makeMockCtx({ failModels: new Set(['deepseek-v4', 'qwen4-max', 'gpt-6']) }),
    storage,
    request: { question: '测试全席失败', mode: 'fast_council', skipCoordinator: true },
  })
  ok(session.status === 'error' && session.synthesis.failed === true && session.synthesis.content.includes('不会用模拟内容冒充'), 'all-seat failure reports honest error')
}

// 7. Abort / cancellation stops cleanly
{
  const ctrl = new AbortController()
  setTimeout(() => ctrl.abort(new Error('用户取消')), 15)
  const session = await runDeliberation({
    ctx: makeMockCtx({ slowMs: 30 }),
    storage,
    signal: ctrl.signal,
    request: { question: '测试中途取消', mode: 'deep_debate', skipCoordinator: true },
  })
  ok(session.status === 'stopped', 'abort produces stopped session')
}

// 8. v0.2 upgrades: random UI seatIds coordinator mapping + preflight shared facts + LOO prompts + arbiter real-name/leaderboard prompt
{
  const captured = []
  const searchQueries = []
  const session = await runDeliberation({
    ctx: makeMockCtx({
      capturedCalls: captured,
      webSearch: async ({ query }) => {
        searchQueries.push(query)
        if (query.includes('site:')) return { content: '', sources: [] }
        return {
          content: '',
          sources: [{ title: 'DB Benchmark 2026', url: 'https://example.org/db-bench', snippet: 'Single-node PostgreSQL handles up to 50k QPS before sharding is needed.' }],
        }
      },
    }),
    storage,
    request: {
      question: '小团队后台数据库该选 PostgreSQL 还是直接上分布式数据库？',
      mode: 'fast_council',
      enableTools: true,
      seats: [
        { seatId: 'seat_mxmx81cu_yrq', provider: 'deepseek', model: 'deepseek-v4', displayName: 'DeepSeek V4', stanceId: 'auto' },
        { seatId: 'seat_mxmx8283_w3x', provider: 'qwencloud', model: 'qwen4-max', displayName: 'Qwen4 Max', stanceId: 'auto' },
        { seatId: 'seat_mxmx84nm_ujp', provider: 'openai', model: 'gpt-6', displayName: 'GPT-6', stanceId: 'auto' },
      ],
    },
  })
  ok(session.rolesMeta?.source === 'coordinator' && session.rolesMeta.appliedCount === 3, 'coordinator maps canonical seat_1..N onto random UI seatIds')
  ok(session.seats[0].stanceName === '核心架构拆解' && session.seats[1].stanceName === '风险盲点挑刺', 'coordinator custom role_title applied to seats')
  ok(session.preflightFacts?.length === 2 && searchQueries.length === 2, 'preflight shared fact-check ran before Phase 1')
  const proposeCalls = captured.filter((c) => c.sys.includes('独立建议'))
  ok(proposeCalls.length === 3 && proposeCalls.every((c) => c.usr.includes('会前联网核实的共享参考资料') && c.usr.includes('example.org/db-bench')), 'ALL seats (including non-tool/ACP seats) receive shared preflight facts')
  const critiqueCalls = captured.filter((c) => c.sys.includes('匿名评审'))
  ok(critiqueCalls.length === 3 && session.initialScoreboard.blindMode === 'leave_one_out', 'Phase 2 runs leave-one-out blind critique')
  for (const s of session.seats) {
    const myCrit = critiqueCalls.find((c) => c.model === s.model)
    ok(myCrit && !myCrit.usr.includes(`## 方案 ${s.alias}`), `reviewer ${s.model} does NOT see own proposal (${s.alias}) in LOO critique`)
  }
  const arbiterCall = captured.find((c) => c.sys.includes('首席决策顾问'))
  ok(
    arbiterCall &&
    arbiterCall.sys.includes('严禁暴露盲评代号') &&
    arbiterCall.usr.includes('留一法盲评（已剔除自评）共识榜单') &&
    arbiterCall.usr.includes('DeepSeek V4') &&
    !arbiterCall.usr.includes('评方案 Alpha'),
    'Phase 5 chief arbiter receives leaderboard & real model names and bans raw aliases'
  )
}

// 9. web_search auto-simplifies failed site:/long query and retries once
{
  const seen = []
  const reg = createCouncilToolRegistry({
    ctx: {
      web: {
        search: async ({ query }) => {
          seen.push(query)
          if (query.includes('site:')) return { content: '', sources: [] }
          return { sources: [{ title: 'Postgres Scaling Guide', url: 'https://example.org/pg-scale', snippet: 'Vertical scaling guide' }] }
        },
      },
    },
    storage,
  })
  const res = await reg.execute('web_search', { query: 'site:example.org PostgreSQL vertical scaling limits benchmarks production 2026 extra' })
  ok(res.ok && seen.length === 2 && res.output.includes('已自动精简') && res.output.includes('Postgres Scaling Guide'), 'web_search auto-simplifies empty site:/long query and succeeds on retry')
}

// 10. Anti-straggler quorum grace timer skips slow seat cleanly without stalling council
{
  const events = []
  const started = Date.now()
  const session = await runDeliberation({
    ctx: makeMockCtx({ slowMs: 5, slowModelMs: { 'gpt-6': 4000 } }),
    storage,
    config: { stragglerGraceMs: 60 },
    request: {
      question: '测试慢席自动跳过保护',
      mode: 'fast_council',
      skipCoordinator: true,
    },
    onEvent: (e) => events.push(e),
  })
  const elapsed = Date.now() - started
  ok(session.status === 'completed' && elapsed < 2500, `straggler skipped quickly (${elapsed}ms) and deliberation still completed`)
  ok(events.some((e) => e.type === 'straggler_warning') && events.some((e) => e.type === 'phase_stragglers_skipped'), 'emitted straggler_warning and phase_stragglers_skipped')
  const skippedProp = session.proposals.find((p) => p.model === 'gpt-6')
  ok(skippedProp && skippedProp.failed && skippedProp.skipped === true, 'slow seat marked skipped=true')
}

await fs.rm(tmpDir, { recursive: true, force: true })
console.log(`engine-test: ${passed} assertions passed`)
