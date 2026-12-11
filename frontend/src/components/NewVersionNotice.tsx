import { useEffect, useRef } from 'react'
import { useToast } from './vc/ToastProvider'
import { isReloadProtected } from '../services/chunkReload'
import { dismissVersion, isVersionDismissed, watchForNewVersion } from '../services/versionCheck'

interface ToastApi {
  show: (toast: {
    title: string
    message?: string
    color?: 'crimson' | 'mint' | 'amber' | 'phosphor'
    duration?: number
    action?: { label: string; onClick: () => void; primary?: boolean }
    closeLabel?: string
    onClose?: () => void
  }) => number
  warning: (title: string, message?: string) => number
}

/**
 * Shows "New version available" with Reload and Dismiss when a newer build is
 * live. Dismiss is remembered per version, so the same deploy never asks twice.
 * Renders nothing itself; the toast stack draws the notice.
 */
export default function NewVersionNotice() {
  const toast = useToast() as ToastApi
  const toastRef = useRef(toast)
  toastRef.current = toast
  // The version a notice is on screen for, so checks don't stack duplicates.
  const showingRef = useRef<string | null>(null)

  useEffect(() => watchForNewVersion((version) => {
    if (showingRef.current || isVersionDismissed(version)) return
    showingRef.current = version
    toastRef.current.show({
      title: 'New version available',
      message: 'Reload to get the latest Entomate.',
      color: 'phosphor',
      duration: 0,
      action: {
        label: 'Reload',
        primary: true,
        onClick: () => {
          if (isReloadProtected()) {
            // A recording is still saving; offer the notice again on the next check.
            showingRef.current = null
            toastRef.current.warning('Reload after the recording saves', 'Finish saving the recording, then reload to update.')
            return
          }
          window.location.reload()
        },
      },
      closeLabel: 'Dismiss',
      onClose: () => {
        dismissVersion(version)
        showingRef.current = null
      },
    })
  }), [])

  return null
}
