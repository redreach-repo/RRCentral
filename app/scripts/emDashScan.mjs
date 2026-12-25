/**
 * Find em dashes (U+2014) in user-facing text: string literals, template text
 * and JSX text in TypeScript, plus whole files for HTML, JSON, text and XML.
 * Comments are ignored, so a dash in a code comment is fine. Tests and
 * generated function bundles are skipped (the bundles are built from app/src).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

export const EM_DASH = '\u2014'

const TEXT_KINDS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.JsxText,
])

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage', 'e2e'])

/** Em dashes in one TypeScript source, as { line, text } entries. */
export function emDashesInSource(fileName, text) {
  if (!text.includes(EM_DASH)) return []
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind)
  const out = []
  const visit = (node) => {
    if (TEXT_KINDS.has(node.kind)) {
      const raw = text.slice(node.getStart(sf), node.getEnd())
      if (raw.includes(EM_DASH)) {
        out.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: raw.trim().slice(0, 120) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

/** Em dashes in a plain text file (HTML, JSON, txt, xml, webmanifest). */
export function emDashesInText(text) {
  return text
    .split('\n')
    .map((line, i) => ({ line: i + 1, text: line.trim().slice(0, 120) }))
    .filter((l) => l.text.includes(EM_DASH))
}

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

const isTest = (p) => /\.test\.(ts|tsx|mjs)$/.test(p) || /[\\/]tests?[\\/]/.test(p) || /[\\/]__fixtures__[\\/]/.test(p)
const isSource = (p) => /\.(ts|tsx)$/.test(p) && !p.endsWith('.d.ts')
const isText = (p) => /\.(html|json|txt|xml|webmanifest|svg)$/.test(p)

/**
 * Scan the app and Edge Function sources. roots are absolute paths to
 * directories or files. Returns [{ file, line, text }] relative to base.
 */
export function scanForEmDashes(roots, base) {
  const files = []
  for (const root of roots) {
    if (statSync(root).isDirectory()) walk(root, files)
    else files.push(root)
  }
  const hits = []
  for (const file of files) {
    if (isTest(file) || file.endsWith('.bundle.js')) continue
    if (!isSource(file) && !isText(file)) continue
    const text = readFileSync(file, 'utf8')
    if (!text.includes(EM_DASH)) continue
    const found = isSource(file) ? emDashesInSource(file, text) : emDashesInText(text)
    for (const h of found) hits.push({ file: relative(base, file).replace(/\\/g, '/'), ...h })
  }
  return hits
}
