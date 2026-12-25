import { useNavigate } from 'react-router-dom'
import { Bot, Camera, Clock, CreditCard, FilePlus2, Palmtree, UserPlus } from 'lucide-react'
import SideSheet from '../SideSheet'
import { COPILOT_OPEN_EVENT, type QuickAction, type QuickActionId } from '../../lib/mobileShell'

const ICONS: Record<QuickActionId, typeof Bot> = {
  expense: Camera,
  'business-card': CreditCard,
  timesheet: Clock,
  lead: UserPlus,
  quote: FilePlus2,
  leave: Palmtree,
  'ask-ai': Bot,
}

/** Open the Copilot from anywhere (the shell mounts it, Phase 4B). */
export function openCopilot(workflow: string = 'ask') {
  window.dispatchEvent(new CustomEvent(COPILOT_OPEN_EVENT, { detail: { workflow } }))
}

type Props = { open: boolean; onClose: () => void; actions: QuickAction[] }

/** The "+" sheet: one tap to the common phone jobs. */
export default function QuickActionSheet({ open, onClose, actions }: Props) {
  const navigate = useNavigate()
  return (
    <SideSheet open={open} onClose={onClose} title="Quick actions">
      <div className="hm-quick-grid hm-sheet">
        {actions.map((a) => {
          const Icon = ICONS[a.id]
          return (
            <button
              key={a.id}
              type="button"
              className="hm-quick-item"
              onClick={() => {
                onClose()
                if (a.copilot) openCopilot(a.copilot)
                else if (a.to) navigate(a.to)
              }}
            >
              <Icon size={22} aria-hidden />
              <strong>{a.label}</strong>
              <span>{a.hint}</span>
            </button>
          )
        })}
      </div>
    </SideSheet>
  )
}
