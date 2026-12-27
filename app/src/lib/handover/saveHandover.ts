/**
 * Save a signed handover safely on a weak signal:
 *   1. keep the photos, signature and form on the phone (IndexedDB)
 *   2. upload each file straight to the private handover-media bucket
 *      (fixed file names, so a retry never makes duplicates)
 *   3. write the record (paths, signed time in UTC, GPS, recipient)
 *   4. forget the phone copy
 * If any step fails, the caller shows "Connection lost - Retry Save" and the
 * same call runs again with the same signature. The client never signs twice.
 */
import { db } from '../db'
import { handoverMediaPath, type HandoverTarget } from './fieldHandover'
import type { HandoverGps } from './gps'
import { uploadHandoverFile } from './handoverStore'
import { clearPending, getPending, savePending } from './pendingSave'

export type HandoverPhoto = { blob: Blob; type: string; ext: 'webp' | 'jpg' }

export type SignedSave = {
  tenantId: string
  targetType: HandoverTarget
  targetId: string
  stage: 'handover' | 'return' | 'delivery'
  photos: HandoverPhoto[]
  signature: Blob | null
  recipientName: string
  signedAt: string | null
  gps: HandoverGps | null
  /** Extra columns to write with the record (status, notes, quantities). */
  patch?: Record<string, unknown>
}

export function pendingKey(s: Pick<SignedSave, 'targetType' | 'targetId' | 'stage'>): string {
  return `${s.targetType}:${s.targetId}:${s.stage}`
}

export async function saveSignedHandover(s: SignedSave): Promise<{ photoPaths: string[]; signaturePath: string | null }> {
  const key = pendingKey(s)
  const existing = await getPending(key)
  const rand = (existing?.payload.rand as string) || crypto.randomUUID().replace(/-/g, '').slice(0, 10)
  await savePending({
    key,
    kind: s.stage === 'delivery' ? 'delivery' : s.stage === 'return' ? 'sample_return' : 'sample_handover',
    createdAt: existing?.createdAt || new Date().toISOString(),
    payload: { rand, recipientName: s.recipientName, signedAt: s.signedAt, gps: s.gps, patch: s.patch || {} },
    blobs: [...s.photos.map((p, i) => ({ name: `photo-${i}.${p.ext}`, blob: p.blob })), ...(s.signature ? [{ name: 'signature.png', blob: s.signature }] : [])],
  })

  const stageName = s.stage === 'delivery' ? 'delivery' : s.stage
  const photoPaths: string[] = []
  for (let i = 0; i < s.photos.length; i++) {
    const p = s.photos[i]
    const path = handoverMediaPath({ tenantId: s.tenantId, targetType: s.targetType, targetId: s.targetId, kind: 'photo', stage: stageName, ext: p.ext, rand: `${rand}-${i}` })
    await uploadHandoverFile(path, p.blob, p.type)
    photoPaths.push(path)
  }
  let signaturePath: string | null = null
  if (s.signature) {
    signaturePath = handoverMediaPath({ tenantId: s.tenantId, targetType: s.targetType, targetId: s.targetId, kind: 'signature', stage: stageName, ext: 'png', rand })
    await uploadHandoverFile(signaturePath, s.signature, 'image/png')
  }

  const patch: Record<string, unknown> = { ...(s.patch || {}) }
  if (s.targetType === 'sample_loan') {
    if (s.stage === 'return') {
      if (photoPaths.length) patch.return_photo_paths = photoPaths
      if (signaturePath) Object.assign(patch, { return_signature_path: signaturePath, return_signed_at: s.signedAt })
    } else {
      if (photoPaths.length) patch.handover_photo_paths = photoPaths
      if (signaturePath) Object.assign(patch, { handover_signature_path: signaturePath, handover_signed_at: s.signedAt, handover_gps: s.gps })
      if (s.recipientName) patch.recipient_name = s.recipientName
    }
    const { error } = await db.from('sample_loans').update(patch).eq('id', s.targetId)
    if (error) throw new Error(error.message || 'Could not save the sample')
  } else {
    if (photoPaths.length) patch.delivery_photo_paths = photoPaths
    if (signaturePath) Object.assign(patch, { delivered_signature_path: signaturePath, delivered_signed_at: s.signedAt, delivered_gps: s.gps, status: 'Delivered' })
    if (s.recipientName) Object.assign(patch, { recipient_name: s.recipientName, received_by: s.recipientName })
    const { error } = await db.from('delivery_notes').update(patch).eq('id', s.targetId)
    if (error) throw new Error(error.message || 'Could not save the delivery note')
  }
  await clearPending(key)
  return { photoPaths, signaturePath }
}
