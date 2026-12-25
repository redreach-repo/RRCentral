import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import StagingBanner from './components/StagingBanner'
import DemoBanner from './components/DemoBanner'
import { installBrowserDemoGuard, isDemoBuild } from './lib/demo/demoMode'
import { getSupabaseRuntimeConfig } from './lib/supabaseConfig'
import { handoffTarget, isStagingBuild, routerBasename, stagingHandoff } from './lib/appEnv'
import './index.css'
import { installErrorReporting } from './lib/errorReporting'

installErrorReporting()
// A release replaces the page files. A tab opened before it reloads once to get the new ones.
window.addEventListener('vite:preloadError', (event) => {
  if (sessionStorage.getItem('hm.reloaded')) return
  sessionStorage.setItem('hm.reloaded', '1')
  event.preventDefault()
  window.location.reload()
})
// Demo isolation: in a demo build nothing leaves the browser except to this site and its own Supabase.
const demo = isDemoBuild()
if (demo) installBrowserDemoGuard(getSupabaseRuntimeConfig().url)

const staging = isStagingBuild()
const handoff = stagingHandoff(window.location, staging)

if (handoff) {
  // A staging deep link landed on the live app's 404 page.
  window.location.replace(handoff)
} else {
  if (staging) {
    const target = handoffTarget(window.location.search)
    if (target) window.history.replaceState(null, '', target)
    document.title = `[Staging] ${document.title}`
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter basename={routerBasename()}>
        {staging ? <StagingBanner /> : null}
        {demo ? <DemoBanner /> : null}
        <App />
      </BrowserRouter>
    </StrictMode>,
  )
}

// The live app's service worker covers /, so staging does not install its own.
if (import.meta.env.PROD && !staging && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      /* installability is best-effort */
    })
  })
}
