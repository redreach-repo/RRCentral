import { invokeFn } from './invoke'
import type { CardDraft, CopilotWorkflow, DraftKind, ReceiptDraft } from './copilot'
import type { MorningBriefing } from './alerts'

export type CopilotReply = {
  text: string
  citations: { label: string; path: string }[]
  model?: string
  provider?: string
  draft?: ReceiptDraft | CardDraft | null
  briefing?: MorningBriefing
}

export type CopilotRequest = {
  workflow: CopilotWorkflow
  question?: string
  text?: string
  draft_kind?: DraftKind
  client_id?: string
  document_id?: string
  image_base64?: string
  image_type?: string
  screen?: string
}

export async function askCopilot(req: CopilotRequest): Promise<CopilotReply> {
  return invokeFn<CopilotReply>('ai-copilot', req as unknown as Record<string, unknown>)
}

/** Read a picked photo as base64 (no data: prefix), downscaled for phones' 12 MP photos. */
export async function imageToBase64(file: File, maxSide = 1600): Promise<{ base64: string; type: string }> {
  const type = /^image\/(png|webp)$/.test(file.type) ? file.type : 'image/jpeg'
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale) // money-guard: not money (pixels)
    canvas.height = Math.round(bmp.height * scale) // money-guard: not money (pixels)
    canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL(type, 0.85)
    return { base64: url.slice(url.indexOf(',') + 1), type }
  } catch {
    const buf = new Uint8Array(await file.arrayBuffer())
    let s = ''
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return { base64: btoa(s), type: file.type || 'image/jpeg' }
  }
}
