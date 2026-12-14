// Registers a Node module loader hook that resolves `@deepseek-ai/*` from the
// locally installed DeepSeek Harness runtime when present, or falls back to
// lightweight contract-compatible shims for offline/CI execution.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import moduleApi from 'node:module'
import { pathToFileURL } from 'node:url'

const candidates = [
  process.env.DSH_RUNTIME_NODE_MODULES,
  path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'DeepSeek Harness', 'resources', 'app', 'dsh', 'node_modules'),
  path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules'),
  '/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules',
].filter(Boolean)

const dshNodeModules = candidates.find((p) => fs.existsSync(path.join(p, '@deepseek-ai', 'dsh-llm')))

const SHIMS = {
  '@deepseek-ai/dsh-llm': `
    export const createSystemMessage = (text) => ({ role: 'system', content: text ? [{ type: 'text', text }] : [] })
    export const createUserMessage = (input) => ({ role: 'user', ...input })
    export const createAssistantMessage = (input) => ({ role: 'assistant', ...input })
    export class BlockAssembler {
      constructor() { this._blocks = []; this.finish = null; this.usage = null }
      push(chunk) {
        if (chunk.type === 'text-delta') this._blocks.push({ type: 'text', text: chunk.text })
        else if (chunk.type === 'reasoning-delta') this._blocks.push({ type: 'reasoning', text: chunk.text })
        else if (chunk.type === 'usage') this.usage = chunk.usage ?? null
        else if (chunk.type === 'finish') this.finish = chunk.reason
      }
      blocks() { return this._blocks }
    }
  `,
  '@deepseek-ai/schemastery': `
    const node = () => {
      const s = { min: () => s, max: () => s, default: () => s, description: () => s }
      return s
    }
    export default { object: () => node(), union: () => node(), natural: () => node(), boolean: () => node(), string: () => node() }
  `,
  '@deepseek-ai/dsh-tools': `export const defineTool = (spec) => spec`,
}

function resolveDshPackage(specifier) {
  if (!dshNodeModules) return null
  const pkgDir = path.join(dshNodeModules, ...specifier.split('/'))
  const pkgJsonPath = path.join(pkgDir, 'package.json')
  if (!fs.existsSync(pkgJsonPath)) return null
  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))
  const entry = pkg.exports?.['.']?.import || pkg.exports?.['.']?.default || pkg.exports?.['.'] || pkg.module || pkg.main || 'index.js'
  const target = path.resolve(pkgDir, typeof entry === 'string' ? entry : entry.default || entry.import)
  return fs.existsSync(target) ? pathToFileURL(target).href : null
}

if (typeof moduleApi.registerHooks === 'function') {
  moduleApi.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('@deepseek-ai/')) {
        const real = resolveDshPackage(specifier)
        if (real) return { url: real, shortCircuit: true }
        if (SHIMS[specifier]) return { url: 'dsh-shim:' + specifier, shortCircuit: true }
      }
      return nextResolve(specifier, context)
    },
    load(url, context, nextLoad) {
      if (url.startsWith('dsh-shim:')) {
        const key = url.slice('dsh-shim:'.length)
        if (SHIMS[key]) return { format: 'module', shortCircuit: true, source: SHIMS[key] }
      }
      return nextLoad(url, context)
    },
  })
} else if (typeof moduleApi.register === 'function') {
  const hookCode = `
    import fs from 'node:fs'
    import path from 'node:path'
    import { pathToFileURL } from 'node:url'
    const DSH_NM = ${JSON.stringify(dshNodeModules || '')}
    const SHIMS = ${JSON.stringify(SHIMS)}
    export async function resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('@deepseek-ai/')) {
        if (DSH_NM) {
          const pkgDir = path.join(DSH_NM, ...specifier.split('/'))
          const pkgJsonPath = path.join(pkgDir, 'package.json')
          if (fs.existsSync(pkgJsonPath)) {
            const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))
            const entry = pkg.exports?.['.']?.import || pkg.exports?.['.']?.default || pkg.exports?.['.'] || pkg.module || pkg.main || 'index.js'
            const target = path.resolve(pkgDir, typeof entry === 'string' ? entry : entry.default || entry.import)
            if (fs.existsSync(target)) return { url: pathToFileURL(target).href, shortCircuit: true }
          }
        }
        if (SHIMS[specifier]) return { url: 'dsh-shim:' + specifier, shortCircuit: true }
      }
      return nextResolve(specifier, context)
    }
    export async function load(url, context, nextLoad) {
      if (url.startsWith('dsh-shim:')) {
        const key = url.slice('dsh-shim:'.length)
        if (SHIMS[key]) return { format: 'module', shortCircuit: true, source: SHIMS[key] }
      }
      return nextLoad(url, context)
    }
  `
  moduleApi.register('data:text/javascript;base64,' + Buffer.from(hookCode, 'utf8').toString('base64'), pathToFileURL('./'))
}
