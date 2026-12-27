import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  auth: { user: { id: 'u1', email: 'ann@example.com' } as { id: string; email: string } | null, loading: false },
  org: { org: { id: 'o1', name: 'Acme' }, myRole: 'owner', loading: false, resolvedUserId: 'u1' },
  call: vi.fn(), bot: vi.fn(), context: vi.fn(), launch: vi.fn(),
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => m.auth }))
vi.mock('../contexts/OrgContext', () => ({ useOrg: () => m.org }))
vi.mock('../components/Logo', () => ({ Logo: () => null }))
vi.mock('../services/supabaseClient', () => ({ supabase: { auth: { verifyOtp: vi.fn(), signOut: vi.fn() } } }))
vi.mock('../components/bot/BotLive', () => ({ useBotCaptions: () => [{ paused: false }, vi.fn()] }))
vi.mock('../services/api', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  botsApi: { launch: m.launch },
  meetPanelApi: { bot: m.bot, context: m.context },
  settingsApi: { getWorkspace: () => Promise.resolve({}) },
}))
vi.mock('../services/meetPanel', async (original) => ({ ...(await original<Record<string, unknown>>()), currentCall: m.call }))

import MeetPanel from '../pages/MeetPanel'
import { PanelError } from '../services/meetPanel'

const nothing = { event: null, last: null, open: [], openCount: 0 }
const view = { sessionId: 's1', meetingId: 'm1', title: 'Budget', platform: 'meet', phase: 'joining', lobbySince: new Date().toISOString(), joinAt: null, recording: null, failure: null, meetingReady: false }

beforeEach(() => {
  m.auth.user = { id: 'u1', email: 'ann@example.com' }
  m.org.myRole = 'owner'
  m.call.mockResolvedValue('abc-defg-hij')
  m.bot.mockResolvedValue({ data: null })
  m.context.mockResolvedValue({ data: nothing })
  m.launch.mockResolvedValue({})
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

it('asks a signed-out person to sign in and reads nothing', async () => {
  m.auth.user = null
  render(<MeetPanel />)
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy()
  expect(m.bot).not.toHaveBeenCalled()
})

it('says what to do when it is not in a call', async () => {
  m.call.mockRejectedValue(new PanelError('not_in_meet'))
  render(<MeetPanel />)
  expect(await screen.findByText('Open this in a Google Meet call')).toBeTruthy()
})

it('sends the bot to this call only after consent', async () => {
  m.context.mockResolvedValue({ data: { ...nothing, event: { title: 'Budget review', host: 'you' } } })
  render(<MeetPanel />)
  await screen.findByRole('heading', { name: 'Budget review' })
  const send = await screen.findByRole('button', { name: 'Send the bot' }) as HTMLButtonElement
  expect(send.disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(send)
  await waitFor(() => expect(m.launch).toHaveBeenCalledWith(expect.objectContaining({
    workspaceId: 'o1', meetingUrl: 'https://meet.google.com/abc-defg-hij', platform: 'meet', consentAcknowledged: true, title: 'Budget review',
  })))
  await waitFor(() => expect(m.bot).toHaveBeenCalledTimes(2))
})

it('shows the bot waiting in the lobby instead of the send form', async () => {
  m.bot.mockResolvedValue({ data: view })
  render(<MeetPanel />)
  expect(await screen.findByText('Waiting to be admitted')).toBeTruthy()
  expect(screen.queryByRole('checkbox')).toBeNull()
})

it('gives a member no send key', async () => {
  m.org.myRole = 'member'
  render(<MeetPanel />)
  expect(await screen.findByText(/Ask an owner or admin/)).toBeTruthy()
  expect(screen.queryByRole('checkbox')).toBeNull()
})

it('lists last time’s decisions and the open tasks', async () => {
  m.context.mockResolvedValue({ data: {
    event: null, last: { id: 'm0', title: 'Budget', date: '2026-12-20T15:00:00Z', decisions: ['Finalize the form'] },
    open: [{ id: 'a1', text: 'Send the form', owner: 'Bo', dueDate: '2026-12-22', overdue: true, meetingId: 'm0' }], openCount: 3,
  } })
  render(<MeetPanel />)
  expect(await screen.findByText('Finalize the form')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Send the form' }).getAttribute('href')).toBe('/meetings/m0')
  expect(screen.getByText(/Overdue · Dec 22/)).toBeTruthy()
  expect(screen.getByText(/And 2 more/)).toBeTruthy()
})
