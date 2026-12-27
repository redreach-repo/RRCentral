// Bundles shared app rules into the Edge Functions that need them, so the
// app and the function can never disagree:
// * support-email-in gets the working time and SLA rules (src/lib/sla.ts),
//   so tickets opened by email get the same due time as tickets opened in the app.
// * worshiphub-read gets the WorshipHub field filter (src/lib/worshiphub.ts),
//   so only the agreed account level fields ever leave the function.
// * usage-import gets the usage parsing and update rules (src/lib/usageImport.ts),
//   so the import and the app agree on what is imported and what is left alone.
// * daily-digest gets the digest rules (src/lib/dailyDigest.ts), so the
//   morning message matches the preview and the dashboard.
// * client-portal gets the portal view (src/lib/clientPortal.ts), so a
//   client only ever sees the fields chosen there.
// * ai-assist gets the AI prompts, model and cost sum (src/lib/aiAssist.ts),
//   so the app and the function agree on what is asked and what it cost.
// * whatsapp-in and whatsapp-send get the WhatsApp ticket rules
//   (src/lib/whatsappTickets.ts, which carries the SLA rules too).
// * contract-invoices gets the billing run (src/lib/contractBillingRun.ts),
//   so the daily run and the app raise the same drafts.
// * watchdog gets the watchdog rules (src/lib/watchdog.ts), so the morning
//   list matches what the app shows.
// * payment-reminder gets the reminder rules and wording
//   (src/lib/paymentReminder.ts), so what is sent is what the app shows.
// * lead-intake gets the lead rules (src/lib/leadIntake.ts), so matching,
//   owners and the New leads list agree with the app.
// * quote-accept gets the accept link rules (src/lib/quoteAccept.ts), so the
//   link, the draft contract and the client's view match the app.
// * fireflies-fetch gets the Fireflies rules (src/lib/fireflies.ts), so the
//   link parsing and the meeting fields match the app.
// * invoice-pay-link and stripe-invoice-webhook get the card payment rules
//   (src/lib/invoicePayLink.ts), so the link and the payment agree.
// * client-po-file gets the PO reader rules (src/lib/clientPoReader.ts), so the
//   file checks and the clean up of what was read match the app.
// * highmast-mcp gets the AI connector rules (src/lib/highmastMcp.ts), so stage
//   moves, overdue invoices, stale deals and reply times match the app.
//
//   npm run build:support-fn              # regenerate
//   npm run build:support-fn -- --check   # CI: fail if a bundle is stale
import { build } from 'esbuild'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const bundles = [
  { entry: 'src/lib/sla.ts', out: '../supabase/functions/support-email-in/sla.bundle.js' },
  { entry: 'src/lib/worshiphub.ts', out: '../supabase/functions/worshiphub-read/worshiphub.bundle.js' },
  { entry: 'src/lib/usageImport.ts', out: '../supabase/functions/usage-import/usageImport.bundle.js' },
  { entry: 'src/lib/dailyDigest.ts', out: '../supabase/functions/daily-digest/dailyDigest.bundle.js' },
  { entry: 'src/lib/clientPortal.ts', out: '../supabase/functions/client-portal/clientPortal.bundle.js' },
  { entry: 'src/lib/aiAssist.ts', out: '../supabase/functions/ai-assist/aiAssist.bundle.js' },
  { entry: 'src/lib/whatsappTickets.ts', out: '../supabase/functions/whatsapp-in/whatsappTickets.bundle.js' },
  { entry: 'src/lib/whatsappTickets.ts', out: '../supabase/functions/whatsapp-send/whatsappTickets.bundle.js' },
  { entry: 'src/lib/contractBillingRun.ts', out: '../supabase/functions/contract-invoices/contractBillingRun.bundle.js' },
  { entry: 'src/lib/watchdog.ts', out: '../supabase/functions/watchdog/watchdog.bundle.js' },
  { entry: 'src/lib/paymentReminder.ts', out: '../supabase/functions/payment-reminder/paymentReminder.bundle.js' },
  { entry: 'src/lib/leadIntake.ts', out: '../supabase/functions/lead-intake/leadIntake.bundle.js' },
  { entry: 'src/lib/quoteAccept.ts', out: '../supabase/functions/quote-accept/quoteAccept.bundle.js' },
  { entry: 'src/lib/legalDocuments.ts', out: '../supabase/functions/legal-sign/legalDocuments.bundle.js' },
  { entry: 'src/lib/fireflies.ts', out: '../supabase/functions/fireflies-fetch/fireflies.bundle.js' },
  { entry: 'src/lib/invoicePayLink.ts', out: '../supabase/functions/invoice-pay-link/invoicePayLink.bundle.js' },
  { entry: 'src/lib/invoicePayLink.ts', out: '../supabase/functions/stripe-invoice-webhook/invoicePayLink.bundle.js' },
  { entry: 'src/lib/clientReports.ts', out: '../supabase/functions/client-reports/clientReports.bundle.js' },
  { entry: 'src/lib/weeklyUpdates.ts', out: '../supabase/functions/client-updates/weeklyUpdates.bundle.js' },
  { entry: 'src/lib/saasCheckout.ts', out: '../supabase/functions/saas-checkout/saasCheckout.bundle.js' },
  { entry: 'src/lib/saasCheckout.ts', out: '../supabase/functions/saas-billing-webhook/saasCheckout.bundle.js' },
  { entry: 'src/lib/clientPoReader.ts', out: '../supabase/functions/client-po-file/clientPoReader.bundle.js' },
  { entry: 'src/lib/highmastMcp.ts', out: '../supabase/functions/highmast-mcp/highmastMcp.bundle.js' },
  { entry: 'src/lib/phase4/edge.ts', out: '../supabase/functions/_shared/phase4.bundle.js' },
  { entry: 'src/lib/handover/fieldHandover.ts', out: '../supabase/functions/field-handover/fieldHandover.bundle.js' },
]

let stale = false
for (const b of bundles) {
  const entry = resolve(here, '..', b.entry)
  const out = resolve(here, '..', b.out)
  const name = b.out.split('/').pop()
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    write: false,
    legalComments: 'none',
    banner: {
      js: `// GENERATED by app/scripts/build-support-function.mjs from app/${b.entry}. Do not edit.`,
    },
  })
  const code = result.outputFiles[0].text

  if (process.argv.includes('--check')) {
    const current = existsSync(out) ? readFileSync(out, 'utf8') : ''
    if (current !== code) {
      console.error(`${name} is out of date. Run: npm run build:support-fn (in app/) and commit.`)
      stale = true
    } else {
      console.log(`${name} is up to date`)
    }
  } else {
    writeFileSync(out, code)
    console.log(`wrote ${out}`)
  }
}
if (stale) process.exit(1)
