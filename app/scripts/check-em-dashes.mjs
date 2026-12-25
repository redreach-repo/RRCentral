/**
 * Fail the build when an em dash (U+2014) is in user-facing text: UI strings,
 * emails, PDF templates, meta tags, the manifest and public files. Use a comma,
 * colon, full stop or plain hyphen instead. Comments and tests are not checked.
 * Usage: node scripts/check-em-dashes.mjs
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanForEmDashes } from './emDashScan.mjs'

const app = join(dirname(fileURLToPath(import.meta.url)), '..')
const repo = join(app, '..')
const roots = [join(app, 'src'), join(app, 'public'), join(app, 'index.html'), join(repo, 'supabase', 'functions')].filter((p) =>
  existsSync(p),
)

const hits = scanForEmDashes(roots, repo)
if (hits.length) {
  console.error(`::error::${hits.length} em dash(es) in user-facing text. Use a comma, colon, full stop or hyphen instead.`)
  for (const h of hits) console.error(`  ${h.file}:${h.line}  ${h.text}`)
  process.exit(1)
}
console.log('[em-dash] No em dashes in user-facing text.')
