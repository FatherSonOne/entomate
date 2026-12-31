/**
 * Google sign-in for the Android app. Google's page runs in a browser tab and comes back
 * with a one-time code instead of a session (PKCE). The code only works together with the
 * verifier this page kept, so another app that saw the return link could not use it.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { supabase } from './supabaseClient'
import { openSignInTab } from './nativeShell'

let client: SupabaseClient | null = null

/** Apart from the app's own client: email links must keep working in any browser, which PKCE rules out. */
function pkceClient(): SupabaseClient {
  client ??= createClient(import.meta.env.VITE_SUPABASE_URL as string, import.meta.env.VITE_SUPABASE_ANON_KEY as string, {
    auth: {
      flowType: 'pkce',
      storageKey: 'entomate-native-auth',
      detectSessionInUrl: false,
      autoRefreshToken: false,
      // Keep the verifier only. The session belongs to the main client; a second copy would go stale.
      storage: {
        getItem: key => localStorage.getItem(key),
        setItem: (key, value) => { if (key.endsWith('-code-verifier')) localStorage.setItem(key, value) },
        removeItem: key => localStorage.removeItem(key),
      },
    },
  })
  return client
}

export async function startNativeSignIn(queryParams?: Record<string, string>): Promise<{ error: Error | null }> {
  const { data, error } = await pkceClient().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/auth/callback`, queryParams, skipBrowserRedirect: true },
  })
  if (error || !data.url) return { error: error ?? new Error('Google sign-in could not open.') }
  try {
    await openSignInTab(data.url)
    return { error: null }
  } catch {
    return { error: new Error('Google sign-in could not open.') }
  }
}

export async function finishNativeSignIn(code: string): Promise<void> {
  const { data, error } = await pkceClient().auth.exchangeCodeForSession(code)
  if (error) throw error
  const { access_token, refresh_token } = data.session
  const result = await supabase.auth.setSession({ access_token, refresh_token })
  if (result.error) throw result.error
}
