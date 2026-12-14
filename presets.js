// dshx-agora-council — cognitive stances, protocols, and domain-aware role assignment.

export const ALIASES = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta']

export const PROTOCOLS = {
  deep_debate: {
    id: 'deep_debate',
    name: '深度思辨',
    short: '5 阶段完整盲评 + 多轮交锋 + 博达表决',
    phases: ['propose', 'critique', 'rebuttal', 'vote', 'synthesize'],
  },
  fast_council: {
    id: 'fast_council',
    name: '快速合议',
    short: '3 阶段极速独立立论 + 匿名互评 + 裁决',
    phases: ['propose', 'critique', 'synthesize'],
  },
  red_blue: {
    id: 'red_blue',
    name: '红蓝对抗',
    short: '正方主推 vs 反方施压 + 务实审计 + 容错精算',
    phases: ['propose', 'critique', 'rebuttal', 'vote', 'synthesize'],
  },
}

export const COGNITIVE_STANCES = {
  first_principles: {
    id: 'first_principles',
    name: '核心问题拆解',
    short: '抓住关键条件与核心因果',
    prompt:
      '剥离表面焦虑和从众说法，把问题还原成最关键的几个现实条件和因果关系，直接判断哪条路更符合用户的真实目标。',
  },
  devils_advocate: {
    id: 'devils_advocate',
    name: '风险与盲点质疑',
    short: '挑出隐含漏洞与容易踩的坑',
    prompt:
      '专门找主流想法和乐观假设里的漏洞、隐性成本和容易踩的坑，提出刺耳但有根据的反面提醒，不随大流附和。',
  },
  pragmatic_operator: {
    id: 'pragmatic_operator',
    name: '现实落地与执行',
    short: '紧盯时间、短板与可执行路径',
    prompt:
      '紧盯当前的时间窗口、预算、能力短板和现实门槛，给出不依赖理想化前提、眼下就能一步步验证和推进的具体做法。',
  },
  quant_risk: {
    id: 'quant_risk',
    name: '成本收益与容错评估',
    short: '算清时间账、经济账与退路',
    prompt:
      '算清楚时间账、经济账、退路和最坏情况的承受能力，区分哪些选择一旦走错代价很高、哪些可以低成本试错调整。',
  },
  long_term_strategist: {
    id: 'long_term_strategist',
    name: '中长期走势与后手',
    short: '看清 3-5 年变化与反转条件',
    prompt:
      '往后看 3-5 年的行业变化、连锁影响和不同选择的长期上限，指出在哪些具体条件变化下结论会反转。',
  },
  user_humanist: {
    id: 'user_humanist',
    name: '个人适配与心理动机',
    short: '关注真实意愿与可持续性',
    prompt:
      '从当事人的真实意愿、抗压能力、生活节奏和相关方关系出发，指出纸面上看似合理、但实际很难坚持或违背人性的地方。',
  },
  blue_proponent: {
    id: 'blue_proponent',
    name: '正方主推',
    short: '论证主动推进的收益与窗口',
    prompt:
      '作为正方主推视角，全力论证主动出击、把握机会的收益和错过窗口的代价，给出最有说服力的推进理由与方案。',
  },
  red_prosecutor: {
    id: 'red_prosecutor',
    name: '反方施压',
    short: '压力测试与守住安全底线',
    prompt:
      '作为反方施压视角，对激进方案做极限压力测试，模拟最坏情况和前提落空时的后果，帮用户守住安全底线。',
  },
}

export const CORE_AUTO_STANCES = [
  'first_principles',
  'devils_advocate',
  'pragmatic_operator',
  'long_term_strategist',
  'quant_risk',
  'user_humanist',
]

export const RED_BLUE_ORDER = [
  'blue_proponent',
  'red_prosecutor',
  'pragmatic_operator',
  'quant_risk',
]

export const PLAIN_STYLE_RULE =
  '表达原则：用自然、平实、像资深同行面对面聊天一样的中文直说重点，紧扣用户给出的具体背景、数字与限制条件，给出明确判断和具体做法。禁止堆砌空洞的商学院或互联网黑话（如“杠铃策略、单向门/双向门、生态位锁定、DRI、赋能、抓手、MVP、Runway、二阶博弈”等，除非用户提问本身就是企业经营或投资话题）。'

const DOMAIN_KEYWORDS = {
  tech: ['架构', '数据库', '微服务', '性能', '系统', '技术', '代码', '部署', 'ai', '模型', '开源', 'rust', 'go', 'postgres', 'tidb', 'api', '插件', '重构', '前端', '后端'],
  biz: ['战略', '商业', 'saas', '客户', '增长', '市场', '定价', '融资', '营收', 'plg', '私有化', '商业化', '竞争'],
  fin: ['预算', '投资', '现金流', '成本', '赔率', '风险', '回报', '估值', '资本', '算力', '存款', '国债', '基金', '定投', '买房', '首付', '理财'],
  people: ['产品', '用户', 'offer', '职业', '团队', '组织', '体验', '创业', '家庭', '合伙', '硕士', '博士', '读博', '毕业', '工作', '留学', '转行', '考研', '结婚', '生活', '孩子', '教育', '学习', '跳槽', '定居'],
}

