# HighMast PDF renderer (Vercel)

Makes quote, invoice and delivery note PDFs for the AI connector (`get_quote_pdf`, `get_invoice_pdf`,
`get_delivery_note_pdf` in `supabase/functions/highmast-mcp`) with **the app's own Download PDF code**, so the
file the AI hands out is the file a person downloads.

How it works:

1. `highmast-mcp` signs a 2 minute, read-only render login for the AI key's member and POSTs
   `{ kind, id, token, apikey }` to `/api/render`.
2. `api/render.js` asks the database whether the token is a live render login for exactly that document
   (`rr_pdf_render_check`). Anything else is refused before a browser starts, so no shared secret is needed.
3. Headless Chromium opens `https://redreach-repo.github.io/RRCentral/render-pdf/<kind>/<id>#t=<token>`.
   That page is the document page (`app/src/pages/DocumentPage.tsx` in render mode): it draws the document and
   runs the same function as the Download PDF button, then saves the file to the private Storage bucket
   `generated-pdfs`. The PDF never passes through Vercel.
4. The page reports back (`window.__HM_PDF_DONE`) and the function answers `{ ok, path, size_bytes }`.

## Set up on Vercel (once)

* New project from this GitHub repository, **Root Directory** `services/render-pdf`, Framework Preset **Other**,
  no build command. Node.js 22.
* No environment variables are needed. Optional: `APP_URL` (default `https://redreach-repo.github.io/RRCentral`) and
  `SUPABASE_URL` (default the live project).
* After the first deploy, copy the production address and add it to Supabase as the Edge Function secret
  `RENDER_PDF_URL`, ending in `/api/render`, e.g. `https://highmast-render-pdf.vercel.app/api/render`.
  Then redeploy `highmast-mcp` (Actions > Deploy Edge Functions).

`vercel.json` gives the function 2 GB and 60 seconds. A render takes about 5 to 10 seconds.

## When a render fails

Nothing hangs: every step has a time limit and a plain reason.

| Step | Limit | What the caller sees |
| --- | --- | --- |
| HighMast page (`/render-pdf/...`) | 40 s watchdog | "The document page did not finish the PDF within 40 seconds (stuck loading the document)" |
| This function | 52 s in all, answers before Vercel's 60 s stop | Which step failed: browser start, opening the page (with its HTTP status), or drawing |
| `highmast-mcp` and `apple-shortcuts` | 70 s | "did not answer", "answered 404" (project gone), "refused" (Deployment Protection), or the renderer's own reason |

When the renderer fails, the AI tools and Shortcuts still return the copy saved at the last Download PDF
and add a warning. With no saved copy they say to click Download PDF in HighMast once. People in HighMast never
depend on the renderer: Download PDF runs in their own browser.

## Point it at a fresh Vercel project

Use this when the old project was deleted, renamed, moved to another Vercel team, or keeps failing.

1. In Vercel, **Add New > Project**, import this GitHub repository.
2. **Root Directory** `services/render-pdf`, Framework Preset **Other**, no build command, Node.js 22. Deploy.
3. **Settings > Deployment Protection**: turn Vercel Authentication off for Production (Supabase calls it
   server to server and cannot log in to Vercel; the render login check is the protection).
4. Optional **Settings > Environment Variables**: `APP_URL` if the app is not at the default
   (`https://redreach-repo.github.io/RRCentral`), for example `https://highmast.redreach.ae/app`;
   `SUPABASE_URL` for another Supabase project. Redeploy after changing them.
5. Copy the production address (Settings > Domains), add `/api/render`, and test it:
   a `GET` must answer `{"ok":false,"error":"POST only."}` with status 405.
6. In Supabase, **Edge Functions > Secrets**: set `RENDER_PDF_URL` to that full address.
7. GitHub **Actions > Deploy Edge Functions**: deploy `highmast-mcp` and `apple-shortcuts`, so they read the new secret.
8. Check: ask the AI connector for a quote PDF. The answer should say "rendered now". If it says
   "copy saved at the last Download PDF" the warning names the step that failed.

To switch fresh rendering off, delete the `RENDER_PDF_URL` secret and redeploy the two functions: the tools then
return the copies saved by Download PDF.

## Tests

`npm test` checks the request rules (no browser needed; runs in CI).
