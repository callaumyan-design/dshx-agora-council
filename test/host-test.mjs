import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

import * as plugin from '../index.js'
import { createStorage } from '../storage.js'

let passed = 0
const ok = (cond, label) => {
  assert.ok(cond, label)
  passed += 1
}

function fakeRes() {
  const e = new EventEmitter()
  e.chunks = []
  e.writableEnded = false
  e.headersSent = false
  e.headers = {}
  e.writeHead = (status, headers = {}) => { e.status = status; e.headers = headers; e.headersSent = true }
  e.write = (chunk) => { e.chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')) }
  e.end = (chunk) => {
    if (chunk) e.write(chunk)
    e.writableEnded = true
  }
  return e
}

function fakeReq(body = {}, method = 'POST', url = '/') {
  const payload = method === 'GET' || method === 'DELETE' ? [] : [Buffer.from(JSON.stringify(body))]
  const r = Readable.from(payload)
  r.method = method
  r.url = url
  return r
}

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dshx-agora-host-'))
const storage = createStorage(tmpDir, { maxSessions: 50 })

// ------------------------------------------------------------------ transcript & /council
const hist = [
  { role: 'system', content: [{ type: 'text', text: 'TOP SECRET SYSTEM' }] },
  { role: 'user', content: [{ type: 'text', text: '我们现有 3 台服务器' }] },
  { role: 'assistant', content: [{ type: 'reasoning', text: 'hidden' }, { type: 'text', text: '收到' }] },
]
const transcript = plugin.renderTranscript(hist, 10000)
ok(!transcript.includes('SECRET') && !transcript.includes('hidden') && transcript.includes('3 台服务器'), 'renderTranscript omits system & reasoning')

const cmd = plugin.commandDefinition()
ok(cmd.name === 'council' && cmd.recordInput === false, '/council command definition')
const cmdRes = cmd.handler({ agent: { session: { id: 's-1' } }, rawInput: ' 要不要上 K8s ' })
ok(cmdRes.kind === 'success' && plugin.takePending(['s-1'])[0] === '要不要上 K8s', '/council queues pending question')
ok(plugin.takePending(['s-1']).length === 0, 'pending consumed once')

// ------------------------------------------------------------------ mock DSH context
const appended = []
const capturedStreams = []
const mockSession = { id: 's-main', deriveMessages: () => hist, append: (...a) => appended.push(a) }
const ctx = {
  sessions: { get: (id) => (id === 's-main' ? mockSession : undefined) },
  llm: {
    listProviders: () => [
      { id: 'p1', name: 'Provider 1' },
      { id: 'p2', name: 'Provider 2' },
      { id: 'broken', name: 'Broken' },
    ],
    listModels: async (id) => {
      if (id === 'broken') throw new Error('offline')
      return id === 'p1' ? [{ id: 'm1', name: 'AlphaModel' }] : [{ id: 'm2', name: 'BetaModel' }]
    },
    async *stream(opts) {
      capturedStreams.push(opts)
      const sys = opts.messages.find((m) => m.role === 'system')?.content?.[0]?.text || ''
      let text = `${opts.model} 观点：支持渐进演进。`
      if (sys.includes('匿名评审')) {
        text = '```json\n{"evaluations":[{"alias":"Alpha","scores":{"logic":9,"feasibility":9,"risk_control":8.5,"insight":8.5},"merit":"稳","flaw":"慢"},{"alias":"Beta","scores":{"logic":8,"feasibility":8,"risk_control":8,"insight":8},"merit":"快","flaw":"险"}],"ranking":["Alpha","Beta"]}\n```'
      } else if (sys.includes('决策顾问')) {
        text = '### 一、直接结论\n优先保持轻量化部署。'
      }
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'usage', usage: { inputTokens: 40, outputTokens: 30 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  },
}

const getConfig = () => ({
  defaultMode: 'fast_council',
  defaultRebuttalRounds: 1,
  maxContextChars: 60000,
  maxOutputTokens: 0,
  requestTimeoutSeconds: 60,
  enableAgentTools: true,
  enableFetchUrlTool: false,
  maxSessions: 50,
  dataDir: tmpDir,
})

const handlers = plugin.createHandlers(ctx, getConfig, storage)

// GET /models
{
  const res = fakeRes()
  await handlers.models(fakeReq({}, 'GET', '/dshx-agora-council/models'), res)
  ok(res.status === 200, 'GET /models 200')
  const body = JSON.parse(res.chunks.join(''))
  ok(body.groups.length === 2 && body.stances.length === 8 && body.protocols.length === 3, 'GET /models skips broken provider & returns metadata')
}

// POST /deliberate with withContext=true -> NDJSON stream + zero main-session writes
let savedSessionId = ''
{
  const res = fakeRes()
  await handlers.deliberate(
    fakeReq({
      question: '要不要迁移到 K8s？',
      mode: 'fast_council',
      withContext: true,
      dshSessionId: 's-main',
      skipCoordinator: true,
    }),
    res
  )
  ok(res.status === 200, 'POST /deliberate 200')
  const events = res.chunks.join('').trim().split('\n').map((l) => JSON.parse(l))
  const initEv = events.find((e) => e.type === 'session_init')
  const doneEv = events.find((e) => e.type === 'session_complete')
  ok(initEv && doneEv, 'NDJSON emits session_init and session_complete')
  savedSessionId = initEv.sessionId
  ok(appended.length === 0, 'main session never written to')
  ok(capturedStreams.every((s) => s.sessionId === undefined), 'never passes sessionId to ctx.llm.stream')
  ok(capturedStreams.some((s) => s.messages.some((m) => m.role === 'user' && m.content[0].text.includes('3 台服务器'))), 'main transcript forwarded when withContext=true')
}

// GET /sessions & GET /session (JSON + Markdown)
{
  const resList = fakeRes()
  await handlers.sessions(fakeReq({}, 'GET', '/dshx-agora-council/sessions'), resList)
  const listBody = JSON.parse(resList.chunks.join(''))
  ok(listBody.sessions.some((s) => s.sessionId === savedSessionId), 'GET /sessions lists saved dossier')

  const resJson = fakeRes()
  await handlers.session(fakeReq({}, 'GET', `/dshx-agora-council/session?id=${savedSessionId}`), resJson)
  ok(resJson.status === 200 && JSON.parse(resJson.chunks.join('')).session.sessionId === savedSessionId, 'GET /session JSON')

  const resMd = fakeRes()
  await handlers.session(fakeReq({}, 'GET', `/dshx-agora-council/session?id=${savedSessionId}&format=markdown`), resMd)
  ok(resMd.status === 200 && resMd.chunks.join('').includes('枢机决策白皮书') && resMd.chunks.join('').includes('估算 ¥'), 'GET /session Markdown export includes cost')

  // GET /cost report endpoint
  const resCost = fakeRes()
  await handlers.cost(fakeReq({}, 'GET', '/dshx-agora-council/cost?days=30'), resCost)
  ok(resCost.status === 200, 'GET /cost 200')
  const costBody = JSON.parse(resCost.chunks.join(''))
  ok(costBody.totals.sessions >= 1 && costBody.totals.total > 0 && costBody.totals.costCny > 0 && costBody.byModel.length >= 1, 'GET /cost aggregates tokens and CNY/USD cost')
}

// Native DSH Agent tools via real @deepseek-ai/dsh-tools defineTool
{
  const registeredRoutes = []
  const registeredCommands = []
  const registeredTools = []
  const fullCtx = {
    ...ctx,
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    webServer: { register: (r) => { registeredRoutes.push(r); return () => {} } },
    inject: (deps, cb) => {
      if (deps.includes('commands')) {
        cb({ commands: { register: (c) => { registeredCommands.push(c); return () => {} } } })
      }
      if (deps.includes('tools')) {
        cb({
          effect: (fn) => { fn(); return () => {} },
          tools: { register: (t) => { registeredTools.push(t); return () => {} } },
        })
      }
    },
  }
  plugin.apply(fullCtx, { dataDir: tmpDir, defaultMode: 'fast_council' })
  // Allow async import('@deepseek-ai/dsh-tools') in apply() to settle
  await new Promise((r) => setTimeout(r, 80))

  ok(registeredRoutes.length === 8 && registeredRoutes.some((r) => r.path.endsWith('/skip-phase')), 'apply registers all 8 HTTP routes including /cost and /skip-phase')
  ok(registeredCommands.length === 1 && registeredCommands[0].name === 'council', 'apply registers /council command')
  ok(registeredTools.length === 5, 'apply registers all 5 native DSH Agent tools via defineTool')

  const consultTool = registeredTools.find((t) => t.name === 'agora_consult')
  const consultOut = await consultTool.execute({ question: 'React 还是 Vue 做后台？' }, {})
  ok(consultOut.sessionId && consultOut.markdown.includes('枢机多模型裁决结论'), 'agora_consult executes cleanly')

  const listTool = registeredTools.find((t) => t.name === 'agora_list_sessions')
  const listOut = await listTool.execute({ limit: 5 }, {})
  ok(listOut.count >= 2 && listOut.markdown.includes(consultOut.sessionId), 'agora_list_sessions sees Agent-created dossier')

  const getTool = registeredTools.find((t) => t.name === 'agora_get_dossier')
  const getOut = await getTool.execute({ sessionId: consultOut.sessionId }, {})
  ok(getOut.markdown.includes('枢机决策白皮书'), 'agora_get_dossier returns full Markdown')

  const followupTool = registeredTools.find((t) => t.name === 'agora_followup')
  const fuOut = await followupTool.execute({ parentSessionId: consultOut.sessionId, question: '如果团队只有 2 人呢？' }, {})
  ok(fuOut.sessionId !== consultOut.sessionId && fuOut.markdown.includes('枢机多模型裁决结论'), 'agora_followup runs linked re-deliberation')
}

// DELETE /session
{
  const resDel = fakeRes()
  await handlers.session(fakeReq({}, 'DELETE', `/dshx-agora-council/session?id=${savedSessionId}`), resDel)
  ok(resDel.status === 200 && JSON.parse(resDel.chunks.join('')).deleted === true, 'DELETE /session removes dossier')

  // Verify /skip-phase route returns 404 when no run is active
  const resSkipIdle = fakeRes()
  await handlers.skipPhase(fakeReq({}, 'POST', '/dshx-agora-council/skip-phase'), resSkipIdle)
  ok(resSkipIdle.status === 404, 'POST /skip-phase returns 404 when idle')
}

await fs.rm(tmpDir, { recursive: true, force: true })
console.log(`host-test: ${passed} assertions passed`)
