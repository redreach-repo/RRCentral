import { useEffect } from 'react'
import { Link } from 'react-router-dom'

export default function NotFoundPage() {
  useEffect(() => {
    const previous = document.title
    document.title = 'Page not found | HighMast'
    return () => {
      document.title = previous
    }
  }, [])

  return (
    <main id="main-content" style={{ maxWidth: 420, margin: '18vh auto', padding: '0 20px', textAlign: 'center' }}>
      <h1>Page not found</h1>
      <p>This address does not exist. Check the link, or start from one of these.</p>
      <p style={{ display: 'flex', gap: 20, justifyContent: 'center', flexWrap: 'wrap' }}>
        <Link to="/login">Sign in</Link>
        <Link to="/shop">Tee Tribe shop</Link>
        <a href="https://redreach.ae/">redreach.ae</a>
      </p>
    </main>
  )
}
