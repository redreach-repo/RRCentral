import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  LEGAL_COMPANY,
  LEGAL_PAGES,
  LEGAL_UPDATED,
  type LegalBlock,
  type LegalInline,
  type LegalPage as LegalPageData,
} from '../legal/legalContent'
import { safeHref } from '../legal/renderLegalHtml'
import styles from './LegalPage.module.css'

/**
 * In-app view of a public legal page (dev server and client-side navigation).
 * In production GitHub Pages serves the static copy written at build time
 * (see vite.config.ts), which shows the same text with no JavaScript.
 */
function Inline({ parts }: { parts: LegalInline[] }) {
  return (
    <>
      {parts.map((part, i) => {
        if (typeof part === 'string') return <span key={i}>{part}</span>
        const href = safeHref(part.href)
        if (!href) return <span key={i}>{part.text}</span>
        const external = /^https:\/\//i.test(href)
        return (
          <a key={i} href={href} rel={external ? 'noopener noreferrer' : undefined}>
            {part.text}
          </a>
        )
      })}
    </>
  )
}

function Block({ block }: { block: LegalBlock }) {
  if (block.kind === 'p') {
    return (
      <p>
        <Inline parts={block.content} />
      </p>
    )
  }
  const items = block.items.map((item, i) => (
    <li key={i}>
      <Inline parts={item} />
    </li>
  ))
  return block.kind === 'ol' ? <ol>{items}</ol> : <ul>{items}</ul>
}

export default function LegalPage({ page }: { page: LegalPageData }) {
  const heading = page.title.replace(/\s*\|.*$/, '')
  useEffect(() => {
    const previous = document.title
    document.title = page.title
    return () => {
      document.title = previous
    }
  }, [page.title])

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <Link className={styles.brand} to="/login">
          {LEGAL_COMPANY.product}
          <span>by Red Reach</span>
        </Link>
        <nav aria-label="Legal">
          <ul className={styles.nav}>
            {LEGAL_PAGES.map((pg) => (
              <li key={pg.path}>
                <Link to={`/${pg.path}`} aria-current={pg.path === page.path ? 'page' : undefined}>
                  {pg.label}
                </Link>
              </li>
            ))}
            <li>
              <Link to="/login">Sign in</Link>
            </li>
          </ul>
        </nav>
      </header>
      <main>
        <article className={styles.article}>
          <h1>{heading}</h1>
          <p className={styles.updated}>Last updated: {LEGAL_UPDATED}</p>
          {page.intro.map((parts, i) => (
            <p key={i}>
              <Inline parts={parts} />
            </p>
          ))}
          {page.sections.map((s) => (
            <section key={s.heading}>
              <h2>{s.heading}</h2>
              {s.blocks.map((b, i) => (
                <Block key={i} block={b} />
              ))}
            </section>
          ))}
        </article>
      </main>
      <footer className={styles.footer}>
        <p>
          © {new Date().getFullYear()} {LEGAL_COMPANY.name}. {LEGAL_COMPANY.address}.
        </p>
        <p>
          <a href={`mailto:${LEGAL_COMPANY.email}`}>{LEGAL_COMPANY.email}</a>
        </p>
      </footer>
    </div>
  )
}
