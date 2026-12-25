# Security headers (M13)

Hosts that read `app/public/_headers` (Netlify, Cloudflare Pages and similar) send:

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` (Phase 1D)
- `Content-Security-Policy: frame-ancestors 'none'` (Phase 1D; the meta tag CSP cannot carry frame-ancestors)

**GitHub Pages ignores `_headers`.** On highmast.redreach.ae today only the meta tag CSP and "Enforce HTTPS" apply; `X-Frame-Options`, HSTS and frame-ancestors take effect only on a host that reads this file (or a CDN in front of Pages).

Edge JSON responses can merge the same via `supabase/functions/_shared/securityHeaders.ts` (wired on `public-api`).

CSP continues via the Vite HTML meta tag. HSTS is host/CDN responsibility when a custom HTTPS domain is used.
