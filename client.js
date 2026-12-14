// dshx-agora-council — browser half.
//
// Native right-sidebar panel for Agora Council (枢机) inside DeepSeek Harness.
// Reuses DSH's own configured models via `/dshx-agora-council/*`, renders with
// DSH design tokens (`--dsw-*`) + warm-gold & cinnabar decision accents.
//
// Ways in:
//   * Right sidebar "+" guide card -> 「枢机议事」
//   * Ctrl+Shift+G (⌘⇧G on macOS)
//   * /council [议题] in the main composer (does NOT pollute the main chat)
//   * Right-click on the session title -> 「枢机议事 (Agora Council)」
window.__ModuleLoader__.load({
  id: 'dshx-agora-council',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const primitives = (() => { try { return require('@deepseek-ai/dsh-client-ui-primitives') } catch { return {} } })()
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback, useMemo } = React

    const NS = 'dshx-agora-council'
    const PANEL_ID = 'agora-council'
    const TYPE_ID = 'dshx-agora-council/tab'
    const KIND = 'dshx-agora-council'
    const BASE = '/dshx-agora-council'
    const STORE_PREFIX = 'dshx-agora-council.v1.'
    const SEATS_KEY = STORE_PREFIX + 'seats'
    const PREFS_KEY = STORE_PREFIX + 'prefs'
    const PENDING_EVENT = 'dshx-agora-council:pending'

    const DEFAULT_PREFS = {
      mode: 'deep_debate',
      rebuttalRounds: 1,
      autoAssignRoles: true,
      withContext: false,
      enableTools: false,
      arbiter: null,
    }

    const PHASE_LABELS = {
      assign_roles: '视角分工',
      fact_check: '会前查证',
      propose: '独立立论',
      critique: '留一盲评',
      rebuttal: '交锋修正',
      vote: '终局表决',
      synthesize: '综合裁决',
    }

    // ------------------------------------------------------------- styles
    const CSS = `
.dshx-ac{display:flex;flex-direction:column;height:100%;min-height:0;font:var(--dsw-font-sm-14, 13.5px/1.55 system-ui);color:var(--dsw-alias-label-primary);--ac-gold:#c99a45;--ac-cinnabar:#c84b3c;--ac-ok:#22c55e;--ac-blue:#3b82f6}
.dshx-ac-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:7px 11px;border-bottom:.5px solid var(--dsw-alias-border-l3);flex:none}
.dshx-ac-bar .grow{flex:1}
.dshx-ac-btn{font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary);background:transparent;border:.5px solid transparent;border-radius:var(--dsw-radius-sm, 6px);padding:3px 8px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.dshx-ac-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dshx-ac-btn:disabled{opacity:.42;cursor:default;background:transparent}
.dshx-ac-btn.on{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l3)}
.dshx-ac-btn.danger{color:var(--ac-cinnabar);border-color:rgba(200,75,60,.35)}
.dshx-ac-btn.danger:hover{background:rgba(200,75,60,.12)}
.dshx-ac-btn.warn{color:var(--ac-gold);border-color:rgba(201,154,69,.45)}
.dshx-ac-btn.warn:hover{background:rgba(201,154,69,.14)}
.dshx-ac-warn-banner{margin-top:6px;padding:5px 9px;border-radius:6px;font-size:11.5px;color:var(--ac-gold);background:rgba(201,154,69,.1);border:.5px solid rgba(201,154,69,.32);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dshx-ac-btn.gold{background:var(--ac-gold);color:#141210;font-weight:600;border-color:transparent}
.dshx-ac-btn.gold:hover{filter:brightness(1.07)}
.dshx-ac-select{font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm, 6px);padding:3px 6px;outline:none;max-width:165px}
.dshx-ac-drawer{flex:none;max-height:48%;overflow:auto;border-bottom:.5px solid var(--dsw-alias-border-l3);padding:9px 12px;background:var(--dsw-alias-bg-layer-1);font-size:12.5px}
.dshx-ac-drawer h4{margin:0 0 6px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;justify-content:space-between}
.dshx-ac-seat-list{display:flex;flex-direction:column;gap:5px;margin-bottom:8px}
.dshx-ac-seat-row{display:flex;align-items:center;gap:6px;padding:4px 7px;border:.5px solid var(--dsw-alias-border-l3);border-radius:7px;background:var(--dsw-alias-bg-layer-0, transparent)}
.dshx-ac-seat-row .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.dshx-ac-seat-row .prov{font-size:11px;color:var(--dsw-alias-label-tertiary)}
.dshx-ac-picker-search{width:100%;box-sizing:border-box;font:inherit;font-size:12px;color:inherit;background:transparent;border:.5px solid var(--dsw-alias-border-l3);border-radius:6px;padding:4px 8px;margin-bottom:6px;outline:none}
.dshx-ac-group{margin:6px 0 2px;font-size:11px;color:var(--dsw-alias-label-tertiary);text-transform:uppercase;letter-spacing:.03em}
.dshx-ac-opt{display:flex;align-items:center;gap:6px;padding:3px 5px;border-radius:6px;cursor:pointer}
.dshx-ac-opt:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dshx-ac-opt .mname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshx-ac-opt .cnt{font-size:11px;padding:0 6px;border-radius:99px;background:rgba(201,154,69,.18);color:var(--ac-gold);font-weight:600}
.dshx-ac-cfg-row{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding-top:6px;margin-top:6px;border-top:.5px solid var(--dsw-alias-border-l3);font-size:12px;color:var(--dsw-alias-label-secondary)}
.dshx-ac-cfg-row label{display:inline-flex;align-items:center;gap:4px;cursor:pointer}
.dshx-ac-progress{flex:none;padding:8px 12px;border-bottom:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1)}
.dshx-ac-prog-top{display:flex;align-items:center;gap:8px;font-size:12px;margin-bottom:6px}
.dshx-ac-prog-top .title{font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshx-ac-prog-top .meta{font-size:11.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.dshx-ac-track{height:4px;border-radius:99px;background:rgba(127,127,127,.2);overflow:hidden;margin-bottom:7px}
.dshx-ac-fill{height:100%;border-radius:99px;background:linear-gradient(90deg,var(--ac-gold),#e0b660);transition:width .35s ease}
.dshx-ac-pills{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.dshx-ac-pill{font-size:11px;padding:1px 7px;border-radius:99px;border:.5px solid var(--dsw-alias-border-l3);color:var(--dsw-alias-label-tertiary)}
.dshx-ac-pill.done{border-color:rgba(34,197,94,.45);color:var(--ac-ok)}
.dshx-ac-pill.active{border-color:var(--ac-gold);color:var(--ac-gold);background:rgba(201,154,69,.12);font-weight:600}
.dshx-ac-tabs{display:flex;align-items:center;gap:4px;padding:5px 11px;border-bottom:.5px solid var(--dsw-alias-border-l3);flex:none;overflow-x:auto}
.dshx-ac-tab{font:inherit;font-size:12px;color:var(--dsw-alias-label-secondary);background:transparent;border:none;border-bottom:2px solid transparent;padding:4px 9px;cursor:pointer;white-space:nowrap}
.dshx-ac-tab:hover{color:var(--dsw-alias-label-primary)}
.dshx-ac-tab.on{color:var(--ac-gold);border-bottom-color:var(--ac-gold);font-weight:600}
.dshx-ac-body{flex:1;min-height:0;overflow:auto;padding:11px 12px}
.dshx-ac-empty{padding:18px 8px;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.7}
.dshx-ac-empty h3{margin:0 0 8px;font-size:15px;color:var(--dsw-alias-label-primary);display:flex;align-items:center;gap:7px}
.dshx-ac-empty .steps{margin:10px 0;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-1);font-size:12.5px}
.dshx-ac-empty .hint{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-top:8px}
.dshx-ac-qbar{padding:8px 11px;border:.5px solid var(--dsw-alias-border-l3);border-left:2.5px solid var(--ac-gold);border-radius:8px;background:var(--dsw-alias-bg-layer-1);margin-bottom:10px}
.dshx-ac-qbar .q{font-weight:600;word-break:break-word}
.dshx-ac-qbar .sub{font-size:11.5px;color:var(--dsw-alias-label-tertiary);margin-top:3px}
.dshx-ac-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:8px;margin-bottom:11px}
.dshx-ac-kpi{border:.5px solid var(--dsw-alias-border-l3);border-radius:8px;padding:7px 10px;background:var(--dsw-alias-bg-layer-1)}
.dshx-ac-kpi .k{font-size:11px;color:var(--dsw-alias-label-tertiary)}
.dshx-ac-kpi .v{font-size:15px;font-weight:700;margin-top:2px;font-variant-numeric:tabular-nums}
.dshx-ac-kpi .v.gold{color:var(--ac-gold)}
.dshx-ac-syn{position:relative;border:.5px solid rgba(201,154,69,.4);border-radius:10px;padding:12px 14px;background:var(--dsw-alias-bg-layer-1);word-break:break-word}
.dshx-ac-syn-head{display:flex;align-items:center;gap:8px;margin-bottom:9px;padding-bottom:7px;border-bottom:.5px solid var(--dsw-alias-border-l3);font-size:12px;color:var(--dsw-alias-label-secondary)}
.dshx-ac-seal{margin-left:auto;font-size:11px;font-weight:700;letter-spacing:.12em;color:var(--ac-cinnabar);border:1.5px solid var(--ac-cinnabar);border-radius:3px;padding:1px 6px;transform:rotate(-4deg);user-select:none}
.dshx-ac-syn-foot{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:10px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l3)}
.dshx-ac-followup{display:flex;gap:6px;margin-top:10px;padding:8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:9px;background:var(--dsw-alias-bg-layer-1)}
.dshx-ac-followup input{flex:1;min-width:0;font:inherit;font-size:12.5px;color:inherit;background:transparent;border:none;outline:none}
.dshx-ac-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px}
.dshx-ac-card{min-width:0;display:flex;flex-direction:column;border:.5px solid var(--dsw-alias-border-l3);border-radius:10px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.dshx-ac-card-head{display:flex;align-items:center;gap:6px;padding:7px 10px;border-bottom:.5px solid var(--dsw-alias-border-l3);font-size:12px}
.dshx-ac-card-head .name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshx-ac-card-head .stance{font-size:11px;padding:1px 6px;border-radius:99px;background:rgba(201,154,69,.15);color:var(--ac-gold);white-space:nowrap}
.dshx-ac-card-head .alias{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary);font-family:monospace}
.dshx-ac-card-body{padding:9px 11px;word-break:break-word;max-height:460px;overflow:auto}
.dshx-ac-card-body.full{max-height:none}
.dshx-ac-card-foot{display:flex;gap:8px;align-items:center;padding:4px 10px 6px;font-size:11.5px;color:var(--dsw-alias-label-tertiary);border-top:.5px solid rgba(127,127,127,.12)}
.dshx-ac-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--dsw-alias-label-tertiary)}
.dshx-ac-dot.streaming{background:var(--ac-blue);animation:dshxAcPulse 1.2s ease-in-out infinite}
.dshx-ac-dot.done{background:var(--ac-ok)}
.dshx-ac-dot.error{background:var(--ac-cinnabar)}
@keyframes dshxAcPulse{50%{opacity:.35}}
.dshx-ac-table-wrap{overflow-x:auto;border:.5px solid var(--dsw-alias-border-l3);border-radius:9px;background:var(--dsw-alias-bg-layer-1);margin-bottom:10px}
.dshx-ac-table{width:100%;border-collapse:collapse;font-size:12px}
.dshx-ac-table th,.dshx-ac-table td{padding:7px 8px;border-bottom:.5px solid rgba(127,127,127,.16);text-align:left;white-space:nowrap}
.dshx-ac-table th{font-size:11px;color:var(--dsw-alias-label-tertiary);font-weight:600}
.dshx-ac-table td.num,.dshx-ac-table th.num{text-align:right;font-variant-numeric:tabular-nums}
.dshx-ac-badge{display:inline-block;font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:4px;letter-spacing:.03em}
.dshx-ac-badge.DEFEND{background:rgba(59,130,246,.16);color:#60a5fa}
.dshx-ac-badge.INTEGRATE{background:rgba(34,197,94,.16);color:#4ade80}
.dshx-ac-badge.PIVOT{background:rgba(201,154,69,.2);color:var(--ac-gold)}
.dshx-ac-badge.ERROR{background:rgba(200,75,60,.18);color:var(--ac-cinnabar)}
.dshx-ac-section{margin-bottom:14px}
.dshx-ac-section-title{font-size:12px;font-weight:700;color:var(--dsw-alias-label-secondary);margin:0 0 7px;letter-spacing:.03em}
.dshx-ac-item{padding:8px 10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:8px;background:var(--dsw-alias-bg-layer-1);margin-bottom:7px;font-size:12.5px}
.dshx-ac-hist-item{display:flex;align-items:flex-start;gap:8px;padding:7px 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:8px;margin-bottom:6px;cursor:pointer}
.dshx-ac-hist-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dshx-ac-hist-item.cur{border-color:var(--ac-gold)}
.dshx-ac-hist-item .info{flex:1;min-width:0}
.dshx-ac-hist-item .q{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshx-ac-hist-item .meta{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:2px}
.dshx-ac-input{flex:none;margin:6px 10px 10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-xl, 14px);background:var(--dsw-alias-bg-layer-1);padding:8px 10px 7px}
.dshx-ac-input textarea{width:100%;box-sizing:border-box;resize:none;border:none;outline:none;background:transparent;color:inherit;font:inherit;min-height:24px;max-height:140px}
.dshx-ac-input .ctx-box{margin-top:5px;padding-top:5px;border-top:.5px dashed var(--dsw-alias-border-l3);font-size:12px}
.dshx-ac-input .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px}
.dshx-ac-input label{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.dshx-ac-err{color:var(--ac-cinnabar);font-size:12.5px;white-space:pre-wrap;padding:6px 0}
.dshx-ac-thinking{color:var(--dsw-alias-label-tertiary);font-size:12.5px;animation:dshxAcPulse 1.3s ease-in-out infinite}
.dshx-ac-title{display:inline-flex;align-items:center;gap:6px}
.dshx-ac-guide-icon{width:100%;height:100%;display:block}
.dshx-ac-main-shell{display:flex;flex-direction:column;height:100%;width:100%;min-height:0;background:var(--dsw-alias-bg-layer-0, transparent)}
.dshx-ac-main-shell>.dshx-ac{max-width:1160px;width:100%;margin:0 auto;box-sizing:border-box}
.dshx-ac-composer-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 9px;border-radius:999px;font:var(--dsw-font-xs-13, 13px/1.4 system-ui);color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.dshx-ac-composer-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dshx-ac-header-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 8px;border-radius:6px;font:var(--dsw-font-xs-13, 12.5px/1.4 system-ui);color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.dshx-ac-header-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dshx-ac-think-details{margin-bottom:7px;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.dshx-ac-think-details pre{white-space:pre-wrap;font:inherit;margin:5px 0 0;padding:6px 8px;border-radius:6px;background:rgba(127,127,127,.08)}
.dshx-ac pre.plain{white-space:pre-wrap;font:inherit;margin:0}
`
    function ensureStyle() {
      if (typeof document === 'undefined' || document.querySelector('style[data-plugin-css="' + NS + '"]')) return
      const tag = document.createElement('style')
      tag.dataset.plugin = NS
      tag.dataset.pluginCss = NS
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    // ------------------------------------------------------------- icons (Armillary emblem)
    function ArmillaryGlyph(props) {
      const sz = props?.size ?? props?.width ?? 16
      const { size: _s, ...rest } = props || {}
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', width: sz, height: sz, 'aria-hidden': true, ...rest },
        h('circle', { cx: 12, cy: 12, r: 8.2 }),
        h('ellipse', { cx: 12, cy: 12, rx: 8.2, ry: 3.4, transform: 'rotate(-28 12 12)' }),
        h('ellipse', { cx: 12, cy: 12, rx: 8.2, ry: 3.4, transform: 'rotate(28 12 12)' }),
        h('circle', { cx: 12, cy: 12, r: 1.8, fill: 'currentColor', stroke: 'none' })
      )
    }

    function SidebarPanelIcon({ size = 16 }) {
      return h(ArmillaryGlyph, { size })
    }

    function GuideIcon() {
      return h('svg', { viewBox: '0 0 48 48', className: 'dshx-ac-guide-icon', 'aria-hidden': true },
        h('rect', { x: 4, y: 4, width: 40, height: 40, rx: 12, fill: 'var(--dsw-alias-bg-layer-1)', stroke: 'var(--dsw-alias-border-l3)' }),
        h('g', { transform: 'translate(12 12)', stroke: '#c99a45', fill: 'none', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('circle', { cx: 12, cy: 12, r: 8.2 }),
          h('ellipse', { cx: 12, cy: 12, rx: 8.2, ry: 3.4, transform: 'rotate(-28 12 12)' }),
          h('ellipse', { cx: 12, cy: 12, rx: 8.2, ry: 3.4, transform: 'rotate(28 12 12)' }),
          h('circle', { cx: 12, cy: 12, r: 2, fill: '#c84b3c', stroke: 'none' })
        )
      )
    }

    // ------------------------------------------------------------- storage & HTTP helpers
    const readJson = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback } catch { return fallback } }
    const writeJson = (key, val) => { try { localStorage.setItem(key, JSON.stringify(val)) } catch { /* quota */ } }

    const markdownLabels = {
      code: { copyLabel: '复制', copiedLabel: '已复制', toolbarLabels: { codeLabel: '代码', wrapLabel: '换行', unwrapLabel: '不换行' } },
      footnotes: '脚注',
    }

    function renderMd(text, streaming = false) {
      if (!text) return null
      if (typeof primitives.MarkdownText === 'function') {
        return h(primitives.MarkdownText, { text, streaming, labels: markdownLabels })
      }
      return h('pre', { className: 'plain' }, text)
    }

    async function fetchJson(path, init) {
      const response = await fetch(BASE + path, { credentials: 'same-origin', ...init })
      const text = await response.text()
      let body = {}
      try { body = text ? JSON.parse(text) : {} } catch { body = { error: text.slice(0, 300) } }
      if (!response.ok) throw new Error(body.error || 'HTTP ' + response.status)
      return body
    }

    async function streamDeliberate(payload, signal, onEvent) {
      const response = await fetch(BASE + '/deliberate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      })
      if (!response.ok || !response.body) {
        let message = 'HTTP ' + response.status
        try { message = (await response.json()).error || message } catch { /* keep */ }
        onEvent({ type: 'error', message })
        return
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let terminal = false
      const handle = (line) => {
        if (!line.trim()) return
        let ev
        try { ev = JSON.parse(line) } catch { return }
        if (ev.type === 'session_complete' || ev.type === 'session_stopped' || ev.type === 'error') terminal = true
        onEvent(ev)
      }
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let idx
        while ((idx = buffer.indexOf('\n')) !== -1) {
          handle(buffer.slice(0, idx))
          buffer = buffer.slice(idx + 1)
        }
      }
      handle(buffer)
      if (!terminal) onEvent({ type: 'error', message: '连接提前中断' })
    }

    function fmtTokens(n) {
      if (!n || !Number.isFinite(n)) return '0'
      if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
      if (n >= 1e4) return (n / 1e3).toFixed(1) + 'K'
      return String(Math.round(n))
    }

    function fmtCost(amount, symbol = '¥') {
      const v = Number(amount)
      if (!Number.isFinite(v) || v <= 0) return symbol + '0.00'
      if (v < 0.01) return symbol + v.toFixed(4)
      if (v < 1) return symbol + v.toFixed(3)
      return symbol + v.toFixed(2)
    }

    /** Convert a saved dossier JSON into live panel state. */
    function sessionToViewState(s) {
      const proposals = {}
      const seatOrder = (s.seats || []).map((x) => x.seatId)
      for (const p of s.proposals || []) proposals[p.seatId] = { ...p, status: p.failed ? 'error' : 'done' }
      return {
        sessionId: s.sessionId,
        parentSessionId: s.parentSessionId || null,
        question: s.question || '',
        context: s.context || '',
        mode: s.mode || 'deep_debate',
        status: s.status || 'completed',
        phases: s.mode === 'fast_council' ? ['propose', 'critique', 'synthesize'] : ['propose', 'critique', 'rebuttal', 'vote', 'synthesize'],
        currentPhase: s.status === 'completed' ? 'done' : s.status,
        phaseTitle: s.status === 'completed' ? '议事已完成' : s.status === 'stopped' ? '已停止' : '历史卷宗',
        phaseSubtitle: '',
        seats: s.seats || [],
        seatOrder,
        proposals,
        peerReviews: s.peerReviews || [],
        initialScoreboard: s.initialScoreboard || null,
        rebuttalRounds: s.rebuttalRounds || [],
        finalVotes: s.finalVotes || [],
        finalScoreboard: s.finalScoreboard || s.initialScoreboard || null,
        synthesis: s.synthesis || null,
        synthesisStream: s.synthesis?.content || '',
        preflightFacts: s.preflightFacts || [],
        toolCalls: s.toolCalls || [],
        phaseProgress: null,
        stragglerWarning: null,
        metrics: s.metrics || { durationSec: 0, totalTokens: 0, totalCalls: 0, convergenceCurve: [] },
        error: '',
      }
    }

    function computeProgressPercent(view) {
      if (!view) return 0
      if (view.status === 'completed' || view.status === 'partial_error') return 100
      if (view.status === 'stopped' || view.status === 'error') return 100
      const phases = view.phases || ['propose', 'critique', 'rebuttal', 'vote', 'synthesize']
      if (view.currentPhase === 'assign_roles') return 6
      if (view.currentPhase === 'fact_check') return 12
      const idx = phases.indexOf(view.currentPhase)
      if (idx === -1) return 5
      const base = (idx / phases.length) * 100
      const span = 100 / phases.length
      const seatTotal = Math.max(1, view.seats?.length || 1)
      let done = 0
      if (view.currentPhase === 'propose') done = Object.values(view.proposals || {}).filter((p) => p.status === 'done' || p.status === 'error').length
      else if (view.currentPhase === 'critique') done = (view.peerReviews || []).length
      else if (view.currentPhase === 'vote') done = (view.finalVotes || []).length
      else if (view.currentPhase === 'synthesize') done = view.synthesisStream ? 0.55 * seatTotal : 0.15 * seatTotal
      else if (view.currentPhase === 'rebuttal') done = 0.5 * seatTotal
      return Math.min(97, Math.max(5, Math.round(base + (Math.min(done, seatTotal) / seatTotal) * span * 0.9)))
    }

    // ------------------------------------------------------------- sub-components

    function SeatDrawer({ groups, stances, seats, setSeats, prefs, setPrefs, error, onRefresh }) {
      const [filter, setFilter] = useState('')
      const f = filter.trim().toLowerCase()

      const addSeat = (provider, model, name) => {
        if (seats.length >= 6) return
        const countSame = seats.filter((s) => s.provider === provider && s.model === model).length
        const id = 'seat_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5)
        setSeats((prev) => [
          ...prev,
          {
            seatId: id,
            provider,
            model,
            displayName: countSame > 0 ? `${name} #${countSame + 1}` : name,
            stanceId: 'auto',
          },
        ])
      }

      const removeSeat = (seatId) => setSeats((prev) => prev.filter((s) => s.seatId !== seatId))
      const setSeatStance = (seatId, stanceId) =>
        setSeats((prev) => prev.map((s) => (s.seatId === seatId ? { ...s, stanceId } : s)))

      return h('div', { className: 'dshx-ac-drawer' },
        h('h4', null,
          h('span', null, `已选议事席位（${seats.length}/6，留空则自动挑选异构阵容）`),
          h('div', { style: { display: 'flex', gap: 6 } },
            seats.length > 0 ? h('button', { type: 'button', className: 'dshx-ac-btn', onClick: () => setSeats([]) }, '清空') : null,
            h('button', { type: 'button', className: 'dshx-ac-btn', onClick: onRefresh }, '刷新模型')
          )
        ),
        seats.length > 0
          ? h('div', { className: 'dshx-ac-seat-list' },
              seats.map((s, idx) =>
                h('div', { key: s.seatId, className: 'dshx-ac-seat-row' },
                  h('span', { className: 'prov' }, `#${idx + 1}`),
                  h('span', { className: 'name', title: `${s.provider}/${s.model}` }, s.displayName),
                  h('span', { className: 'prov' }, s.provider),
                  !prefs.autoAssignRoles && prefs.mode !== 'red_blue'
                    ? h('select', {
                        className: 'dshx-ac-select',
                        value: s.stanceId || 'auto',
                        onChange: (e) => setSeatStance(s.seatId, e.target.value),
                      },
                        h('option', { value: 'auto' }, '自动视角'),
                        stances.map((st) => h('option', { key: st.id, value: st.id }, st.name))
                      )
                    : null,
                  h('button', { type: 'button', className: 'dshx-ac-btn', onClick: () => removeSeat(s.seatId), title: '移除席位' }, '×')
                )
              )
            )
          : h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', marginBottom: 8 } },
              '可点下方任意模型加入席位（支持同模型多视角分身，最多 6 席）；不手动挑选时将自动从 DSH 可用模型中编排异构阵容。'
            ),
        h('input', {
          type: 'search',
          className: 'dshx-ac-picker-search',
          placeholder: '搜索 DSH 已配置模型…（点击即加入席位）',
          value: filter,
          onChange: (e) => setFilter(e.target.value),
        }),
        error ? h('div', { className: 'dshx-ac-err' }, '模型读取失败：' + error) : null,
        groups.length === 0 && !error ? h('div', { className: 'dshx-ac-thinking' }, '正在读取 DSH 可用模型…') : null,
        groups.map((g) => {
          const ms = g.models.filter((m) => !f || m.name.toLowerCase().includes(f) || m.id.toLowerCase().includes(f) || g.name.toLowerCase().includes(f))
          if (!ms.length) return null
          return h(React.Fragment, { key: g.id },
            h('div', { className: 'dshx-ac-group' }, g.name),
            ms.map((m) => {
              const cnt = seats.filter((s) => s.provider === g.id && s.model === m.id).length
              return h('div', {
                key: g.id + '\0' + m.id,
                className: 'dshx-ac-opt',
                onClick: () => addSeat(g.id, m.id, m.name),
                title: `点击加入：${g.id}/${m.id}`,
              },
                h('span', { className: 'mname' }, m.name),
                cnt > 0 ? h('span', { className: 'cnt' }, `×${cnt}`) : h('span', { style: { fontSize: 11, opacity: 0.55 } }, '+ 加入')
              )
            })
          )
        }),
        h('div', { className: 'dshx-ac-cfg-row' },
          h('label', null,
            h('input', {
              type: 'checkbox',
              checked: prefs.autoAssignRoles,
              disabled: prefs.mode === 'red_blue',
              onChange: (e) => setPrefs((p) => ({ ...p, autoAssignRoles: e.target.checked })),
            }),
            '自动分配互不重叠视角'
          ),
          prefs.mode !== 'fast_council'
            ? h('label', null,
                '交锋轮数 ',
                h('select', {
                  className: 'dshx-ac-select',
                  value: String(prefs.rebuttalRounds),
                  onChange: (e) => setPrefs((p) => ({ ...p, rebuttalRounds: Number(e.target.value) || 1 })),
                },
                  h('option', { value: '1' }, '1 轮（推荐）'),
                  h('option', { value: '2' }, '2 轮'),
                  h('option', { value: '3' }, '3 轮')
                )
              )
            : null,
          h('label', null,
            '首席裁决 ',
            h('select', {
              className: 'dshx-ac-select',
              value: prefs.arbiter ? `${prefs.arbiter.provider}\0${prefs.arbiter.model}` : '',
              onChange: (e) => {
                const v = e.target.value
                if (!v) return setPrefs((p) => ({ ...p, arbiter: null }))
                const [provider, ...rest] = v.split('\0')
                const model = rest.join('\0')
                const grp = groups.find((g) => g.id === provider)
                const mod = grp?.models.find((m) => m.id === model)
                setPrefs((p) => ({ ...p, arbiter: { provider, model, name: mod?.name || model } }))
              },
            },
              h('option', { value: '' }, '自动（盲评榜首，避免偏心）'),
              groups.map((g) =>
                h('optgroup', { key: g.id, label: g.name },
                  g.models.map((m) => h('option', { key: g.id + '\0' + m.id, value: g.id + '\0' + m.id }, m.name))
                )
              )
            )
          )
        )
      )
    }

    function HistoryDrawer({ items, currentId, onSelect, onDelete, onExport, onRefresh }) {
      const [q, setQ] = useState('')
      const f = q.trim().toLowerCase()
      const filtered = items.filter((it) => !f || (it.question || '').toLowerCase().includes(f) || (it.summary || '').toLowerCase().includes(f))
      return h('div', { className: 'dshx-ac-drawer' },
        h('h4', null,
          h('span', null, `历史决策卷宗（共 ${items.length} 份，含面板与 Agent 工具调用）`),
          h('button', { type: 'button', className: 'dshx-ac-btn', onClick: onRefresh }, '刷新')
        ),
        h('input', {
          type: 'search',
          className: 'dshx-ac-picker-search',
          placeholder: '搜索历史议题或摘要…',
          value: q,
          onChange: (e) => setQ(e.target.value),
        }),
        filtered.length === 0
          ? h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', padding: '6px 0' } }, '暂无匹配的决策卷宗。')
          : filtered.map((it) =>
              h('div', {
                key: it.sessionId,
                className: 'dshx-ac-hist-item' + (it.sessionId === currentId ? ' cur' : ''),
                onClick: () => onSelect(it.sessionId),
              },
                h('div', { className: 'info' },
                  h('div', { className: 'q', title: it.question }, it.question),
                  h('div', { className: 'meta' },
                    `${it.source === 'agent_tool' ? '[Agent] ' : ''}${it.mode} · 共识 ${it.consensusIndex ?? 0}% · ${it.seatCount} 席 · ${fmtTokens(it.totalTokens)} tok${it.costCny > 0 ? ' · ' + fmtCost(it.costCny, '¥') : ''} · ${(it.createdAt || '').slice(0, 16).replace('T', ' ')}`
                  )
                ),
                h('button', {
                  type: 'button',
                  className: 'dshx-ac-btn',
                  title: '导出 Markdown 白皮书',
                  onClick: (e) => { e.stopPropagation(); onExport(it.sessionId) },
                }, 'MD'),
                h('button', {
                  type: 'button',
                  className: 'dshx-ac-btn',
                  title: '删除此卷宗',
                  onClick: (e) => { e.stopPropagation(); onDelete(it.sessionId) },
                }, '×')
              )
            )
      )
    }

    function CostDrawer({ report, loading, error, days, setDays, currency, setCurrency, onRefresh, onOpenSession }) {
      const sym = currency === 'USD' ? '$' : '¥'
      const pick = (row) => (currency === 'USD' ? row?.costUsd : row?.costCny)
      const altSym = currency === 'USD' ? '¥' : '$'
      const pickAlt = (row) => (currency === 'USD' ? row?.costCny : row?.costUsd)
      const totals = report?.totals
      const ranges = [
        { v: 1, l: '今日' },
        { v: 7, l: '7 天' },
        { v: 30, l: '30 天' },
        { v: 90, l: '90 天' },
        { v: 0, l: '全部' },
      ]
      return h('div', { className: 'dshx-ac-drawer', style: { maxHeight: '62%' } },
        h('h4', null,
          h('span', null, '枢机度支费用（与「设置 → 用量与费用」同价目同汇率）'),
          h('div', { style: { display: 'flex', gap: 5, alignItems: 'center' } },
            h('button', { type: 'button', className: 'dshx-ac-btn' + (currency === 'CNY' ? ' on' : ''), onClick: () => setCurrency('CNY') }, '¥'),
            h('button', { type: 'button', className: 'dshx-ac-btn' + (currency === 'USD' ? ' on' : ''), onClick: () => setCurrency('USD') }, '$'),
            h('button', { type: 'button', className: 'dshx-ac-btn', onClick: () => onRefresh(true) }, loading ? '统计中…' : '刷新')
          )
        ),
        h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 9 } },
          ranges.map((r) =>
            h('button', {
              key: r.v,
              type: 'button',
              className: 'dshx-ac-btn' + (days === r.v ? ' on' : ''),
              onClick: () => setDays(r.v),
            }, r.l)
          )
        ),
        error ? h('div', { className: 'dshx-ac-err' }, '度支读取失败：' + error) : null,
        loading && !report ? h('div', { className: 'dshx-ac-thinking' }, '正在汇总枢机用量与费用…') : null,
        report
          ? h('div', null,
              h('div', { className: 'dshx-ac-kpis' },
                h('div', { className: 'dshx-ac-kpi' },
                  h('div', { className: 'k' }, '区间估算费用'),
                  h('div', { className: 'v', style: { color: '#d2691e' } }, fmtCost(pick(totals), sym)),
                  h('div', { style: { fontSize: 10.5, opacity: 0.6 } }, '≈ ' + fmtCost(pickAlt(totals), altSym))
                ),
                h('div', { className: 'dshx-ac-kpi' },
                  h('div', { className: 'k' }, '总 Token（四桶互斥）'),
                  h('div', { className: 'v' }, fmtTokens(totals?.total)),
                  h('div', { style: { fontSize: 10.5, opacity: 0.6 } }, `入 ${fmtTokens(totals?.input)} · 出 ${fmtTokens(totals?.output)} · 缓读 ${fmtTokens(totals?.cacheRead)}`)
                ),
                h('div', { className: 'dshx-ac-kpi' },
                  h('div', { className: 'k' }, '议事场次 / 调用'),
                  h('div', { className: 'v' }, `${totals?.sessions ?? 0} 场 / ${totals?.calls ?? 0} 次`),
                  totals?.reasoning > 0 ? h('div', { style: { fontSize: 10.5, opacity: 0.6 } }, `含思考 ${fmtTokens(totals.reasoning)}（不重复计费）`) : null
                )
              ),
              (report.byModel?.length || 0) > 0
                ? h('div', { className: 'dshx-ac-table-wrap' },
                    h('table', { className: 'dshx-ac-table' },
                      h('thead', null,
                        h('tr', null,
                          h('th', null, '模型'),
                          h('th', { className: 'num' }, '调用'),
                          h('th', { className: 'num' }, '输入'),
                          h('th', { className: 'num' }, '输出'),
                          h('th', { className: 'num' }, '缓存读'),
                          h('th', { className: 'num' }, '估算费用')
                        )
                      ),
                      h('tbody', null,
                        report.byModel.map((m) =>
                          h('tr', { key: m.label },
                            h('td', { title: (m.routes || []).join(', ') }, m.label),
                            h('td', { className: 'num' }, String(m.calls)),
                            h('td', { className: 'num' }, fmtTokens(m.input)),
                            h('td', { className: 'num' }, fmtTokens(m.output)),
                            h('td', { className: 'num' }, fmtTokens(m.cacheRead)),
                            h('td', { className: 'num', style: { color: '#d2691e', fontWeight: 600 } }, fmtCost(pick(m), sym))
                          )
                        )
                      )
                    )
                  )
                : h('div', { style: { fontSize: 12, opacity: 0.65, padding: '4px 0 8px' } }, '所选时间区间内暂无枢机议事消耗记录。'),
              (report.byDay?.length || 0) > 0
                ? h('div', { className: 'dshx-ac-table-wrap' },
                    h('table', { className: 'dshx-ac-table' },
                      h('thead', null,
                        h('tr', null,
                          h('th', null, '日期'),
                          h('th', { className: 'num' }, '场次'),
                          h('th', { className: 'num' }, '调用'),
                          h('th', { className: 'num' }, '总 Token'),
                          h('th', { className: 'num' }, '估算费用')
                        )
                      ),
                      h('tbody', null,
                        report.byDay.slice(0, 14).map((d) =>
                          h('tr', { key: d.date },
                            h('td', null, d.date),
                            h('td', { className: 'num' }, String(d.sessions)),
                            h('td', { className: 'num' }, String(d.calls)),
                            h('td', { className: 'num' }, fmtTokens(d.total)),
                            h('td', { className: 'num', style: { color: '#d2691e', fontWeight: 600 } }, fmtCost(pick(d), sym))
                          )
                        )
                      )
                    )
                  )
                : null,
              h('div', { style: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary)', lineHeight: 1.55 } },
                `牌价核对于 ${report.pricesAsOf || '—'}；汇率 1 USD = ¥${report.rate?.value ? report.rate.value.toFixed(4) : '7.1000'}（${report.rate?.source || 'fallback'}）。所有枢机消耗同时自动并入 DeepSeek Harness「设置 → 用量与费用」总账。`
              )
            )
          : null
      )
    }

    function ProposalCard({ seat, proposal }) {
      const [full, setFull] = useState(false)
      const [copied, setCopied] = useState(false)
      const status = proposal?.status || 'streaming'
      const text = proposal?.content || ''
      return h('div', { className: 'dshx-ac-card' },
        h('div', { className: 'dshx-ac-card-head' },
          h('span', { className: 'dshx-ac-dot ' + status }),
          h('span', { className: 'name', title: `${seat.provider}/${seat.model}` }, seat.displayName),
          seat.stanceName ? h('span', { className: 'stance', title: seat.roleReason || seat.stanceName }, seat.stanceName) : null,
          seat.alias ? h('span', { className: 'alias' }, seat.alias) : null
        ),
        h('div', { className: 'dshx-ac-card-body' + (full ? ' full' : '') },
          proposal?.reasoning
            ? h('details', { className: 'dshx-ac-think-details' },
                h('summary', null, '思考过程'),
                h('pre', null, proposal.reasoning)
              )
            : null,
          text
            ? renderMd(text, status === 'streaming')
            : status === 'streaming'
              ? h('div', { className: 'dshx-ac-thinking' }, proposal?.thinking ? '深度思考中…' : '正在独立立论…')
              : null,
          proposal?.error ? h('div', { className: 'dshx-ac-err' }, '⚠ ' + proposal.error) : null
        ),
        h('div', { className: 'dshx-ac-card-foot' },
          proposal?.latencyMs ? h('span', null, (proposal.latencyMs / 1000).toFixed(1) + 's') : null,
          proposal?.tokens ? h('span', null, fmtTokens(proposal.tokens) + ' tok') : null,
          proposal?.costCny > 0 ? h('span', { style: { color: '#d2691e' } }, fmtCost(proposal.costCny, '¥')) : null,
          h('span', { style: { flex: 1 } }),
          text ? h('button', { type: 'button', className: 'dshx-ac-btn', onClick: () => setFull((v) => !v) }, full ? '收起' : '展开') : null,
          text ? h('button', {
            type: 'button',
            className: 'dshx-ac-btn',
            onClick: () => { navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) }) },
          }, copied ? '已复制' : '复制') : null
        )
      )
    }

    // ------------------------------------------------------------- main panel body

    function AgoraCouncilBody(props) {
      const { sessionId } = props
      const info = typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined
      const visible = info?.tab?.visible !== false

      const [groups, setGroups] = useState([])
      const [stances, setStances] = useState([])
      const [groupsError, setGroupsError] = useState('')
      const [seats, setSeats] = useState(() => {
        const saved = readJson(SEATS_KEY, [])
        return Array.isArray(saved) ? saved.filter((s) => s && s.provider && s.model) : []
      })
      const [prefs, setPrefs] = useState(() => ({ ...DEFAULT_PREFS, ...(readJson(PREFS_KEY, {}) || {}) }))
      const [drawer, setDrawer] = useState(null) // null | 'seats' | 'history' | 'cost'
      const [historyList, setHistoryList] = useState([])
      const [costReport, setCostReport] = useState(null)
      const [costLoading, setCostLoading] = useState(false)
      const [costError, setCostError] = useState('')
      const [costDays, setCostDays] = useState(30)
      const [currency, setCurrency] = useState('CNY')
      const [activeTab, setActiveTab] = useState('synthesis')
      const [view, setView] = useState(null)
      const [running, setRunning] = useState(false)
      const [elapsedSec, setElapsedSec] = useState(0)
      const [draft, setDraft] = useState('')
      const [bgContext, setBgContext] = useState('')
      const [showBg, setShowBg] = useState(false)
      const [followupText, setFollowupText] = useState('')
      const [copiedSyn, setCopiedSyn] = useState(false)

      const abortRef = useRef(null)
      const runIdRef = useRef('')
      const inputRef = useRef(null)
      const startTimeRef = useRef(0)

      useEffect(() => { ensureStyle() }, [])
      useEffect(() => { writeJson(SEATS_KEY, seats) }, [seats])
      useEffect(() => { writeJson(PREFS_KEY, prefs) }, [prefs])
      useEffect(() => { if (visible) setTimeout(() => inputRef.current?.focus(), 40) }, [visible])

      const refreshModels = useCallback(() => {
        fetchJson('/models')
          .then((data) => {
            setGroups(data.groups || [])
            setStances(data.stances || [])
            setGroupsError('')
          })
          .catch((e) => setGroupsError(e?.message || String(e)))
      }, [])

      const refreshHistory = useCallback(() => {
        fetchJson('/sessions?limit=50')
          .then((data) => setHistoryList(data.sessions || []))
          .catch(() => {})
      }, [])

      const refreshCost = useCallback((force = false, daysOverride) => {
        const d = daysOverride !== undefined ? daysOverride : costDays
        setCostLoading(true)
        fetchJson(`/cost?days=${d}${force ? '&force=1' : ''}`)
          .then((data) => { setCostReport(data); setCostError('') })
          .catch((e) => setCostError(e?.message || String(e)))
          .finally(() => setCostLoading(false))
      }, [costDays])

      useEffect(() => { refreshModels(); refreshHistory() }, [refreshModels, refreshHistory])
      useEffect(() => { if (drawer === 'cost') refreshCost(false, costDays) }, [drawer, costDays, refreshCost])

      useEffect(() => {
        if (!running) return
        const id = setInterval(() => {
          setElapsedSec(Math.round(((Date.now() - startTimeRef.current) / 1000) * 10) / 10)
        }, 250)
        return () => clearInterval(id)
      }, [running])

      useEffect(() => () => { abortRef.current?.abort() }, [])

      const stopCouncil = useCallback(() => {
        const rid = runIdRef.current
        abortRef.current?.abort()
        if (rid) {
          fetchJson('/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runId: rid }) }).catch(() => {})
        }
      }, [])

      const skipSlowSeats = useCallback(() => {
        const rid = runIdRef.current
        if (!rid) return
        fetchJson('/skip-phase', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ runId: rid }),
        }).catch(() => {})
      }, [])

      const startCouncil = useCallback((rawQuestion, opts = {}) => {
        const question = String(rawQuestion ?? draft).trim()
        if (!question || running) return
        abortRef.current?.abort()
        const ctrl = new AbortController()
        abortRef.current = ctrl
        runIdRef.current = ''
        startTimeRef.current = Date.now()
        setElapsedSec(0)
        setRunning(true)
        setDrawer(null)
        setActiveTab('proposals')

        const mode = opts.mode || prefs.mode
        const payload = {
          question,
          context: opts.context ?? bgContext,
          mode,
          rebuttalRounds: prefs.rebuttalRounds,
          seats: seats.length >= 2 ? seats : undefined,
          arbiter: prefs.arbiter || undefined,
          autoAssignRoles: prefs.autoAssignRoles,
          withContext: Boolean(sessionId && prefs.withContext),
          enableTools: prefs.enableTools,
          dshSessionId: sessionId || undefined,
          parentSessionId: opts.parentSessionId || undefined,
        }

        if (!opts.keepDraft) {
          setDraft('')
          if (opts.parentSessionId) setFollowupText('')
        }

        setView({
          sessionId: '',
          parentSessionId: opts.parentSessionId || null,
          question,
          context: payload.context,
          mode,
          status: 'running',
          phases: mode === 'fast_council' ? ['propose', 'critique', 'synthesize'] : ['propose', 'critique', 'rebuttal', 'vote', 'synthesize'],
          currentPhase: 'assign_roles',
          phaseTitle: '正在召集枢机席位…',
          phaseSubtitle: '验证 DSH 可用模型并准备并发立论',
          seats: seats.length >= 2 ? seats : [],
          seatOrder: seats.map((s) => s.seatId),
          proposals: {},
          peerReviews: [],
          initialScoreboard: null,
          rebuttalRounds: [],
          finalVotes: [],
          finalScoreboard: null,
          synthesis: null,
          synthesisStream: '',
          preflightFacts: [],
          toolCalls: [],
          phaseProgress: null,
          stragglerWarning: null,
          metrics: { durationSec: 0, totalTokens: 0, totalCalls: 0, convergenceCurve: [] },
          error: '',
        })

        const onEvent = (ev) => {
          if (!ev || ev.type === 'ping') return
          if (ev.type === 'run_started') {
            runIdRef.current = ev.runId || ''
            return
          }
          setView((prev) => {
            if (!prev) return prev
            switch (ev.type) {
              case 'session_init': {
                const initProps = {}
                for (const s of ev.seats || []) initProps[s.seatId] = { seatId: s.seatId, content: '', status: 'streaming' }
                return {
                  ...prev,
                  sessionId: ev.sessionId,
                  mode: ev.mode,
                  phases: ev.phases || prev.phases,
                  seats: ev.seats || prev.seats,
                  seatOrder: (ev.seats || []).map((s) => s.seatId),
                  proposals: initProps,
                }
              }
              case 'roles_assigned':
                return { ...prev, seats: ev.seats || prev.seats }
              case 'fact_check_ready':
                return { ...prev, preflightFacts: ev.facts || [] }
              case 'phase_start':
                if (ev.phase === 'synthesize') setActiveTab('synthesis')
                return {
                  ...prev,
                  currentPhase: ev.phase,
                  phaseTitle: ev.title || prev.phaseTitle,
                  phaseSubtitle: ev.subtitle || '',
                  phaseProgress: null,
                  stragglerWarning: null,
                }
              case 'phase_progress':
                return {
                  ...prev,
                  phaseProgress: {
                    phase: ev.phase,
                    completed: ev.completed,
                    total: ev.total,
                    pendingSeats: ev.pendingSeats || [],
                    canSkip: Boolean(ev.canSkip),
                  },
                }
              case 'straggler_warning':
                return {
                  ...prev,
                  stragglerWarning: {
                    phase: ev.phase,
                    graceSeconds: ev.graceSeconds,
                    pendingSeats: ev.pendingSeats || [],
                  },
                }
              case 'phase_stragglers_skipped':
                return { ...prev, stragglerWarning: null }
              case 'seat_stream': {
                if (ev.phase !== 'propose') return prev
                const cur = prev.proposals[ev.seatId] || { seatId: ev.seatId, content: '', status: 'streaming' }
                return {
                  ...prev,
                  proposals: { ...prev.proposals, [ev.seatId]: { ...cur, content: (cur.content || '') + (ev.delta || ''), status: 'streaming' } },
                }
              }
              case 'seat_stream_reset': {
                if (ev.phase !== 'propose') return prev
                const cur = prev.proposals[ev.seatId] || { seatId: ev.seatId, content: '', status: 'streaming' }
                return { ...prev, proposals: { ...prev.proposals, [ev.seatId]: { ...cur, content: '' } } }
              }
              case 'seat_thinking': {
                if (ev.phase !== 'propose') return prev
                const cur = prev.proposals[ev.seatId] || { seatId: ev.seatId, content: '', status: 'streaming' }
                if (cur.thinking) return prev
                return { ...prev, proposals: { ...prev.proposals, [ev.seatId]: { ...cur, thinking: true } } }
              }
              case 'proposal_ready': {
                const p = ev.proposal
                return {
                  ...prev,
                  proposals: { ...prev.proposals, [p.seatId]: { ...p, status: p.failed ? 'error' : 'done' } },
                }
              }
              case 'review_ready':
                return { ...prev, peerReviews: [...prev.peerReviews, ev.review] }
              case 'scoreboard_update':
                return ev.stage === 'initial'
                  ? { ...prev, initialScoreboard: ev.scoreboard, finalScoreboard: prev.finalScoreboard || ev.scoreboard }
                  : { ...prev, finalScoreboard: ev.scoreboard }
              case 'rebuttal_round_start':
                return {
                  ...prev,
                  rebuttalRounds: [...prev.rebuttalRounds, { roundNum: ev.roundNum, turns: [], avgConfidence: 0 }],
                }
              case 'rebuttal_ready': {
                const rounds = prev.rebuttalRounds.map((r) =>
                  r.roundNum === ev.roundNum ? { ...r, turns: [...r.turns, ev.turn] } : r
                )
                return { ...prev, rebuttalRounds: rounds }
              }
              case 'vote_ready':
                return { ...prev, finalVotes: [...prev.finalVotes, ev.vote] }
              case 'tool_call':
                return { ...prev, toolCalls: [...prev.toolCalls, { ...ev, pending: true }] }
              case 'tool_result': {
                const idx = prev.toolCalls.findIndex((tc) => tc.callId && tc.callId === ev.callId)
                const nextCalls = [...prev.toolCalls]
                if (idx >= 0) nextCalls[idx] = { ...ev, pending: false }
                else nextCalls.push({ ...ev, pending: false })
                return { ...prev, toolCalls: nextCalls }
              }
              case 'usage_update':
                return { ...prev, metrics: ev.metrics || prev.metrics }
              case 'synthesis_reset':
                return { ...prev, synthesisStream: '' }
              case 'synthesis_stream':
                return { ...prev, synthesisStream: (prev.synthesisStream || '') + (ev.delta || '') }
              case 'synthesis_ready':
                setActiveTab('synthesis')
                return { ...prev, synthesis: ev.synthesis, synthesisStream: ev.synthesis?.content || prev.synthesisStream }
              case 'session_complete':
                return {
                  ...prev,
                  status: prev.synthesis?.failed ? 'partial_error' : 'completed',
                  currentPhase: 'done',
                  phaseTitle: '议事已完成 · 枢机钦定',
                  phaseSubtitle: '',
                  metrics: ev.metrics || prev.metrics,
                }
              case 'session_stopped':
                return {
                  ...prev,
                  status: 'stopped',
                  currentPhase: 'stopped',
                  phaseTitle: '讨论已手动停止',
                  metrics: ev.metrics || prev.metrics,
                }
              case 'error':
                return {
                  ...prev,
                  status: 'error',
                  error: ev.message || '执行异常',
                  phaseTitle: '讨论中断',
                }
              default:
                return prev
            }
          })
        }

        streamDeliberate(payload, ctrl.signal, onEvent)
          .catch((err) => {
            if (!ctrl.signal.aborted) {
              setView((prev) => (prev ? { ...prev, status: 'error', error: err?.message || String(err) } : prev))
            }
          })
          .finally(() => {
            setRunning(false)
            runIdRef.current = ''
            refreshHistory()
          })
      }, [draft, running, prefs, bgContext, seats, sessionId, refreshHistory])

      // /council command hand-off
      const startRef = useRef(startCouncil)
      startRef.current = startCouncil
      useEffect(() => {
        if (!sessionId) return
        let cancelled = false
        const pull = async () => {
          try {
            const { questions } = await fetchJson('/pending?sessionId=' + encodeURIComponent(sessionId))
            if (cancelled || !Array.isArray(questions) || questions.length === 0) return
            startRef.current(questions[questions.length - 1], { keepDraft: true })
          } catch { /* none */ }
        }
        const onSignal = (ev) => { if (!ev.detail || ev.detail === sessionId) void pull() }
        void pull()
        window.addEventListener(PENDING_EVENT, onSignal)
        return () => { cancelled = true; window.removeEventListener(PENDING_EVENT, onSignal) }
      }, [sessionId])

      const loadSessionById = useCallback((id) => {
        if (running) return
        fetchJson('/session?id=' + encodeURIComponent(id))
          .then((data) => {
            if (data.session) {
              setView(sessionToViewState(data.session))
              setActiveTab('synthesis')
              setDrawer(null)
            }
          })
          .catch((e) => setView((prev) => (prev ? { ...prev, error: e.message } : prev)))
      }, [running])

      const deleteSessionById = useCallback((id) => {
        fetchJson('/session?id=' + encodeURIComponent(id), { method: 'DELETE' })
          .then(() => {
            refreshHistory()
            setView((prev) => (prev?.sessionId === id ? null : prev))
          })
          .catch(() => {})
      }, [refreshHistory])

      const exportSessionMd = useCallback((id) => {
        if (!id || typeof document === 'undefined') return
        const a = document.createElement('a')
        a.href = `${BASE}/session?id=${encodeURIComponent(id)}&format=markdown`
        a.download = `${id}.md`
        document.body.appendChild(a)
        a.click()
        a.remove()
      }, [])

      const copyWhitepaper = useCallback(() => {
        const text = view?.synthesis?.content || view?.synthesisStream || ''
        if (!text) return
        navigator.clipboard?.writeText(text).then(() => {
          setCopiedSyn(true)
          setTimeout(() => setCopiedSyn(false), 1400)
        })
      }, [view])

      const activeScoreboard = view?.finalScoreboard || view?.initialScoreboard || null
      const progressPct = useMemo(() => computeProgressPercent(view), [view])

      // ------------------------------------------------------------- tab content renderers
      function renderSynthesisTab() {
        const synText = view.synthesis?.content || view.synthesisStream || ''
        const completed = view.status === 'completed'
        return h('div', null,
          h('div', { className: 'dshx-ac-kpis' },
            h('div', { className: 'dshx-ac-kpi' },
              h('div', { className: 'k' }, '共识指数'),
              h('div', { className: 'v gold' }, activeScoreboard ? `${activeScoreboard.consensusIndex}%` : '计算中')
            ),
            h('div', { className: 'dshx-ac-kpi' },
              h('div', { className: 'k' }, "Kendall's W"),
              h('div', { className: 'v' }, activeScoreboard ? String(activeScoreboard.kendallsW) : '—')
            ),
            h('div', { className: 'dshx-ac-kpi' },
              h('div', { className: 'k' }, '参与席位'),
              h('div', { className: 'v' }, `${view.seats.length} 席`)
            ),
            h('div', { className: 'dshx-ac-kpi' },
              h('div', { className: 'k' }, '总用量 / 耗时'),
              h('div', { className: 'v' }, `${fmtTokens(view.metrics?.totalTokens)} · ${running ? elapsedSec : (view.metrics?.durationSec || 0)}s`)
            ),
            h('div', { className: 'dshx-ac-kpi' },
              h('div', { className: 'k' }, '本场估算费用'),
              h('div', { className: 'v', style: { color: '#d2691e' } }, fmtCost(view.metrics?.costCny, '¥')),
              view.metrics?.costUsd > 0 ? h('div', { style: { fontSize: 10.5, opacity: 0.6 } }, '≈ ' + fmtCost(view.metrics.costUsd, '$')) : null
            )
          ),
          h('div', { className: 'dshx-ac-syn' },
            h('div', { className: 'dshx-ac-syn-head' },
              h(ArmillaryGlyph, { width: 15, height: 15, style: { color: 'var(--ac-gold)' } }),
              h('span', null, view.synthesis?.arbiterName || (running ? '等待首席枢机综合裁决…' : '综合裁决白皮书')),
              completed ? h('span', { className: 'dshx-ac-seal' }, '枢机钦定') : null
            ),
            synText
              ? renderMd(synText, running && view.currentPhase === 'synthesize')
              : h('div', { className: 'dshx-ac-thinking' }, running ? '前序阶段完成后将自动汇总最优决策白皮书…' : '暂无综合结论。'),
            synText && !running
              ? h('div', { className: 'dshx-ac-syn-foot' },
                  h('button', { type: 'button', className: 'dshx-ac-btn', onClick: copyWhitepaper }, copiedSyn ? '已复制白皮书' : '复制结论'),
                  view.sessionId ? h('button', { type: 'button', className: 'dshx-ac-btn', onClick: () => exportSessionMd(view.sessionId) }, '导出完整 .md') : null,
                  h('span', { style: { flex: 1 } }),
                  activeScoreboard ? h('span', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)' } }, activeScoreboard.consensusLabel) : null
                )
              : null
          ),
          view.sessionId && !running
            ? h('div', { className: 'dshx-ac-followup' },
                h('input', {
                  type: 'text',
                  placeholder: '追加新约束再博弈（例如：预算砍半、周期压到 6 周…）',
                  value: followupText,
                  onChange: (e) => setFollowupText(e.target.value),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter' && followupText.trim()) {
                      startCouncil(followupText, { parentSessionId: view.sessionId })
                    }
                  },
                }),
                h('button', {
                  type: 'button',
                  className: 'dshx-ac-btn gold',
                  disabled: !followupText.trim(),
                  onClick: () => startCouncil(followupText, { parentSessionId: view.sessionId }),
                }, '追加博弈')
              )
            : null
        )
      }

      function renderScoreboardTab() {
        if (!activeScoreboard || !activeScoreboard.leaderboard?.length) {
          return h('div', { className: 'dshx-ac-thinking' }, running ? '等待阶段二盲评完成后生成共识榜单…' : '暂无榜单数据。')
        }
        return h('div', null,
          activeScoreboard.blindMode === 'leave_one_out'
            ? h('div', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-tertiary)', marginBottom: 7 } },
                '已启用「留一法盲评」：每位 AI 仅对其他外部方案打分排序，自动剔除自评偏心。'
              )
            : null,
          h('div', { className: 'dshx-ac-table-wrap' },
            h('table', { className: 'dshx-ac-table' },
              h('thead', null,
                h('tr', null,
                  h('th', null, '#'),
                  h('th', null, '代号'),
                  h('th', null, '模型 / 视角'),
                  h('th', { className: 'num' }, '综合分'),
                  h('th', { className: 'num' }, '逻辑'),
                  h('th', { className: 'num' }, '可行'),
                  h('th', { className: 'num' }, '风控'),
                  h('th', { className: 'num' }, '洞察'),
                  h('th', { className: 'num' }, 'Borda'),
                  h('th', { className: 'num' }, '首推')
                )
              ),
              h('tbody', null,
                activeScoreboard.leaderboard.map((row, idx) =>
                  h('tr', { key: row.alias },
                    h('td', null, idx === 0 ? '🏆 1' : String(idx + 1)),
                    h('td', { style: { fontFamily: 'monospace' } }, row.alias),
                    h('td', null, h('div', { style: { fontWeight: 600 } }, row.displayName), h('div', { style: { fontSize: 11, opacity: 0.65 } }, row.stanceName)),
                    h('td', { className: 'num', style: { fontWeight: 700, color: idx === 0 ? 'var(--ac-gold)' : 'inherit' } }, String(row.compositeScore)),
                    h('td', { className: 'num' }, String(row.criteria?.logic ?? '—')),
                    h('td', { className: 'num' }, String(row.criteria?.feasibility ?? '—')),
                    h('td', { className: 'num' }, String(row.criteria?.risk_control ?? '—')),
                    h('td', { className: 'num' }, String(row.criteria?.insight ?? '—')),
                    h('td', { className: 'num' }, String(row.bordaPoints)),
                    h('td', { className: 'num' }, String(row.firstPlaceVotes))
                  )
                )
              )
            )
          ),
          view.finalVotes?.length
            ? h('div', { className: 'dshx-ac-section' },
                h('div', { className: 'dshx-ac-section-title' }, '终局表决与保留前提'),
                view.finalVotes.map((v, i) =>
                  h('div', { key: i, className: 'dshx-ac-item' },
                    v.failed
                      ? h('div', { className: 'dshx-ac-err' }, `${v.voterName} 投票失败：${v.error}`)
                      : h('div', null,
                          h('div', null, h('b', null, v.voterName), ' 首推 ', h('b', { style: { color: 'var(--ac-gold)' } }, '方案 ' + v.endorsedAlias), `（${(v.ranking || []).join(' > ')}）`),
                          v.rationale ? h('div', { style: { marginTop: 3 } }, v.rationale) : null,
                          v.caveat ? h('div', { style: { marginTop: 3, fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' } }, '⚠ 注意前提：' + v.caveat) : null
                        )
                  )
                )
              )
            : null
        )
      }

      function renderProposalsTab() {
        return h('div', { className: 'dshx-ac-grid' },
          view.seats.map((seat) =>
            h(ProposalCard, { key: seat.seatId, seat, proposal: view.proposals[seat.seatId] })
          )
        )
      }

      function renderDebateTab() {
        return h('div', null,
          h('div', { className: 'dshx-ac-section' },
            h('div', { className: 'dshx-ac-section-title' }, `阶段二 · 匿名交叉质询（${view.peerReviews.length} 份评审）`),
            view.peerReviews.length === 0
              ? h('div', { className: 'dshx-ac-thinking' }, running ? '等待匿名互评…' : '暂无互评记录。')
              : view.peerReviews.map((rev, i) =>
                  h('div', { key: i, className: 'dshx-ac-item' },
                    h('div', { style: { fontWeight: 600, marginBottom: 4 } }, `${rev.reviewerName}（${rev.reviewerStance || ''}） · 排序：${(rev.ranking || []).join(' > ')}`),
                    rev.failed
                      ? h('div', { className: 'dshx-ac-err' }, (rev.skipped ? '⏭ 已跳过慢席：' : '') + rev.error)
                      : (rev.critiques || []).map((c, j) =>
                          h('div', { key: j, style: { marginTop: 4, paddingLeft: 8, borderLeft: '2px solid var(--dsw-alias-border-l3)' } },
                            h('b', null, `评方案 ${c.targetAlias}`),
                            c.merit ? h('div', null, '✓ 优点：' + c.merit) : null,
                            c.flaw ? h('div', { style: { color: 'var(--ac-cinnabar)' } }, '✕ 挑刺：' + c.flaw) : null
                          )
                        )
                  )
                )
          ),
          view.rebuttalRounds?.length
            ? h('div', { className: 'dshx-ac-section' },
                h('div', { className: 'dshx-ac-section-title' }, '阶段三 · 多轮交锋与修正'),
                view.rebuttalRounds.map((round) =>
                  h('div', { key: round.roundNum, style: { marginBottom: 10 } },
                    h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 5, color: 'var(--ac-gold)' } }, `第 ${round.roundNum} 轮交锋`),
                    (round.turns || []).map((t, idx) =>
                      h('div', { key: idx, className: 'dshx-ac-item' },
                        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 } },
                          h('b', null, `${t.seatName}（方案 ${t.alias}）`),
                          h('span', { className: 'dshx-ac-badge ' + t.stanceAction }, t.stanceAction),
                          !t.failed ? h('span', { style: { marginLeft: 'auto', fontSize: 11.5, opacity: 0.7 } }, `置信度 ${t.confidence}%`) : null
                        ),
                        t.failed
                          ? h('div', { className: 'dshx-ac-err' }, t.error)
                          : h('div', null,
                              t.keyRebuttal ? h('div', null, h('b', null, '坚持/反驳：'), t.keyRebuttal) : null,
                              t.concessions ? h('div', { style: { marginTop: 2 } }, h('b', null, '吸收/修正：'), t.concessions) : null,
                              t.refinedProposal
                                ? h('details', { style: { marginTop: 5 } },
                                    h('summary', { style: { cursor: 'pointer', fontSize: 12, opacity: 0.75 } }, '查看修正版建议'),
                                    h('div', { style: { marginTop: 5 } }, renderMd(t.refinedProposal))
                                  )
                                : null
                            )
                      )
                    )
                  )
                )
              )
            : null
        )
      }

      function renderToolsTab() {
        if (!view.toolCalls?.length) {
          return h('div', { style: { fontSize: 12.5, color: 'var(--dsw-alias-label-tertiary)' } }, '本次讨论未调用查证工具。')
        }
        return h('div', null,
          view.toolCalls.map((tc, i) =>
            h('div', { key: tc.callId || i, className: 'dshx-ac-item' },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
                h('b', null, tc.toolName),
                h('span', { style: { fontSize: 11.5, opacity: 0.7 } }, `${tc.seatName} · ${tc.phase}`),
                h('span', { style: { marginLeft: 'auto', fontSize: 11, color: tc.pending ? 'var(--ac-blue)' : tc.ok ? 'var(--ac-ok)' : 'var(--ac-cinnabar)' } },
                  tc.pending ? '执行中…' : tc.ok ? `成功 ${tc.latencyMs ?? 0}ms` : '失败'
                )
              ),
              h('pre', { className: 'plain', style: { fontSize: 11.5, opacity: 0.75, marginTop: 4 } }, JSON.stringify(tc.arguments || {})),
              tc.output ? h('div', { style: { marginTop: 5, paddingTop: 5, borderTop: '.5px solid var(--dsw-alias-border-l3)', whiteSpace: 'pre-wrap', fontSize: 12 } }, tc.output) : null
            )
          )
        )
      }

      // ------------------------------------------------------------- layout
      return h('div', { className: 'dshx-ac', 'data-dshx-agora-council': sessionId },
        // Top control bar
        h('div', { className: 'dshx-ac-bar' },
          h('button', {
            type: 'button',
            className: 'dshx-ac-btn' + (drawer === 'seats' ? ' on' : ''),
            onClick: () => setDrawer((d) => (d === 'seats' ? null : 'seats')),
            title: '选择参会模型与立场分工',
          }, `席位 (${seats.length || '自动'}) ${drawer === 'seats' ? '▴' : '▾'}`),
          h('select', {
            className: 'dshx-ac-select',
            value: prefs.mode,
            disabled: running,
            title: '思辨协议',
            onChange: (e) => setPrefs((p) => ({ ...p, mode: e.target.value })),
          },
            h('option', { value: 'deep_debate' }, '深度思辨 (5阶段)'),
            h('option', { value: 'fast_council' }, '快速合议 (3阶段)'),
            h('option', { value: 'red_blue' }, '红蓝对抗 (施压)')
          ),
          h('span', { className: 'grow' }),
          h('button', {
            type: 'button',
            className: 'dshx-ac-btn' + (drawer === 'history' ? ' on' : ''),
            onClick: () => { refreshHistory(); setDrawer((d) => (d === 'history' ? null : 'history')) },
          }, `卷宗 (${historyList.length})`),
          h('button', {
            type: 'button',
            className: 'dshx-ac-btn' + (drawer === 'cost' ? ' on' : ''),
            title: '查看枢机议事 Token 与估算费用明细',
            onClick: () => setDrawer((d) => (d === 'cost' ? null : 'cost')),
          }, '度支'),
          view && !running
            ? h('button', { type: 'button', className: 'dshx-ac-btn', onClick: () => { setView(null); setDrawer(null) } }, '新议')
            : null
        ),

        // Drawers
        drawer === 'seats'
          ? h(SeatDrawer, { groups, stances, seats, setSeats, prefs, setPrefs, error: groupsError, onRefresh: refreshModels })
          : null,
        drawer === 'history'
          ? h(HistoryDrawer, {
              items: historyList,
              currentId: view?.sessionId,
              onSelect: loadSessionById,
              onDelete: deleteSessionById,
              onExport: exportSessionMd,
              onRefresh: refreshHistory,
            })
          : null,
        drawer === 'cost'
          ? h(CostDrawer, {
              report: costReport,
              loading: costLoading,
              error: costError,
              days: costDays,
              setDays: setCostDays,
              currency,
              setCurrency,
              onRefresh: (force) => refreshCost(force),
              onOpenSession: loadSessionById,
            })
          : null,

        // Live progress header
        view
          ? h('div', { className: 'dshx-ac-progress' },
              h('div', { className: 'dshx-ac-prog-top' },
                h('span', { className: 'title', title: view.phaseSubtitle || view.phaseTitle }, view.phaseTitle),
                h('span', { className: 'meta' }, `${progressPct}% · ${running ? elapsedSec : (view.metrics?.durationSec || 0)}s · ${fmtTokens(view.metrics?.totalTokens)} tok${view.metrics?.costCny > 0 ? ' · ' + fmtCost(view.metrics.costCny, '¥') : ''}`),
                running && view.phaseProgress?.canSkip && (view.phaseProgress.pendingSeats?.length || 0) > 0
                  ? h('button', {
                      type: 'button',
                      className: 'dshx-ac-btn warn',
                      title: '跳过仍在慢速生成的席位，立即用已完成席位进入下一阶段',
                      onClick: skipSlowSeats,
                    }, `跳过慢席 (${view.phaseProgress.pendingSeats.length}未完)`)
                  : null,
                running ? h('button', { type: 'button', className: 'dshx-ac-btn danger', onClick: stopCouncil }, '停止讨论') : null
              ),
              running && view.stragglerWarning
                ? h('div', { className: 'dshx-ac-warn-banner' },
                    h('span', null, `⏳ 慢席保护：${(view.stragglerWarning.pendingSeats || []).map((s) => s.displayName).join('、')} 响应较慢，将在 ${view.stragglerWarning.graceSeconds}s 后自动跳过以防阻塞全场。`),
                    h('button', { type: 'button', className: 'dshx-ac-btn warn', style: { marginLeft: 'auto', padding: '1px 7px' }, onClick: skipSlowSeats }, '立即跳过并继续')
                  )
                : null,
              h('div', { className: 'dshx-ac-track' }, h('div', { className: 'dshx-ac-fill', style: { width: progressPct + '%' } })),
              h('div', { className: 'dshx-ac-pills' },
                (view.phases || []).map((ph, idx) => {
                  const curIdx = (view.phases || []).indexOf(view.currentPhase)
                  const state = view.currentPhase === 'done' || (curIdx !== -1 && idx < curIdx) ? 'done' : view.currentPhase === ph ? 'active' : ''
                  return h('span', { key: ph, className: 'dshx-ac-pill ' + state }, `${idx + 1}. ${PHASE_LABELS[ph] || ph}`)
                })
              )
            )
          : null,

        // View tabs
        view
          ? h('div', { className: 'dshx-ac-tabs' },
              h('button', { type: 'button', className: 'dshx-ac-tab' + (activeTab === 'synthesis' ? ' on' : ''), onClick: () => setActiveTab('synthesis') }, '综合裁决'),
              h('button', { type: 'button', className: 'dshx-ac-tab' + (activeTab === 'scoreboard' ? ' on' : ''), onClick: () => setActiveTab('scoreboard') }, '共识榜单'),
              h('button', { type: 'button', className: 'dshx-ac-tab' + (activeTab === 'proposals' ? ' on' : ''), onClick: () => setActiveTab('proposals') }, `独立立论 (${view.seats.length})`),
              h('button', { type: 'button', className: 'dshx-ac-tab' + (activeTab === 'debate' ? ' on' : ''), onClick: () => setActiveTab('debate') }, '盲评与交锋'),
              view.toolCalls?.length
                ? h('button', { type: 'button', className: 'dshx-ac-tab' + (activeTab === 'tools' ? ' on' : ''), onClick: () => setActiveTab('tools') }, `查证 (${view.toolCalls.length})`)
                : null
            )
          : null,

        // Main workspace body
        h('div', { className: 'dshx-ac-body' },
          !view
            ? h('div', { className: 'dshx-ac-empty' },
                h('h3', null, h(ArmillaryGlyph, { width: 18, height: 18, style: { color: 'var(--ac-gold)' } }), '枢机 · Agora Council'),
                h('div', null, '直接复用 DeepSeek Harness 已配置的全部模型（零重复配 Key、零独立进程），针对高权重决策发起五阶段匿名盲评与多轮博弈。'),
                h('div', { className: 'steps' },
                  h('div', null, h('b', null, '① 独立盲评立论'), ' — 自动分派异构视角，互不可见消除锚定偏见'),
                  h('div', null, h('b', null, '② 匿名交叉质询'), ' — 隐去厂商名（Alpha/Beta/Gamma），四维打分与盲点狙击'),
                  h('div', null, h('b', null, '③ 多轮交锋演进'), ' — 直面批评，执行 DEFEND / INTEGRATE / PIVOT'),
                  h('div', null, h('b', null, '④ 博达共识表决'), ' — Borda Count + Kendall’s W 量化收敛度'),
                  h('div', null, h('b', null, '⑤ 首席枢机裁决'), ' — 输出结构化《决策白皮书》，支持追加约束再博弈')
                ),
                h('div', { className: 'hint' },
                  '入口：', h('b', null, 'Ctrl+Shift+G'), ' · 输入框 ', h('b', null, '/council 议题'), ' · 右侧栏 + 号 · 主对话 Agent 亦可直接调用 ', h('b', null, 'agora_consult / agora_deliberate')
                )
              )
            : h(React.Fragment, null,
                h('div', { className: 'dshx-ac-qbar' },
                  h('div', { className: 'q' }, (view.parentSessionId ? '↳ 追问博弈 · ' : '') + view.question),
                  view.error ? h('div', { className: 'dshx-ac-err' }, '⚠ ' + view.error) : null
                ),
                activeTab === 'synthesis' ? renderSynthesisTab() : null,
                activeTab === 'scoreboard' ? renderScoreboardTab() : null,
                activeTab === 'proposals' ? renderProposalsTab() : null,
                activeTab === 'debate' ? renderDebateTab() : null,
                activeTab === 'tools' ? renderToolsTab() : null
              )
        ),

        // Bottom composer (hidden while running to keep focus on live deliberation)
        !running
          ? h('div', { className: 'dshx-ac-input' },
              h('textarea', {
                ref: inputRef,
                rows: Math.min(6, Math.max(2, draft.split('\n').length)),
                value: draft,
                placeholder: '输入需要多 AI 深度思辨的决策议题…（Enter 发起，Shift+Enter 换行）',
                onChange: (e) => setDraft(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) {
                    e.preventDefault()
                    startCouncil(draft)
                  }
                },
              }),
              showBg
                ? h('div', { className: 'ctx-box' },
                    h('textarea', {
                      rows: 2,
                      value: bgContext,
                      placeholder: '可选：补充预算、时间窗口、现有约束或偏好…',
                      onChange: (e) => setBgContext(e.target.value),
                    })
                  )
                : null,
              h('div', { className: 'row' },
                sessionId
                  ? h('label', { title: '把当前主对话记录作为背景附给参会 AI（绝不写回主对话）' },
                      h('input', {
                        type: 'checkbox',
                        checked: prefs.withContext,
                        onChange: (e) => setPrefs((p) => ({ ...p, withContext: e.target.checked })),
                      }),
                      '带上主对话'
                    )
                  : null,
                h('label', { title: '允许参会席位联网搜索（复用 DSH 搜索引擎）、读取公开网页、财务计算、查时间与历史卷宗' },
                  h('input', {
                    type: 'checkbox',
                    checked: prefs.enableTools,
                    onChange: (e) => setPrefs((p) => ({ ...p, enableTools: e.target.checked })),
                  }),
                  '联网与查证'
                ),
                h('button', { type: 'button', className: 'dshx-ac-btn', onClick: () => setShowBg((v) => !v) }, showBg ? '隐藏约束' : '+ 背景约束'),
                h('span', { style: { flex: 1 } }),
                h('button', {
                  type: 'button',
                  className: 'dshx-ac-btn gold',
                  disabled: !draft.trim(),
                  onClick: () => startCouncil(draft),
                }, seats.length >= 2 ? `开启议事 (${seats.length} 席)` : '自动编排并议事')
              )
            )
          : null
      )
    }

    function AgoraCouncilTitle() {
      return h('span', { className: 'dshx-ac-title' }, h(ArmillaryGlyph, null), '枢机议事')
    }

    function AgoraCouncilMainPage() {
      useEffect(() => { ensureStyle() }, [])
      return h('div', { className: 'dshx-ac-main-shell' },
        h(AgoraCouncilBody, { sessionId: '', isMainPage: true })
      )
    }

    function makeComposerButton(openCouncil) {
      return function ComposerCouncilButton(props) {
        useEffect(() => { ensureStyle() }, [])
        return h('button', {
          type: 'button',
          className: 'dshx-ac-composer-btn',
          title: '打开枢机议事 (Agora Council) 多模型盲评博弈 (Ctrl+Shift+G)',
          'data-dshx-agora-council-btn': 'composer',
          onClick: () => openCouncil(props?.sessionId),
        }, h(ArmillaryGlyph, { size: 14, style: { color: '#c99a45' } }), '枢机')
      }
    }

    function makeHeaderButton(openCouncil) {
      return function HeaderCouncilButton(props) {
        useEffect(() => { ensureStyle() }, [])
        return h('button', {
          type: 'button',
          className: 'dshx-ac-header-btn',
          title: '枢机议事 (Agora Council) · Ctrl+Shift+G',
          'data-dshx-agora-council-btn': 'header',
          onClick: () => openCouncil(props?.sessionId),
        }, h(ArmillaryGlyph, { size: 15, style: { color: '#c99a45' } }), '枢机')
      }
    }

    // ------------------------------------------------------------- Cordis client apply
    exports.name = NS
    exports.inject = ['slots', 'sidebarRight', 'sidebarRightTabs']
    exports.__test = { sessionToViewState, computeProgressPercent, fmtTokens, AgoraCouncilBody, AgoraCouncilMainPage, PANEL_ID }

    exports.apply = (ctx) => {
      ensureStyle()

      // 1. Permanent Left-Sidebar Navigation Entry + Full-Width Main Workspace Page
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
      }, AgoraCouncilMainPage))

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 25,
        label: () => '枢机议事',
      }, SidebarPanelIcon))

      const openMainWorkspace = () => {
        try {
          const layout = typeof ctx.get === 'function' ? ctx.get('layout') : ctx.layout
          if (layout && typeof layout.selectPanel === 'function') {
            layout.selectPanel(PANEL_ID)
            return true
          }
        } catch (error) {
          console.warn('[dshx-agora-council] selectPanel failed', error)
        }
        return false
      }

      // 2. Right-Sidebar Split Tab (when inside a conversation)
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TYPE_ID,
        kind: KIND,
        priority: 'extension',
        keepMounted: true,
        title: () => '枢机议事',
        guide: [{
          id: 'open',
          order: 32,
          title: () => '枢机议事',
          description: () => '多 AI 盲评博弈与最优决策',
          icon: GuideIcon,
        }],
      }), NS + ': tab type')

      ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TYPE_ID,
        inject: (sessionId) => ({ sessionId }),
      }, AgoraCouncilBody))

      ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: TYPE_ID,
      }, AgoraCouncilTitle))

      const signal = (sessionId) => setTimeout(() => window.dispatchEvent(new CustomEvent(PENDING_EVENT, { detail: sessionId })), 60)
      const open = (sessionId, target) => {
        if (!sessionId) {
          if (openMainWorkspace()) return
        }
        try {
          const t = target ?? ctx.sidebarRight.commandTarget?.()
          if (t !== undefined && typeof ctx.sidebarRight.openTabFromTarget === 'function') {
            ctx.sidebarRight.openTabFromTarget(KIND, t)
          } else if (sessionId) {
            ctx.sidebarRight.openTab(KIND)
          } else if (!openMainWorkspace()) {
            ctx.sidebarRight.openTab(KIND)
          }
        } catch (error) {
          if (!openMainWorkspace()) {
            try { ctx.sidebarRight.openTab(KIND) } catch { console.warn('[dshx-agora-council] open failed', error) }
          }
        }
        if (sessionId) signal(sessionId)
      }

      // 3. Composer shortcut button (right next to "+ 同问", visible on Home & every chat)
      ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
        name: 'conversation.input.right',
        id: NS + '.composer',
        order: 890,
        label: () => '枢机',
        inject: (sessionId) => ({ sessionId }),
      }, makeComposerButton((sid) => open(sid))))

      // 4. Conversation top-right header utility button
      ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: NS + '.header',
        order: -4,
        label: () => '枢机议事',
        inject: (sessionId) => ({ sessionId }),
      }, makeHeaderButton((sid) => open(sid))))

      // 5. /council host command -> open panel & queue topic
      ctx.effect(() => ctx.on('command/executed', (sessionId, commandName, result) => {
        if (commandName === 'council' && result?.kind !== 'error') {
          try { ctx.sidebarRight.openTab(KIND) } catch (error) { console.warn('[dshx-agora-council] open failed', error) }
          signal(sessionId)
        }
      }), NS + ': /council')

      // 6. Session title right-click menu
      ctx.inject(['contextMenus'], (scope) => {
        const menus = scope.get('contextMenus')
        scope.effect(() => menus.register({
          id: NS + '.session',
          target: 'session',
          order: 52,
          resolve: (value) => (typeof value?.sessionId === 'string' ? [{
            id: 'open-agora-council',
            label: '枢机议事 (Agora Council)',
            commandId: 'dshx-agora-council.open',
            run: () => open(value.sessionId),
          }] : []),
        }), NS + ': session menu')
      })

      // 7. Global Ctrl+Shift+G (macOS ⌘⇧G) — works on Home screen AND inside chats
      ctx.inject(['shortcuts'], (scope) => {
        const shortcuts = scope.get('shortcuts')
        const chord = { code: 'KeyG', modifiers: ['control', 'shift'] }
        const mac = { code: 'KeyG', modifiers: ['meta', 'shift'] }
        scope.effect(() => shortcuts.register({
          id: 'dshx-agora-council.open',
          label: () => '打开枢机议事 (Agora Council)',
          aliases: ['agora', 'council', 'debate', '枢机', '枢机议事', '多模型辩论'],
          defaults: { 'desktop:macos': mac, 'desktop:windows': chord, 'desktop:linux': chord, 'web:macos': mac, 'web:windows': chord },
          regions: ['page', 'editable'],
          modals: [],
          resolve: ({ target: element }) => {
            const target = ctx.sidebarRight.commandTarget?.(element)
            return {
              status: 'handled',
              run: () => {
                if (target !== undefined && typeof ctx.sidebarRight.openTabFromTarget === 'function') {
                  ctx.sidebarRight.openTabFromTarget(KIND, target)
                } else {
                  openMainWorkspace()
                }
                setTimeout(() => document.querySelector('.dshx-ac-input textarea')?.focus(), 80)
              },
            }
          },
        }), NS + ': shortcut')
      })
    }

    return exports
  },
})
