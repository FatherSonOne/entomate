import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../services/supabaseClient'
import EnhancedLoadingScreen from '../components/EnhancedLoadingScreen'
import { ReturnToApp } from './AppReturn'
import { appLink } from '../services/nativeShell'
import { readOAuthDestination, rememberOAuthDestination, signInPath } from '../services/authDestination'

/**
 * OAuth callback handler
 * Supabase redirects here after Google auth completes.
 * The session tokens are in the URL hash — supabase-js picks them up automatically.
 */
export default function AuthCallback() {
  // Browser sign-in returns tokens in the hash. Only the Android app asks for a code.
  const [appCode] = useState(() => new URLSearchParams(window.location.search).get('code'))
  if (appCode) return <ReturnToApp link={appLink('signed-in', { code: appCode })}>You are signed in. Your phone should switch to Entomate by itself. If it does not, tap the button.</ReturnToApp>
  return <BrowserCallback />
}

function BrowserCallback() {
  const navigate = useNavigate()
  const [destination] = useState(readOAuthDestination)

  useEffect(() => {
    let active = true
    const handleCallback = async () => {
      try {
        const { data: { session }, error } = await supabase.auth.getSession()

        if (error) console.error('Auth callback error:', error)
        if (active) navigate(session && !error ? destination ?? '/dashboard' : signInPath(destination), { replace: true })
      } catch (err) {
        console.error('Auth callback exception:', err)
        if (active) navigate(signInPath(destination), { replace: true })
      } finally {
        if (active) rememberOAuthDestination(null)
      }
    }

    handleCallback()
    return () => { active = false }
  }, [destination, navigate])

  return <EnhancedLoadingScreen stage="signin" />
}
