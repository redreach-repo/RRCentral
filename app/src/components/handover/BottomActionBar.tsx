import type { ReactNode } from 'react'
import { usePhoneShell } from '../../hooks/useMediaQuery'
import styles from './handover.module.css'

/**
 * Sticky bottom action bar for the main thumb actions. On phones it sits just
 * above HighMast's own bottom tab bar; on its own (public pages) it sits on
 * the home indicator area with env(safe-area-inset-bottom) padding.
 */
export default function BottomActionBar({ children, aboveTabBar = true }: { children: ReactNode; aboveTabBar?: boolean }) {
  const phone = usePhoneShell()
  const lifted = phone && aboveTabBar
  return (
    <div
      className={styles.actionBar}
      style={lifted ? { bottom: 'calc(64px + env(safe-area-inset-bottom))', paddingBottom: 10 } : undefined}
    >
      {children}
    </div>
  )
}
