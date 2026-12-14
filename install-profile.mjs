// Install or uninstall dshx-agora-council in the local DeepSeek Harness desktop profile.
// Run only while DeepSeek Harness is NOT running (quit from system tray first).
//
//   node install-profile.mjs              # link plugin via junction + register bundle
//   node install-profile.mjs --copy       # copy plugin files instead of linking
//   node install-profile.mjs --dry-run    # preview changes without modifying anything
//   node install-profile.mjs --uninstall  # cleanly remove from desktop profile (keeps dossiers)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const NAME = 'dshx-agora-council'
const AFTER_BUNDLE = 'dshx-multi-ask'
const FILES = [
  'package.json',
  'index.js',
  'client.js',
  'engine.js',
  'scoring.js',
  'presets.js',
  'storage.js',
  'tools.js',
  'pricing.js',
  'cordis.patch.yml',
  'dsh-plugin.naming.json',
  'README.md',
  'LICENSE',
]

const here = path.dirname(fileURLToPath(import.meta.url))
const profileArgIdx = process.argv.indexOf('--profile')
const profileName = profileArgIdx !== -1 && process.argv[profileArgIdx + 1] ? process.argv[profileArgIdx + 1] : 'desktop'
const PROFILE = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'profiles', profileName)
const dry = process.argv.includes('--dry-run')
const copyMode = process.argv.includes('--copy')
const uninstall = process.argv.includes('--uninstall')
const log = (...a) => console.log(dry ? '[dry-run]' : '[install]', ...a)

if (process.platform === 'win32') {
  let running = ''
  try {
    running = execSync('tasklist /FI "IMAGENAME eq DeepSeek Harness.exe" /NH', { encoding: 'utf8' })
  } catch {
    console.warn('Warning: could not check tasklist — make sure DeepSeek Harness is closed.')
  }
  if (/DeepSeek Harness\.exe/i.test(running)) {
    console.error('DeepSeek Harness is currently running — quit it from the tray first.')
    if (!dry) process.exit(2)
  }
}

const pkgPath = path.join(PROFILE, 'package.json')
if (!fs.existsSync(pkgPath)) {
  console.error('Profile package.json not found:', pkgPath)
  process.exit(1)
}

const hasBom = (p) => {
  const b = fs.readFileSync(p)
  return b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf
}
if (hasBom(pkgPath)) throw new Error('UTF-8 BOM already present in ' + pkgPath)

const now = new Date()
const p2 = (n) => String(n).padStart(2, '0')
const stamp = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`
const backupPath = `${pkgPath}.bak-agora-${stamp}`
log('backup', path.basename(pkgPath), '->', path.basename(backupPath))
if (!dry) fs.copyFileSync(pkgPath, backupPath)

const target = path.join(PROFILE, 'node_modules', NAME)

const text = fs.readFileSync(pkgPath, 'utf8')
const pkg = JSON.parse(text)
pkg.dependencies = pkg.dependencies || {}
pkg.dsh = pkg.dsh || {}
pkg.dsh.profile = pkg.dsh.profile || {}
pkg.dsh.profile.bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : []

if (uninstall) {
  log('remove', target)
  if (!dry && fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true })
  delete pkg.dependencies[NAME]
  pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== NAME)
  const nextText = JSON.stringify(pkg, null, 2) + '\n'
  log('update package.json (remove dependency & bundle)')
  if (!dry && nextText !== text) fs.writeFileSync(pkgPath, nextText, 'utf8')
  console.log(dry ? 'dry-run uninstall complete' : 'uninstalled — start DeepSeek Harness')
  process.exit(0)
}

if (copyMode) {
  log('copy', FILES.join(', '), '->', target)
  if (!dry) {
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true })
    fs.mkdirSync(target, { recursive: true })
    for (const f of FILES) {
      const from = path.join(here, f)
      if (!fs.existsSync(from)) continue
      fs.copyFileSync(from, path.join(target, f))
    }
  }
  pkg.dependencies[NAME] = `file:${here.replace(/\\/g, '/')}`
} else {
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  log(`link (${linkType})`, here, '->', target)
  if (!dry) {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true })
    fs.symlinkSync(here, target, linkType)
  }
  pkg.dependencies[NAME] = `link:${here.replace(/\\/g, '/')}`
}

const bundles = pkg.dsh.profile.bundles
if (!bundles.includes(NAME)) {
  const at = bundles.indexOf(AFTER_BUNDLE)
  bundles.splice(at === -1 ? bundles.length : at + 1, 0, NAME)
}

const nextText = JSON.stringify(pkg, null, 2) + '\n'
log('package.json: dependency + bundle', NAME)
if (!dry && nextText !== text) fs.writeFileSync(pkgPath, nextText, 'utf8')

if (!dry) {
  if (hasBom(pkgPath)) fs.writeFileSync(pkgPath, fs.readFileSync(pkgPath).subarray(3))
  JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
}

console.log(dry ? 'dry-run install complete' : `installed ${NAME} into profile "${profileName}" — restart DeepSeek Harness to load it`)
