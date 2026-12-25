import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emDashesInSource, emDashesInText, scanForEmDashes } from '../../scripts/emDashScan.mjs'

const EM = '\u2014'

describe('em dash scanner', () => {
  it('finds em dashes in strings, templates and JSX text', () => {
    const src = [
      `const a = 'Saved ${EM} done'`,
      'const b = `Hi ${name} ' + EM + ' there`',
      `const C = () => <p>Nothing here ${EM} yet</p>`,
    ].join('\n')
    expect(emDashesInSource('x.tsx', src).map((h) => h.line)).toEqual([1, 2, 3])
  })

  it('ignores comments', () => {
    const src = `// a comment ${EM} fine\n/* block ${EM} */\nconst a = 'clean - text'`
    expect(emDashesInSource('x.ts', src)).toEqual([])
  })

  it('counts a placeholder dash for an empty cell', () => {
    expect(emDashesInSource('x.tsx', `const cell = value ?? '${EM}'`)).toHaveLength(1)
  })

  it('scans plain text files line by line', () => {
    expect(emDashesInText(`<title>One</title>\n<meta content="A ${EM} B">`).map((h) => h.line)).toEqual([2])
  })

  it('the app and Edge Functions have no em dashes in user-facing text', () => {
    const app = join(__dirname, '..', '..')
    const repo = join(app, '..')
    const hits = scanForEmDashes(
      [join(app, 'src'), join(app, 'public'), join(app, 'index.html'), join(repo, 'supabase', 'functions')],
      repo,
    )
    expect(hits.map((h) => `${h.file}:${h.line}`)).toEqual([])
  })
})
