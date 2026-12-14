// dshx-agora-council — host half.
//
// Brings the complete Agora Council (枢机) multi-LLM deliberation engine inside
// DeepSeek Harness as a single native Cordis plugin — zero standalone binary,
// zero duplicate API key setup, zero writes to the main conversation log.
//
// ROUTES (same-origin, behind DSH's connection trust fence when present)
//
//   GET    /dshx-agora-council/models                 -> { groups, stances, protocols, defaults }
//   POST   /dshx-agora-council/deliberate             -> NDJSON stream of 5-stage deliberation events
//   POST   /dshx-agora-council/stop                   -> { ok, stopped }
//   POST   /dshx-agora-council/skip-phase             -> { ok, skipped, phase, skippedSeats }
//   GET    /dshx-agora-council/sessions               -> { sessions, activeRuns }
//   GET    /dshx-agora-council/session?id=<id>        -> full dossier JSON (or ?format=markdown)
//   DELETE /dshx-agora-council/session?id=<id>        -> { ok, deleted }
//   GET    /dshx-agora-council/pending?sessionId=<id> -> { questions: string[] } (consumes)
//
// COMMAND
//   /council [议题] — opens the right-sidebar panel and queues the topic (never sent to main chat).
//
// NATIVE AGENT TOOLS (when ctx.tools is available & config.enableAgentTools !== false)
//   agora_consult, agora_deliberate, agora_followup, agora_list_sessions, agora_get_dossier

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  PLUGIN_NAME,
  describeError,
  listAvailableModelGroups,
  runDeliberation,
} from './engine.js'
import { listProtocols, listStances, normalizeMode } from './presets.js'
import { aggregateSessionsCost, resolveExchangeRate } from './pricing.js'
import { createStorage, defaultDataDir, renderDossierMarkdown } from './storage.js'

export const name = PLUGIN_NAME
export const inject = ['webServer', 'sessions', 'llm']

/**
 * Dynamically resolve `@deepseek-ai/dsh-tools`'s `defineTool` from either standard
 * module resolution or the active DSH desktop host installation directory.
 */
async function loadDefineTool() {
  try {
    const mod = await import('@deepseek-ai/dsh-tools')
    if (typeof mod?.defineTool === 'function') return mod.defineTool
  } catch { /* fallback to host install path */ }
  const argvPaths = (process.argv || []).filter((a) => typeof a === 'string' && a.includes('@deepseek-ai'))
  for (const p of argvPaths) {
    const idx = p.lastIndexOf('@deepseek-ai')
    if (idx === -1) continue
    const candidate = path.join(p.slice(0, idx), '@deepseek-ai', 'dsh-tools', 'lib', 'index.js')
    if (fs.existsSync(candidate)) {
      try {
        const mod = await import(pathToFileURL(candidate).href)
        if (typeof mod?.defineTool === 'function') return mod.defineTool
      } catch { /* try next */ }
    }
  }
  return null
}

export const BASE = '/dshx-agora-council'
const MAX_BODY_BYTES = 4 * 1024 * 1024
const MAX_QUESTION_CHARS = 40000
const MAX_TOOL_SNIPPET = 1500
const PENDING_TTL_MS = 5 * 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ------------------------------------------------ main-session transcript helper

export function idCandidates(sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 200) return []
  const out = [sessionId]
  const bare = sessionId.startsWith('session-') ? sessionId.slice(8) : sessionId
  if (UUID.test(bare)) {
    for (const id of ['session-' + bare.toLowerCase(), bare.toLowerCase()]) {
      if (!out.includes(id)) out.push(id)
    }
  }
  return out
}

function clip(text, max) {
  const s = String(text ?? '')
  return s.length > max ? s.slice(0, max) + ` …（截断，共 ${s.length} 字）` : s
}

function blocksText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    else if (block?.type === 'image') parts.push('[图片]')
    else if (block?.type === 'file') parts.push('[文件' + (block.name ? ' ' + block.name : '') + ']')
  }
  return parts.join('\n')
}

