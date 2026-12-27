/**
 * Optional AI help for Import Data, through the workspace's own AI provider
 * (Settings > AI keys). Column mapping sends only the headers and 3 sample
 * rows. Document reading sends the PDF text, or page images for scans,
 * straight from the browser to the ai-copilot function (no file storage).
 */
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { FunctionError, invokeFn } from '../phase4/invoke'
import { imageToBase64 } from '../phase4/copilotStore'
import type { ImportTarget } from './targets'

GlobalWorkerOptions.workerSrc = pdfWorker

export const AI_NOT_CONNECTED = 'Connect an AI provider in Settings, AI keys to use AI mapping and document reading.'
export const MAX_DOC_BYTES = 15 * 1024 * 1024
const MAX_PAGES = 4

function fieldsOf(target: ImportTarget) {
  return target.fields.map((f) => ({ key: f.key, label: f.label }))
}

function friendly(err: unknown): Error {
  if (err instanceof FunctionError && err.code === 'not_configured') return new Error(AI_NOT_CONNECTED)
  const msg = err instanceof Error ? err.message : String(err)
  if (/not_configured|no ai provider|connect an ai|not configured/i.test(msg)) return new Error(AI_NOT_CONNECTED)
  return err instanceof Error ? err : new Error(msg)
}

export async function aiMapColumns(target: ImportTarget, headers: string[], sample: string[][]): Promise<Record<string, string>> {
  try {
    const r = await invokeFn<{ mapping?: Record<string, string> }>('ai-copilot', {
      workflow: 'import_map',
      headers,
      sample: sample.slice(0, 3),
      fields: fieldsOf(target),
    })
    return r.mapping || {}
  } catch (err) {
    throw friendly(err)
  }
}

type Page = { base64: string; type: string }

async function pdfContent(file: File): Promise<{ text: string; images: Page[] }> {
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), enableXfa: false })
  const doc = await task.promise
  const parts: string[] = []
  for (let i = 1; i <= doc.numPages && i <= 30; i++) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    parts.push(content.items.map((it) => ('str' in it ? String(it.str || '') : '')).filter(Boolean).join(' '))
  }
  const text = parts.join('\n').trim()
  const images: Page[] = []
  // Scanned PDF (no text layer): send the first pages as pictures instead.
  if (text.length < 40) {
    for (let i = 1; i <= doc.numPages && i <= MAX_PAGES; i++) {
      const page = await doc.getPage(i)
      const viewport = page.getViewport({ scale: 1.6 })
      const canvas = document.createElement('canvas')
      canvas.width = viewport.width
      canvas.height = viewport.height
      const ctx = canvas.getContext('2d')
      if (!ctx) break
      await page.render({ canvasContext: ctx, viewport, canvas }).promise
      images.push({ base64: canvas.toDataURL('image/jpeg', 0.8).split(',')[1] || '', type: 'image/jpeg' })
    }
  }
  await task.destroy()
  return { text: text.slice(0, 20000), images }
}

/** Read one PDF or image into rows for the target (editable before saving). */
export async function aiExtractRows(target: ImportTarget, file: File): Promise<Record<string, string>[]> {
  if (file.size > MAX_DOC_BYTES) throw new Error(`${file.name} is larger than 15 MB`)
  let text = ''
  let images: Page[] = []
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    ;({ text, images } = await pdfContent(file))
  } else if (/^image\//.test(file.type)) {
    images = [await imageToBase64(file)]
  } else {
    throw new Error(`${file.name}: use a PDF or an image (JPG, PNG, WebP)`)
  }
  try {
    const r = await invokeFn<{ rows?: Record<string, string>[] }>('ai-copilot', {
      workflow: 'import_extract',
      fields: fieldsOf(target),
      text,
      images,
    })
    return r.rows || []
  } catch (err) {
    throw friendly(err)
  }
}