export function domainStanceOrder(question, context = '') {
  const blob = `${question ?? ''} ${context ?? ''}`.toLowerCase()
  const count = (words) => words.reduce((acc, kw) => (blob.includes(kw) ? acc + 1 : acc), 0)
  const scores = {
    tech: count(DOMAIN_KEYWORDS.tech),
    biz: count(DOMAIN_KEYWORDS.biz),
    fin: count(DOMAIN_KEYWORDS.fin),
    people: count(DOMAIN_KEYWORDS.people),
  }
  let best = 'people'
  let bestVal = scores.people
  for (const key of ['tech', 'fin', 'biz']) {
    if (scores[key] > bestVal) {
      best = key
      bestVal = scores[key]
    }
  }
  if (best === 'tech') {
    return {
      order: ['first_principles', 'pragmatic_operator', 'devils_advocate', 'quant_risk', 'long_term_strategist', 'user_humanist'],
      label: '技术与架构议题',
    }
  }
  if (best === 'fin') {
    return {
      order: ['quant_risk', 'devils_advocate', 'pragmatic_operator', 'long_term_strategist', 'first_principles', 'user_humanist'],
      label: '资金与风险权衡议题',
    }
  }
  if (best === 'biz') {
    return {
      order: ['long_term_strategist', 'devils_advocate', 'pragmatic_operator', 'quant_risk', 'first_principles', 'user_humanist'],
      label: '商业与业务抉择议题',
    }
  }
  return {
    order: ['first_principles', 'pragmatic_operator', 'devils_advocate', 'long_term_strategist', 'user_humanist', 'quant_risk'],
    label: '个人发展与现实抉择议题',
  }
}

export function modelPreferredStances(seat) {
  const blob = `${seat.model ?? ''} ${seat.provider ?? ''} ${seat.displayName ?? ''}`.toLowerCase()
  if (/deepseek-reasoner|deepseek-r1|reasoner|\bo1\b|\bo3\b/.test(blob)) return ['quant_risk', 'first_principles']
  if (/claude|anthropic/.test(blob)) return ['devils_advocate', 'user_humanist']
  if (/gemini|antigravity/.test(blob)) return ['pragmatic_operator', 'long_term_strategist']
  if (/codex|chatgpt|openai|gpt/.test(blob)) return ['first_principles', 'pragmatic_operator']
  if (/qwen|kimi|glm|ollama|minimax|deepseek/.test(blob)) return ['long_term_strategist', 'quant_risk']
  return []
}

export function applyRuleBasedSeatRoles(seats, question, context, mode, forceAll) {
  const next = seats.map((s) => ({ ...s }))
  if (mode === 'red_blue') {
    next.forEach((s, idx) => {
      const key = RED_BLUE_ORDER[idx % RED_BLUE_ORDER.length]
      const st = COGNITIVE_STANCES[key]
      s.stanceId = key
      s.stanceName = st.name
      s.stancePrompt = st.prompt
      s.roleReason = `正反对抗自动分派：${st.short}`
    })
    return { seats: next, assigned: true }
  }

  const needAssign = forceAll || next.some((s) => !s.stanceId || s.stanceId === 'auto')
  if (!needAssign) {
    next.forEach((s) => {
      const st = COGNITIVE_STANCES[s.stanceId] ?? COGNITIVE_STANCES.first_principles
      s.stanceId = st.id
      s.stanceName = s.stanceName || st.name
      s.stancePrompt = s.stancePrompt || st.prompt
    })
    return { seats: next, assigned: false }
  }

  const { order: domainOrder, label: domainLabel } = domainStanceOrder(question, context)
  const used = new Set()
  if (!forceAll) {
    for (const s of next) {
      if (s.stanceId && s.stanceId !== 'auto' && COGNITIVE_STANCES[s.stanceId]) used.add(s.stanceId)
    }
  }

  const pickNext = (prefs) => {
    for (const p of prefs) if (!used.has(p)) { used.add(p); return p }
    for (const d of domainOrder) if (!used.has(d)) { used.add(d); return d }
    for (const c of CORE_AUTO_STANCES) if (!used.has(c)) { used.add(c); return c }
    return domainOrder[0]
  }

  for (const s of next) {
    if (!forceAll && s.stanceId && s.stanceId !== 'auto' && COGNITIVE_STANCES[s.stanceId]) {
      const st = COGNITIVE_STANCES[s.stanceId]
      s.stanceName = s.stanceName || st.name
      s.stancePrompt = s.stancePrompt || st.prompt
      continue
    }
    const picked = pickNext(modelPreferredStances(s))
    const st = COGNITIVE_STANCES[picked]
    s.stanceId = picked
    s.stanceName = st.name
    s.stancePrompt = st.prompt
    s.roleReason = `针对${domainLabel}自动匹配：${st.short}`
  }

  return { seats: next, assigned: true }
}

export function normalizeMode(mode) {
  return Object.hasOwn(PROTOCOLS, mode) ? mode : 'deep_debate'
}

export function listStances() {
  return Object.values(COGNITIVE_STANCES).map(({ id, name, short }) => ({ id, name, short }))
}

export function listProtocols() {
  return Object.values(PROTOCOLS).map(({ id, name, short, phases }) => ({ id, name, short, phases }))
}
