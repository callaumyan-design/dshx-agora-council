import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const src = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let passed = 0
const ok = (cond, label) => {
  assert.ok(cond, label)
  passed += 1
}

const store = new Map()
const dispatched = []
let loadedMod = null

const ReactStub = {
  Fragment: Symbol('Fragment'),
  createElement: (t, p, ...c) => ({ t, p: p || {}, c: c.flat() }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useRef: (init) => ({ current: init }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
}

const sandbox = {
  window: {
    __ModuleLoader__: {
      load: ({ id, factory }) => {
        ok(id === 'dshx-agora-council', 'module loader id matches')
        loadedMod = factory((reqId) => {
          if (reqId === 'react') return ReactStub
          if (reqId === '@deepseek-ai/dsh-client-ui-primitives') return { MarkdownText: (p) => ({ md: p.text }) }
          throw new Error('unexpected require: ' + reqId)
        })
      },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: (ev) => dispatched.push(ev),
  },
  document: {
    head: { appendChild: () => {} },
    querySelector: () => null,
    createElement: () => ({ dataset: {}, textContent: '' }),
  },
  localStorage: {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  },
  console,
  setTimeout: (fn) => { fn(); return 1 },
  clearTimeout: () => {},
  setInterval: () => 1,
  clearInterval: () => {},
  CustomEvent: class {
    constructor(type, opts) {
      this.type = type
      this.detail = opts?.detail
    }
  },
}

vm.runInNewContext(src, sandbox)
ok(loadedMod && loadedMod.name === 'dshx-agora-council', 'client module loaded')

const reg = { tabs: [], slots: [], shortcuts: [], on: [], menus: [], selectedPanel: null }
const services = {
  shortcuts: { register: (d) => { reg.shortcuts.push(d); return () => {} } },
  contextMenus: { register: (d) => { reg.menus.push(d); return () => {} } },
  layout: { selectPanel: (id) => { reg.selectedPanel = id } },
}
const ctx = {
  effect: (fn) => fn(),
  get: (k) => services[k],
  sidebarRightTabs: { register: (d) => { reg.tabs.push(d); return () => {} } },
  slots: {
    inject: (_n, fn) => fn(),
    register: (d, Comp) => { reg.slots.push([d, Comp]); return () => {} },
  },
  sidebarRight: {
    openTab: (k) => { reg.opened = k },
    commandTarget: () => ({ paneId: 'p1' }),
    openTabFromTarget: (k) => { reg.fromTarget = k },
  },
  on: (ev, fn) => { reg.on.push([ev, fn]); return () => {} },
  inject: (keys, fn) => fn({ get: (k) => services[k], effect: (g) => g() }),
}

loadedMod.apply(ctx)

const slot = (name) => reg.slots.find((s) => s[0].name === name)
ok(slot('main')?.[0]?.key === 'agora-council', 'full-width main workspace registered')
ok(slot('sidebar.panellist')?.[0]?.id === 'agora-council' && slot('sidebar.panellist')[0].label() === '枢机议事', 'left-sidebar panellist entry registered')
ok(slot('conversation.input.right')?.[0]?.id === 'dshx-agora-council.composer', 'composer button registered')
ok(slot('conversation.session.header.utilities')?.[0]?.id === 'dshx-agora-council.header', 'header utility button registered')
ok(reg.tabs.length === 1 && reg.tabs[0].kind === 'dshx-agora-council' && reg.tabs[0].guide[0].title() === '枢机议事', 'right sidebar tab registered')
ok(slot('sidebar.right.pane.tab')[0].key === reg.tabs[0].id, 'tab body slot keyed by type id')
ok(slot('sidebar.right.pane.tab.title')[0].key === reg.tabs[0].id, 'tab title slot keyed by type id')

// Composer button on Home screen (no sessionId) opens main full-width workspace
const CompBtn = slot('conversation.input.right')[1]
const compEl = CompBtn({ sessionId: '' })
compEl.p.onClick()
ok(reg.selectedPanel === 'agora-council', 'composer button opens main workspace when no session')

// /council command opens tab and signals pending
reg.on[0][1]('sess-1', 'council', { kind: 'success' })
ok(reg.opened === 'dshx-agora-council', '/council opens tab')
ok(dispatched.some((e) => e.type === 'dshx-agora-council:pending' && e.detail === 'sess-1'), '/council signals pending')

reg.opened = undefined
reg.on[0][1]('sess-1', 'multi', { kind: 'success' })
ok(reg.opened === undefined, 'ignores unrelated commands')

// Shortcut Ctrl+Shift+G
const sc = reg.shortcuts[0]
ok(sc.defaults['desktop:windows'].code === 'KeyG' && sc.defaults['desktop:windows'].modifiers.join(',') === 'control,shift', 'Ctrl+Shift+G shortcut registered')
sc.resolve({ target: {} }).run()
ok(reg.fromTarget === 'dshx-agora-council', 'shortcut opens tab')

// Session right-click menu
reg.fromTarget = undefined
const menu = reg.menus[0].resolve({ sessionId: 'sess-9' })
ok(menu.length === 1 && menu[0].label.includes('枢机议事'), 'session context menu item')
menu[0].run()
ok(reg.fromTarget === 'dshx-agora-council', 'session menu opens tab')

// React body renders cleanly
const Body = slot('sidebar.right.pane.tab')[1]
const tree = Body({ sessionId: 'sess-1', useTabInfo: () => ({ tab: { visible: true } }) })
ok(tree.p.className === 'dshx-ac', 'AgoraCouncilBody renders root container')

// Helpers
const { sessionToViewState, computeProgressPercent, fmtTokens } = loadedMod.__test
const view = sessionToViewState({
  sessionId: 'agc_1',
  question: '测试议题',
  mode: 'deep_debate',
  status: 'completed',
  seats: [{ seatId: 's1', displayName: 'M1' }],
  proposals: [{ seatId: 's1', content: '观点' }],
  synthesis: { content: '结论' },
})
ok(view.sessionId === 'agc_1' && computeProgressPercent(view) === 100, 'sessionToViewState & progress')
ok(fmtTokens(12500) === '12.5K' && fmtTokens(2500000) === '2.50M', 'fmtTokens formatting')

console.log(`client-test: ${passed} assertions passed`)
