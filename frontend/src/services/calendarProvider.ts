/** Which calendar a person connected. One at a time: connecting the other replaces it. */
export type CalendarProvider = 'google' | 'microsoft'
export interface CalendarProviders { google?: boolean; microsoft?: boolean }

export const CALENDAR_NAME: Record<CalendarProvider, string> = { google: 'Google Calendar', microsoft: 'Outlook calendar' }

export const readProvider = (raw: unknown): CalendarProvider | null => (raw === 'google' || raw === 'microsoft' ? raw : null)

/** Providers the server is set up for. An older server that sends no list offers Google only, as does one with neither set up. */
export function offered(providers: CalendarProviders | null | undefined): CalendarProvider[] {
  if (!providers) return ['google']
  const ready = (['google', 'microsoft'] as const).filter((p) => providers[p] === true)
  return ready.length ? ready : ['google']
}