/** Render a DSH session's visible messages as plain text without system prompt or raw reasoning. */
export function renderTranscript(messages, maxChars) {
  if (!Array.isArray(messages) || maxChars <= 0) return ''
  const lines = []
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue
    if (message.role === 'user') {
      const text = blocksText(message.content).trim()
      if (text) lines.push('【用户】\n' + text)
    } else if (message.role === 'assistant') {
      const parts = []
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block?.type === 'text' && block.text?.trim()) parts.push(block.text.trim())
        else if (block?.type === 'tool-call') {
          const argStr = typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments ?? {})
          parts.push(`[调用工具 ${block.name ?? '?'} ${clip(argStr, 300)}]`)
        }
      }
      if (parts.length) lines.push('【助手】\n' + parts.join('\n'))
    } else if (message.role === 'tool') {
      const text = blocksText(message.content).trim()
      lines.push('【工具结果】\n' + (text ? clip(text, MAX_TOOL_SNIPPET) : '(无文本)'))
    }
  }
  let out = lines.join('\n\n')
  if (out.length > maxChars) out = '…（更早的内容已省略）\n' + out.slice(out.length - maxChars)
  return out
}

// ------------------------------------------------ pending /council handoff queue

const pending = new Map()

export function pushPending(sessionId, question) {
  const now = Date.now()
  const list = (pending.get(sessionId) ?? []).filter((item) => now - item.at < PENDING_TTL_MS)
  list.push({ question, at: now })
  pending.set(sessionId, list.slice(-5))
}

export function takePending(ids) {
  const now = Date.now()
  const out = []
  for (const id of ids) {
    const list = pending.get(id)
    if (!list) continue
    pending.delete(id)
    for (const item of list) if (now - item.at < PENDING_TTL_MS) out.push(item.question)
  }
  return out
}

// ------------------------------------------------ HTTP helpers

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

function sendText(res, status, text, contentType = 'text/markdown; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store', ...extraHeaders })
  res.end(text)
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

function rejectedBy(ctx, req, res) {
  let connection
  try { connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined } catch { connection = undefined }
  if (!connection || typeof connection.requestRejection !== 'function') return false
  const status = connection.requestRejection(req)
  if (status === undefined) return false
  res.statusCode = status
  res.end()
  return true
}

// ------------------------------------------------ handlers

