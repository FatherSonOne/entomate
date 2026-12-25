/** Public read of shared minutes. No session is sent: the token in the address is the permission. */

export interface SharedMinutes {
  title: string
  date: string | null
  durationMinutes: number | null
  people: string[]
  summary: string | null
  decisions: string[]
  keyPoints: string[]
  sections: { title: string; items: string[] }[]
  actionItems: { task: string; owner: string | null; dueDate: string | null; done: boolean }[]
  transcript: { atMs: number | null; speaker: string; text: string }[] | null
}

const apiOrigin = ((import.meta.env.VITE_API_URL as string | undefined) || '').replace(/\/+$/, '')

/** The minutes, or null when the link is wrong or turned off. Throws when the service cannot be reached. */
export async function getSharedMinutes(token: string, signal: AbortSignal): Promise<SharedMinutes | null> {
  const res = await fetch(`${apiOrigin}/api/shared/${encodeURIComponent(token)}`, { credentials: 'omit', cache: 'no-store', signal })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Shared minutes failed: ${res.status}`)
  return ((await res.json()) as { data: SharedMinutes }).data
}
