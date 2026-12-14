// dshx-agora-council — atomic local JSON session store + Markdown whitepaper export.
//
// Stores dossiers under `$DSH_HOME/dshx-agora-council/sessions/` (zero native deps).

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SAFE_ID = /^[a-zA-Z0-9_-]{4,80}$/

export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

export function defaultDataDir() {
  return path.join(dshHome(), 'dshx-agora-council')
}

async function atomicWriteJson(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await fs.rename(tmp, filePath)
}

function summarizeSession(s) {
  const synthText = String(s.synthesis?.content ?? '').trim()
  const firstLine = synthText
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .find((l) => l && !l.startsWith('---')) ?? ''
  return {
    sessionId: s.sessionId,
    parentSessionId: s.parentSessionId || null,
    dshSessionId: s.dshSessionId || null,
    source: s.source || 'ui',
    question: s.question || '',
    mode: s.mode || 'deep_debate',
    status: s.status || 'running',
    createdAt: s.createdAt || new Date().toISOString(),
    updatedAt: s.updatedAt || new Date().toISOString(),
    seatCount: Array.isArray(s.seats) ? s.seats.length : 0,
    seatNames: Array.isArray(s.seats) ? s.seats.map((x) => x.displayName || x.model) : [],
    consensusIndex: s.finalScoreboard?.consensusIndex ?? s.initialScoreboard?.consensusIndex ?? 0,
    kendallsW: s.finalScoreboard?.kendallsW ?? s.initialScoreboard?.kendallsW ?? 0,
    totalTokens: s.metrics?.totalTokens ?? 0,
    costUsd: s.metrics?.costUsd ?? 0,
    costCny: s.metrics?.costCny ?? 0,
    durationSec: s.metrics?.durationSec ?? 0,
    summary: firstLine.slice(0, 240),
  }
}