export function createHandlers(ctx, getConfig, storage, logger) {
  const activeRuns = new Map()

  const controller = () => {
    try { return ctx.get?.('sessionController') ?? ctx.sessionController } catch { return undefined }
  }

  async function resolveSession(sessionId) {
    const ids = idCandidates(sessionId)
    for (const id of ids) {
      const live = ctx.sessions?.get?.(id)
      if (live !== undefined) return live
    }
    const facade = controller()
    if (!facade || typeof facade.resolveAgent !== 'function') {
      throw new Error('主对话尚未载入，请先打开一个对话。')
    }
    let lastError
    for (const id of ids) {
      try {
        const result = await facade.resolveAgent(id)
        if (result?.agent?.session !== undefined) return result.agent.session
        if (result && 'error' in result) lastError = result.error
      } catch (error) { lastError = error }
    }
    throw new Error('无法载入主对话：' + describeError(lastError))
  }

  return {
    activeRuns,

    async models(req, res) {
      if ((req.method ?? 'GET') !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const groups = await listAvailableModelGroups(ctx)
      const cfg = getConfig()
      sendJson(res, 200, {
        groups,
        stances: listStances(),
        protocols: listProtocols(),
        defaults: {
          mode: cfg.defaultMode,
          rebuttalRounds: cfg.defaultRebuttalRounds,
          enableWebSearchTool: cfg.enableWebSearchTool,
          enableFetchUrlTool: cfg.enableFetchUrlTool,
        },
      })
    },

    async deliberate(req, res) {
      if ((req.method ?? 'GET') !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
      const body = await readBody(req)
      const question = typeof body.question === 'string' ? body.question.trim() : ''
      if (!question) return sendJson(res, 400, { error: '议题不能为空' })
      if (question.length > MAX_QUESTION_CHARS) return sendJson(res, 400, { error: '议题太长' })

      const cfg = getConfig()
      let priorSession = null
      if (typeof body.parentSessionId === 'string' && body.parentSessionId.trim()) {
        priorSession = await storage.getSession(body.parentSessionId.trim())
        if (!priorSession) return sendJson(res, 404, { error: '未找到前序卷宗：' + body.parentSessionId })
      }

      let transcript = ''
      if (body.withContext === true && typeof body.dshSessionId === 'string' && body.dshSessionId.trim()) {
        try {
          const session = await resolveSession(body.dshSessionId)
          transcript = renderTranscript(session.deriveMessages(), cfg.maxContextChars)
        } catch (error) {
          return sendJson(res, 400, { error: describeError(error) })
        }
      }

      const runId = `run_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
      const abort = new AbortController()
      const runEntry = {
        runId,
        question: question.slice(0, 120),
        startedAt: Date.now(),
        abort,
        phaseController: null,
      }
      activeRuns.set(runId, runEntry)

      const onClose = () => {
        if (!res.writableEnded) abort.abort(new Error('客户端已断开'))
      }
      res.on?.('close', onClose)

      res.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      })
      const emit = (ev) => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(JSON.stringify(ev) + '\n')
        }
      }

      emit({ type: 'run_started', runId, contextChars: transcript.length })
      const heartbeat = setInterval(() => emit({ type: 'ping', ts: Date.now() }), 15000)
      heartbeat.unref?.()

      try {
        await runDeliberation({
          ctx,
          storage,
          config: cfg,
          priorSession,
          signal: abort.signal,
          onEvent: emit,
          onPhaseController: (ctrl) => { runEntry.phaseController = ctrl },
          request: {
            question,
            context: typeof body.context === 'string' ? body.context.slice(0, 30000) : '',
            transcript,
            mode: normalizeMode(body.mode || cfg.defaultMode),
            rebuttalRounds: body.rebuttalRounds,
            seats: Array.isArray(body.seats) ? body.seats : undefined,
            arbiter: body.arbiter && typeof body.arbiter === 'object' ? body.arbiter : undefined,
            autoAssignRoles: body.autoAssignRoles !== false,
            skipCoordinator: body.skipCoordinator === true,
            skipFactCheck: body.skipFactCheck === true,
            enableTools: body.enableTools === true,
            parentSessionId: priorSession?.sessionId || null,
            dshSessionId: typeof body.dshSessionId === 'string' ? body.dshSessionId : null,
            source: 'ui',
          },
        })
      } catch (error) {
        logger?.warn?.('deliberate failed: %s', describeError(error))
        emit({ type: 'error', message: describeError(error) })
      } finally {
        clearInterval(heartbeat)
        activeRuns.delete(runId)
        res.off?.('close', onClose)
        if (!res.writableEnded) res.end()
      }
    },

    async stop(req, res) {
      if ((req.method ?? 'GET') !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
      const body = await readBody(req)
      const runId = typeof body.runId === 'string' ? body.runId.trim() : ''
      if (!runId) {
        let count = 0
        for (const item of activeRuns.values()) { item.abort.abort(new Error('用户已停止')); count++ }
        return sendJson(res, 200, { ok: true, stopped: count })
      }
      const run = activeRuns.get(runId)
      if (!run) return sendJson(res, 200, { ok: true, stopped: 0 })
      run.abort.abort(new Error('用户已停止'))
      return sendJson(res, 200, { ok: true, stopped: 1 })
    },

    async skipPhase(req, res) {
      if ((req.method ?? 'GET') !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
      const body = await readBody(req)
      const runId = typeof body.runId === 'string' ? body.runId.trim() : ''
      const run = runId ? activeRuns.get(runId) : [...activeRuns.values()][0]
      if (!run) return sendJson(res, 404, { ok: false, error: '当前没有运行中的议事会话' })
      if (!run.phaseController || typeof run.phaseController.skip !== 'function') {
        return sendJson(res, 409, { ok: false, error: '当前阶段不支持跳过慢席' })
      }
      const result = run.phaseController.skip()
      return sendJson(res, result.ok ? 200 : 409, result)
    },

    async sessions(req, res) {
      if ((req.method ?? 'GET') !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      const limit = Number(url.searchParams.get('limit') || 50)
      const sessions = await storage.listSessions(limit)
      const running = [...activeRuns.values()].map(({ runId, question, startedAt }) => ({ runId, question, startedAt }))
      sendJson(res, 200, { sessions, activeRuns: running })
    },

    async session(req, res) {
      const method = req.method ?? 'GET'
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      const id = (url.searchParams.get('id') || '').trim()
      if (!id) return sendJson(res, 400, { error: '缺少 id 参数' })
      if (method === 'DELETE') {
        const deleted = await storage.deleteSession(id)
        return sendJson(res, 200, { ok: true, deleted })
      }
      if (method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const item = await storage.getSession(id)
      if (!item) return sendJson(res, 404, { error: '卷宗不存在' })
      if (url.searchParams.get('format') === 'markdown') {
        const md = renderDossierMarkdown(item)
        return sendText(res, 200, md, 'text/markdown; charset=utf-8', {
          'content-disposition': `attachment; filename="${id}.md"`,
        })
      }
      return sendJson(res, 200, { session: item })
    },

    async pending(req, res) {
      if ((req.method ?? 'GET') !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      sendJson(res, 200, { questions: takePending(idCandidates(url.searchParams.get('sessionId') ?? '')) })
    },

    async cost(req, res) {
      if ((req.method ?? 'GET') !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      const daysParam = url.searchParams.get('days')
      const days = daysParam === 'all' || daysParam === '0' ? 0 : Math.max(1, Math.min(365, Number(daysParam) || 30))
      const force = url.searchParams.get('force') === '1'
      const rate = await resolveExchangeRate({ dataDir: storage.dataDir, allowFetch: force || true })
      const allSessions = await storage.loadAllSessions()
      const report = aggregateSessionsCost(allSessions, { days, usdToCny: rate.value })
      sendJson(res, 200, { rate, ...report })
    },
  }
}

// ------------------------------------------------ /council command

export function commandDefinition() {
  return {
    name: 'council',
    description: '枢机议事：召集多个 AI 独立立论、匿名盲评、多轮交锋并给出综合裁决',
    input: { hint: '[议题] —— 不填则只打开枢机议事面板' },
    recordInput: false,
    handler({ agent, rawInput }) {
      const question = String(rawInput ?? '').trim()
      const sessionId = agent?.session?.id ?? agent?.id
      if (question && typeof sessionId === 'string') pushPending(sessionId, question.slice(0, MAX_QUESTION_CHARS))
      return {
        kind: 'success',
        text: question ? '↗ 已提交至右侧「枢机议事」面板（不写入主对话）' : '↗ 已打开右侧「枢机议事」面板',
      }
    },
  }
}

// ------------------------------------------------ native DSH Agent tools

const AGENT_TOOL_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sessionId: { type: 'string', required: true },
    consensusIndex: { type: 'number', required: true },
    kendallsW: { type: 'number', required: true },
    markdown: { type: 'string', required: true },
  },
}

const LIST_TOOL_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    count: { type: 'integer', required: true },
    markdown: { type: 'string', required: true },
  },
}

const SEAT_PARAM_ITEMS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    provider: { type: 'string', required: true, description: 'DSH LLM provider id (e.g. deepseek, qwencloud, openai).' },
    model: { type: 'string', required: true, description: 'Model id under that provider.' },
    stanceId: { type: 'string', description: 'Optional cognitive lens id (auto / first_principles / devils_advocate / pragmatic_operator / quant_risk / long_term_strategist / user_humanist).' },
  },
}

function summarizeCouncilResultForAgent(session) {
  const sb = session.finalScoreboard || session.initialScoreboard || { consensusIndex: 0, kendallsW: 0, leaderboard: [] }
  const lines = []
  lines.push(`# 枢机多模型裁决结论（\`${session.sessionId}\`）`)
  lines.push('')
  lines.push(`- **协议**：\`${session.mode}\` ｜ **共识指数**：**${sb.consensusIndex}%**（Kendall's W = ${sb.kendallsW}）｜ **参与席位**：${(session.seats || []).map((s) => `${s.displayName}(${s.stanceName})`).join('、')}`)
  lines.push('')
  lines.push(session.synthesis?.content || '（无综合结论）')
  if (sb.leaderboard?.length) {
    lines.push('')
    lines.push('### 盲评共识排名')
    sb.leaderboard.forEach((row, idx) => {
      lines.push(`${idx + 1}. **${row.displayName}**（代号 ${row.alias} · ${row.stanceName}）— 综合分 **${row.compositeScore}**，Borda ${row.bordaPoints}，首推票 ${row.firstPlaceVotes}`)
    })
  }
  return {
    sessionId: session.sessionId,
    consensusIndex: sb.consensusIndex ?? 0,
    kendallsW: sb.kendallsW ?? 0,
    markdown: lines.join('\n'),
  }
}

export function buildAgentToolSpecs(ctx, getConfig, storage) {
  let activeDepth = 0

  async function runCouncilFromTool(request, signal, priorSession = null) {
    if (activeDepth >= 1) {
      throw new Error('检测到枢机议事递归调用，已由防环路保护拦截。')
    }
    activeDepth += 1
    try {
      const session = await runDeliberation({
        ctx,
        storage,
        config: getConfig(),
        priorSession,
        signal,
        request: { ...request, source: 'agent_tool' },
      })
      return summarizeCouncilResultForAgent(session)
    } finally {
      activeDepth = Math.max(0, activeDepth - 1)
    }
  }

  return [
    {
      name: 'agora_consult',
      description: '召集 DeepSeek Harness 中已配置的多个 AI 模型进行快速匿名盲评合议（fast_council：独立立论 → 匿名互评 → 综合裁决），适合获取高质量多模型第二意见与盲点校验。自动保存卷宗至枢机历史面板。',
      parameters: {
        question: { type: 'string', required: true, description: '需要多模型讨论的具体决策问题或技术/商业议题。' },
        context: { type: 'string', description: '可选的背景事实、约束条件、预算/时间限制。' },
        seats: { type: 'array', items: SEAT_PARAM_ITEMS, description: '可选：指定参会席位列表（留空则自动从当前 DSH 可用模型中挑选异构阵容）。' },
        enableTools: { type: 'boolean', description: '是否启用只读查证工具（数学计算/时间/历史档案），默认 false。' },
      },
      output: { schema: AGENT_TOOL_OUTPUT, render: (_args, value) => [{ type: 'text', text: value.markdown }] },
      timeoutMs: 10 * 60 * 1000,
      async execute(args, exec) {
        return await runCouncilFromTool({
          question: args.question,
          context: args.context || '',
          mode: 'fast_council',
          rebuttalRounds: 0,
          seats: args.seats,
          enableTools: Boolean(args.enableTools),
          autoAssignRoles: true,
        }, exec?.signal)
      },
    },
    {
      name: 'agora_deliberate',
      description: '发起完整五阶段多模型深度思辨（deep_debate）或红蓝对抗（red_blue）：独立立论 → 匿名交叉质询 → 多轮反驳修正 → 博达共识投票 → 首席枢机决策白皮书。适合架构选型、战略取舍、高风险 Go/No-Go 拍板。',
      parameters: {
        question: { type: 'string', required: true, description: '核心决策问题。' },
        context: { type: 'string', description: '背景、约束、数字与目标。' },
        mode: { type: 'string', enum: ['deep_debate', 'red_blue', 'fast_council'], description: '思辨模式：deep_debate（默认）、red_blue（红蓝对抗）或 fast_council。' },
        rebuttalRounds: { type: 'integer', description: '交锋反驳轮数（1-3，默认 1）。' },
        seats: { type: 'array', items: SEAT_PARAM_ITEMS, description: '可选：显式指定参会席位；留空自动编排。' },
        enableTools: { type: 'boolean', description: '是否允许席位调用只读查证工具，默认 false。' },
      },
      output: { schema: AGENT_TOOL_OUTPUT, render: (_args, value) => [{ type: 'text', text: value.markdown }] },
      timeoutMs: 15 * 60 * 1000,
      async execute(args, exec) {
        return await runCouncilFromTool({
          question: args.question,
          context: args.context || '',
          mode: normalizeMode(args.mode || 'deep_debate'),
          rebuttalRounds: args.rebuttalRounds ?? 1,
          seats: args.seats,
          enableTools: Boolean(args.enableTools),
          autoAssignRoles: true,
        }, exec?.signal)
      },
    },
    {
      name: 'agora_followup',
      description: '基于某次已完成的枢机卷宗（sessionId）追加新约束或追问，发起增量再博弈并更新决策建议。',
      parameters: {
        parentSessionId: { type: 'string', required: true, description: '前序枢机卷宗编号（如 agc_...）。' },
        question: { type: 'string', required: true, description: '新增约束条件或追问内容（例如“预算砍半”“周期压缩至 6 周”）。' },
        context: { type: 'string', description: '可选的额外补充信息。' },
        mode: { type: 'string', enum: ['fast_council', 'deep_debate', 'red_blue'], description: '再博弈模式，默认 fast_council。' },
      },
      output: { schema: AGENT_TOOL_OUTPUT, render: (_args, value) => [{ type: 'text', text: value.markdown }] },
      timeoutMs: 12 * 60 * 1000,
      async execute(args, exec) {
        const prior = await storage.getSession(args.parentSessionId)
        if (!prior) throw new Error('未找到指定的前序卷宗：' + args.parentSessionId)
        return await runCouncilFromTool({
          question: args.question,
          context: args.context || '',
          mode: normalizeMode(args.mode || 'fast_council'),
          rebuttalRounds: args.mode === 'fast_council' ? 0 : 1,
          parentSessionId: prior.sessionId,
          autoAssignRoles: true,
        }, exec?.signal, prior)
      },
    },
    {
      name: 'agora_list_sessions',
      description: '列出本机已保存的枢机（Agora Council）历史决策卷宗列表（编号、议题、模式、共识指数与摘要）。',
      parameters: {
        query: { type: 'string', description: '可选关键词过滤。' },
        limit: { type: 'integer', description: '返回条数上限（1-20，默认 10）。' },
      },
      output: { schema: LIST_TOOL_OUTPUT, render: (_args, value) => [{ type: 'text', text: value.markdown }] },
      deferLoading: true,
      isConcurrencySafe: () => true,
      async execute(args) {
        const limit = Math.max(1, Math.min(20, Number(args?.limit ?? 10) || 10))
        const items = args?.query
          ? await storage.searchSessions(args.query, limit)
          : await storage.listSessions(limit)
        if (!items.length) return { count: 0, markdown: '暂无匹配的枢机历史卷宗。' }
        const lines = items.map(
          (s, i) => `${i + 1}. \`${s.sessionId}\` · [${s.mode}] **${s.question}**（共识 ${s.consensusIndex}%，${s.createdAt?.slice(0, 16) ?? ''}）`
        )
        return { count: items.length, markdown: lines.join('\n') }
      },
    },
    {
      name: 'agora_get_dossier',
      description: '读取指定枢机卷宗编号的完整 Markdown 决策白皮书（含共识榜单、独立立论、匿名挑刺与交锋记录）。',
      parameters: {
        sessionId: { type: 'string', required: true, description: '卷宗编号（如 agc_...）。' },
      },
      output: { schema: AGENT_TOOL_OUTPUT, render: (_args, value) => [{ type: 'text', text: value.markdown }] },
      deferLoading: true,
      isConcurrencySafe: () => true,
      async execute(args) {
        const session = await storage.getSession(args.sessionId)
        if (!session) throw new Error('卷宗不存在：' + args.sessionId)
        const sb = session.finalScoreboard || session.initialScoreboard || {}
        return {
          sessionId: session.sessionId,
          consensusIndex: sb.consensusIndex ?? 0,
          kendallsW: sb.kendallsW ?? 0,
          markdown: renderDossierMarkdown(session),
        }
      },
    },
  ]
}

// ------------------------------------------------ Cordis plugin apply

export function apply(ctx, config = {}) {
  const logger = (() => { try { return ctx.logger?.(name) } catch { return undefined } })()
  const num = (v, d) => (Number.isSafeInteger(v) && v >= 0 ? v : d)
  const live = {
    defaultMode: normalizeMode(config.defaultMode || 'deep_debate'),
    defaultRebuttalRounds: Math.max(1, Math.min(3, num(config.defaultRebuttalRounds, 1) || 1)),
    maxContextChars: num(config.maxContextChars, 60000),
    maxOutputTokens: num(config.maxOutputTokens, 0),
    requestTimeoutSeconds: Math.max(15, num(config.requestTimeoutSeconds, 600)),
    critiqueTimeoutSeconds: Math.max(15, num(config.critiqueTimeoutSeconds, 90)),
    proposeGraceSeconds: num(config.proposeGraceSeconds, 75),
    critiqueGraceSeconds: num(config.critiqueGraceSeconds, 45),
    enableAgentTools: config.enableAgentTools !== false,
    enableWebSearchTool: config.enableWebSearchTool !== false,
    enableFetchUrlTool: config.enableFetchUrlTool !== false,
    enablePreflightFactCheck: config.enablePreflightFactCheck !== false,
    maxSessions: Math.max(10, num(config.maxSessions, 200)),
    dataDir: typeof config.dataDir === 'string' && config.dataDir.trim() ? config.dataDir.trim() : defaultDataDir(),
  }

  const storage = createStorage(live.dataDir, { maxSessions: live.maxSessions })
  const handlers = createHandlers(ctx, () => live, storage, logger)

  const route = (subPath, handler) =>
    ctx.effect(
      () =>
        ctx.webServer.register({
          kind: 'exact',
          path: BASE + subPath,
          handler: async (req, res) => {
            if (rejectedBy(ctx, req, res)) return
            try {
              await handler(req, res)
            } catch (error) {
              logger?.warn?.('%s failed: %s', subPath, describeError(error))
              if (!res.headersSent) sendJson(res, 500, { error: describeError(error) })
              else if (!res.writableEnded) {
                res.write(JSON.stringify({ type: 'error', message: describeError(error) }) + '\n')
                res.end()
              }
            }
          },
        }),
      `${name}: ${subPath}`
    )

  route('/models', handlers.models)
  route('/deliberate', handlers.deliberate)
  route('/stop', handlers.stop)
  route('/skip-phase', handlers.skipPhase)
  route('/sessions', handlers.sessions)
  route('/session', handlers.session)
  route('/pending', handlers.pending)
  route('/cost', handlers.cost)

  // Register /council slash command when commands service is present
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['commands'], (inner) => {
        try {
          inner.commands.register(commandDefinition())
        } catch (error) {
          logger?.warn?.('/council not registered: %s', describeError(error))
        }
      })
    } catch {
      logger?.warn?.('commands service unavailable; /council not registered')
    }

    // Register native DSH Agent tools (agora_consult, agora_deliberate, ...)
    if (live.enableAgentTools) {
      try {
        ctx.inject(['tools'], (inner) => {
          let disposed = false
          const disposers = []
          inner.effect(() => () => {
            disposed = true
            while (disposers.length) {
              try { disposers.pop()?.() } catch { /* ignore */ }
            }
          }, `${name}: tools cleanup`)
          void (async () => {
            try {
              const defineTool = await loadDefineTool()
              if (disposed || typeof defineTool !== 'function') return
              const specs = buildAgentToolSpecs(ctx, () => live, storage)
              for (const spec of specs) {
                if (disposed) break
                const dispose = inner.tools.register(defineTool(spec))
                if (typeof dispose === 'function') disposers.push(dispose)
              }
            } catch (error) {
              logger?.warn?.('native agora_* tools unavailable: %s', describeError(error))
            }
          })()
        })
      } catch {
        logger?.warn?.('tools service unavailable; agora_* tools not registered')
      }
    }
  }
}
