import React, { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { AuthFrame } from '../components/signin/AuthFrame'
import { endBoot } from '../services/bootProgress'
import { APP_RETURN_PREFIX, appLink } from '../services/nativeShell'

/**
 * Shown in the browser when something that began in the Android app has finished here.
 * `/app-return/settings?s=connections` opens the app on `/settings?s=connections`.
 */
export default function AppReturn(): React.ReactElement {
  const { pathname, search } = useLocation()
  const link = appLink('open', { path: (pathname.slice(APP_RETURN_PREFIX.length) || '/dashboard') + search })
  useEffect(() => {
    endBoot('aborted') // Nothing else loads here, and the first-load screen would hide the button.
    window.location.assign(link)
  }, [link])
  return (
    <AuthFrame title="Back to the app">
      <p className="mb-4">Your phone should switch to Entomate by itself. If it does not, tap the button.</p>
      <a className="bs-key pri" href={link}>Open Entomate</a>
    </AuthFrame>
  )
}
