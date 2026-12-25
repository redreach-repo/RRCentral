/**
 * @vitest-environment happy-dom
 */
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SideSheet from './SideSheet'
import StatusPill from './StatusPill'
import { STATUS_FAMILY, statusFamily } from '../lib/statusFamily'

// React's act() needs this flag outside a test renderer.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

function render(node: ReactNode) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(node))
}

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  document.body.innerHTML = ''
})

describe('SideSheet', () => {
  it('is a labelled dialog that closes on Escape', () => {
    const onClose = vi.fn()
    render(
      h(SideSheet, { open: true, title: 'Client preview', onClose, children: h('p', null, 'Body') }),
    )
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog).toBeTruthy()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const labelId = dialog.getAttribute('aria-labelledby')!
    expect(document.getElementById(labelId)?.textContent).toBe('Client preview')
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a parallel sheet has no scrim and is not modal', () => {
    render(
      h(SideSheet, { open: true, modal: false, title: 'Preview', onClose: () => {}, children: h('p', null, 'Body') }),
    )
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog.hasAttribute('aria-modal')).toBe(false)
    expect(document.body.style.overflow).not.toBe('hidden')
  })

  it('renders nothing when closed', () => {
    render(
      h(SideSheet, { open: false, title: 'Preview', onClose: () => {}, children: h('p', null, 'Body') }),
    )
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
})

describe('StatusPill', () => {
  it('maps every known status to a token family and keeps the label', () => {
    for (const label of Object.keys(STATUS_FAMILY)) {
      render(h(StatusPill, { status: label }))
      const pill = host!.querySelector('span') as HTMLElement
      expect(pill.textContent).toBe(label)
      expect(pill.getAttribute('data-status-family')).toBe(statusFamily(label))
      expect(pill.style.background).toContain(`--status-${statusFamily(label)}-bg`)
      act(() => root?.unmount())
      host?.remove()
      root = null
    }
  })

  it('falls back to neutral for an unknown status', () => {
    expect(statusFamily('Something new')).toBe('neutral')
  })
})