export function createStorage(dataDir = defaultDataDir(), { maxSessions = 200 } = {}) {
  const sessionsDir = path.join(dataDir, 'sessions')
  const indexFile = path.join(dataDir, 'index.json')
  let writeChain = Promise.resolve()

  const enqueue = (fn) => {
    const next = writeChain.then(fn, fn)
    writeChain = next.catch(() => {})
    return next
  }

  async function readIndexRaw() {
    try {
      const parsed = JSON.parse(await fs.readFile(indexFile, 'utf8'))
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  function sessionPath(id) {
    if (!SAFE_ID.test(String(id ?? ''))) throw new Error('无效的 sessionId')
    return path.join(sessionsDir, `${id}.json`)
  }

  return {
    dataDir,
    async saveSession(session) {
      if (!session || !SAFE_ID.test(String(session.sessionId ?? ''))) throw new Error('无效的 sessionId')
      const copy = { ...session, updatedAt: new Date().toISOString() }
      return enqueue(async () => {
        await atomicWriteJson(sessionPath(copy.sessionId), copy)
        const list = await readIndexRaw()
        const entry = summarizeSession(copy)
        const filtered = list.filter((item) => item.sessionId !== copy.sessionId)
        filtered.unshift(entry)
        const cap = Math.max(10, Number(maxSessions) || 200)
        const dropped = filtered.slice(cap)
        const kept = filtered.slice(0, cap)
        await atomicWriteJson(indexFile, kept)
        for (const old of dropped) {
          try { await fs.unlink(sessionPath(old.sessionId)) } catch { /* ignore */ }
        }
        return entry
      })
    },

    async getSession(id) {
      try {
        const raw = await fs.readFile(sessionPath(id), 'utf8')
        return JSON.parse(raw)
      } catch {
        return null
      }
    },

    async listSessions(limit = 50) {
      const list = await readIndexRaw()
      const cap = Math.max(1, Math.min(200, Number(limit) || 50))
      return list.slice(0, cap)
    },

    async loadAllSessions() {
      let names
      try {
        names = await fs.readdir(sessionsDir)
      } catch {
        return []
      }
      const out = []
      for (const fname of names) {
        if (!fname.endsWith('.json')) continue
        try {
          const parsed = JSON.parse(await fs.readFile(path.join(sessionsDir, fname), 'utf8'))
          if (parsed && typeof parsed === 'object' && parsed.sessionId) out.push(parsed)
        } catch { /* skip corrupt */ }
      }
      return out
    },

    async deleteSession(id) {
      if (!SAFE_ID.test(String(id ?? ''))) return false
      return enqueue(async () => {
        let removed = false
        try { await fs.unlink(sessionPath(id)); removed = true } catch { /* absent */ }
        const list = await readIndexRaw()
        const next = list.filter((item) => item.sessionId !== id)
        if (next.length !== list.length) {
          await atomicWriteJson(indexFile, next)
          removed = true
        }
        return removed
      })
    },

    async searchSessions(query, limit = 5) {
      const list = await readIndexRaw()
      const q = String(query ?? '').trim().toLowerCase()
      const matched = q
        ? list.filter((item) =>
            String(item.question ?? '').toLowerCase().includes(q) ||
            String(item.summary ?? '').toLowerCase().includes(q)
          )
        : list
      return matched.slice(0, Math.max(1, Math.min(20, Number(limit) || 5)))
    },
  }
}

/** Export a council session into a complete Markdown decision whitepaper. */
export function renderDossierMarkdown(session) {
  if (!session) return ''
  const sb = session.finalScoreboard || session.initialScoreboard || null
  const lines = []
  lines.push(`# 枢机决策白皮书 · ${session.question || '未命名议题'}`)
  lines.push('')
  lines.push(`- **卷宗编号**：\`${session.sessionId}\``)
  lines.push(`- **创建时间**：${session.createdAt || ''}`)
  lines.push(`- **思辨协议**：\`${session.mode}\``)
  if (session.parentSessionId) lines.push(`- **延续自前序卷宗**：\`${session.parentSessionId}\``)
  if (sb) {
    const blindTag = sb.blindMode === 'leave_one_out' ? ' · 留一法盲评（已剔除自评）' : ''
    lines.push(`- **共识指数**：**${sb.consensusIndex}%**（${sb.consensusLabel}，Kendall's W = ${sb.kendallsW}${blindTag}）`)
  }
  if (session.metrics) {
    const cnyStr = typeof session.metrics.costCny === 'number' ? ` · 估算 ¥${session.metrics.costCny.toFixed(4)} ($${(session.metrics.costUsd || 0).toFixed(4)})` : ''
    lines.push(`- **耗时与用量**：${session.metrics.durationSec ?? 0}s · ${session.metrics.totalTokens ?? 0} tokens · ${session.metrics.totalCalls ?? 0} 次模型调用${cnyStr}`)
  }
  lines.push('')

  if (session.context) {
    lines.push('## 背景与约束条件')
    lines.push('')
    lines.push(session.context)
    lines.push('')
  }

  if (session.synthesis?.content) {
    lines.push('## 综合裁决结论')
    lines.push('')
    if (session.synthesis.arbiterName) {
      lines.push(`> 裁决席：${session.synthesis.arbiterName}（\`${session.synthesis.provider}/${session.synthesis.model}\`）`)
      lines.push('')
    }
    lines.push(session.synthesis.content)
    lines.push('')
  }

  if (sb?.leaderboard?.length) {
    lines.push('## 共识榜单（Borda 计数 + 四维加权）')
    lines.push('')
    lines.push('| 排名 | 匿名代号 | 模型与席位 | 负责视角 | 综合分 | 逻辑 | 可行 | 风控 | 洞察 | Borda 分 | 首推票 |')
    lines.push('|---:|---|---|---|---:|---:|---:|---:|---:|---:|---:|')
    sb.leaderboard.forEach((row, idx) => {
      const c = row.criteria || {}
      lines.push(
        `| ${idx + 1} | ${row.alias} | ${row.displayName} | ${row.stanceName || '—'} | **${row.compositeScore}** | ${c.logic ?? '—'} | ${c.feasibility ?? '—'} | ${c.risk_control ?? '—'} | ${c.insight ?? '—'} | ${row.bordaPoints} | ${row.firstPlaceVotes} |`
      )
    })
    lines.push('')
  }

  if (Array.isArray(session.proposals) && session.proposals.length) {
    lines.push('## 阶段一 · 独立立论')
    lines.push('')
    for (const p of session.proposals) {
      lines.push(`### 方案 ${p.alias} · ${p.displayName}（${p.stanceName}）`)
      lines.push('')
      lines.push(p.failed ? `> ${p.skipped ? '已跳过慢席' : '调用失败'}：${p.error || '未返回有效内容'}` : p.content || '')
      lines.push('')
    }
  }

  if (Array.isArray(session.peerReviews) && session.peerReviews.length) {
    lines.push('## 阶段二 · 匿名交叉质询')
    lines.push('')
    for (const rev of session.peerReviews) {
      if (rev.failed) continue
      lines.push(`### 评审：${rev.reviewerName}（排序：${(rev.ranking || []).join(' > ')}）`)
      for (const c of rev.critiques || []) {
        lines.push(`- **评方案 ${c.targetAlias}**：优点「${c.merit || '—'}」；挑刺「${c.flaw || '—'}」`)
      }
      lines.push('')
    }
  }

  if (Array.isArray(session.rebuttalRounds) && session.rebuttalRounds.length) {
    lines.push('## 阶段三 · 多轮交锋与修正')
    lines.push('')
    for (const round of session.rebuttalRounds) {
      lines.push(`### 第 ${round.roundNum} 轮（平均置信度 ${round.avgConfidence ?? 0}%）`)
      lines.push('')
      for (const turn of round.turns || []) {
        if (turn.failed) continue
        lines.push(`- **${turn.seatName}（方案 ${turn.alias} · ${turn.stanceAction} · 置信度 ${turn.confidence}%）**`)
        if (turn.keyRebuttal) lines.push(`  - 坚持/反驳：${turn.keyRebuttal}`)
        if (turn.concessions) lines.push(`  - 吸收/修正：${turn.concessions}`)
      }
      lines.push('')
    }
  }

  if (Array.isArray(session.finalVotes) && session.finalVotes.length) {
    lines.push('## 阶段四 · 终局表决与提醒')
    lines.push('')
    for (const v of session.finalVotes) {
      if (v.failed) continue
      lines.push(`- **${v.voterName}** 首推 **方案 ${v.endorsedAlias}**（排序：${(v.ranking || []).join(' > ')}）：${v.rationale || '—'}${v.caveat ? `（提醒：${v.caveat}）` : ''}`)
    }
    lines.push('')
  }

  if (Array.isArray(session.toolCalls) && session.toolCalls.length) {
    lines.push('## 工具查证账本')
    lines.push('')
    session.toolCalls.forEach((tc, idx) => {
      lines.push(`${idx + 1}. [${tc.seatName}] \`${tc.toolName}(${JSON.stringify(tc.arguments || {})})\` (${tc.ok ? '成功' : '失败'}, ${tc.latencyMs ?? 0}ms) → ${String(tc.output || '').replace(/\n/g, ' ').slice(0, 300)}`)
    })
    lines.push('')
  }

  return lines.join('\n')
}
