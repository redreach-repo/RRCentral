import { agreementStatusLabel } from '../lib/agreements'
import { colors } from '../lib/pageStyles'

const STATUS_TONE: Record<string, string> = {
  draft: colors.muted,
  comments: colors.warn,
  final: colors.info,
  sent: colors.info,
  signed: colors.success,
  expired: colors.danger,
  void: colors.muted,
}

/** Agreement lifecycle badge (Draft, Out for comments, Final, Sent for signature, Signed, Voided). */
export default function AgreementStatusBadge({ status }: { status: string }) {
  const tone = STATUS_TONE[status] || colors.muted
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '1px 8px',
        borderRadius: 999,
        border: `1px solid ${tone}`,
        color: tone,
        fontSize: 11,
        fontWeight: 600,
        whiteSpace: 'nowrap',
      }}
    >
      {agreementStatusLabel(status)}
    </span>
  )
}
