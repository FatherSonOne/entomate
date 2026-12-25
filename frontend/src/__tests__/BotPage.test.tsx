import React from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import Bot from '../pages/Bot'

const api = vi.hoisted(() => ({ live: vi.fn(), room: vi.fn(), recent: vi.fn(), scheduled: vi.fn(), stop: vi.fn(), upcoming: vi.fn(), role: 'owner' }))
vi.mock('../contexts/OrgContext', () => ({ useOrgSafe: () => ({ org: { id: 'org' }, myRole: api.role }) }))
vi.mock('../services/api', () => ({
  botsApi: { live: api.live, room: api.room, recent: api.recent, scheduled: api.scheduled, stop: api.stop },
  calendarApi: { getUpcomingMeetings: api.upcoming },
}))
vi.mock('../components/bot/BotLive', () => ({
  default: ({ view, host, canControl, onStop }: { view: { title: string }; host: string | null; canControl: boolean; onStop: () => void }) => (
    <div data-testid="live">{view.title} · {host}{canControl && <button onClick={onStop}>Stop bot</button>}</div>
  ),
}))
vi.mock('../components/bot/BotTrackRecord', () => ({ default: () => null }))
vi.mock('../components/bot/SendBotForm', () => ({ default: ({ initialTiming }: { initialTiming: string }) => <p>Send form: {initialTiming}</p> }))
vi.mock('../components/bot/BotSetup', () => ({ default: () => null }))

const bot = (over: object): object => ({
  sessionId: 's1', meetingId: 'm1', title: 'Check-in', platform: 'meet', status: 'in_call', phase: 'live', recording: true,
  joinAt: null, startedAt: '2026-12-25T10:00:00Z', endedAt: null, autoJoin: true, failure: null, meetingReady: false, marks: [], debrief: null, ...over,
})
const recording = bot({})
const waiting = bot({ sessionId: 's2', title: 'Kickoff', phase: 'joining', status: 'joining', recording: false, lobbySince: new Date(Date.now() - 60_000).toISOString() })

function Where(): React.ReactElement { const l = useLocation(); return <p data-testid="where">{l.pathname + l.search}</p> }
const open = (at: string): void => {
  render(<MemoryRouter initialEntries={[at]}><Where /><Routes><Route path="/bot" element={<Bot />} /><Route path="/bot/live/:sessionId" element={<Bot />} /></Routes></MemoryRouter>)
}

beforeEach(() => {
  vi.clearAllMocks()
  api.role = 'owner'
  api.live.mockResolvedValue({ sessions: [recording, waiting] })
  api.room.mockImplementation(async (id: string) => ({ session: id === 's2' ? waiting : recording, profile: null, sentAt: null, canControl: true }))
  api.recent.mockResolvedValue({ sessions: [] })
  api.scheduled.mockResolvedValue({ sessions: [] })
  api.upcoming.mockResolvedValue({ connected: true, autoJoin: { enabled: true }, events: [{ id: 'e', key: 'e@1', title: 'Kickoff', start: '2026-12-25T10:00:00Z', organizer: 'Lee Halden', botSessionId: 's2' }] })
})

test('opens on the bot waiting in a lobby, names its host, and stops it only after confirming', async () => {
  open('/bot')
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/bot/live/s2'))
  await waitFor(() => expect(screen.getByTestId('live').textContent).toContain('Kickoff · Lee Halden'))
  expect(screen.getByText('2 bots out · 1 is waiting')).toBeTruthy()
  const tabs = within(screen.getByRole('navigation', { name: 'Bots out now' })).getAllByRole('link')
  expect(tabs.map((t) => t.getAttribute('aria-current'))).toEqual(['page', null])
  fireEvent.click(screen.getByText('Stop bot'))
  expect(api.stop).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Confirm stop'))
  await waitFor(() => expect(api.stop).toHaveBeenCalledWith('s2', 'manual_stop_from_bot_page'))
})

test('with no bot out, says when the next one leaves', async () => {
  api.live.mockResolvedValue({ sessions: [] })
  const start = new Date(Date.now() + 7_200_000).toISOString()
  api.upcoming.mockResolvedValue({ connected: true, autoJoin: { enabled: true }, events: [{ id: 'e', key: 'e@1', title: 'Review', start, joinAt: start, join: true, organizer: 'Sam Ortiz', platform: 'meet', meetingLink: 'https://meet.google.com/a' }] })
  open('/bot')
  expect(await screen.findByText(/until it joins Review. Sam Ortiz has to let it in/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open the meeting' }).getAttribute('href')).toBe('/meetings/upcoming?event=e')
})

test('the send panel stays open while a bot is out, and can start on Join now', async () => {
  open('/bot?send=now')
  expect(await screen.findByText('Send form: now')).toBeTruthy()
  await waitFor(() => expect(screen.getByTestId('live')).toBeTruthy())
  expect(screen.getByTestId('where').textContent).toBe('/bot?send=now')
})

test('members can watch but not send, or see past bots', async () => {
  api.role = 'member'
  open('/bot?show=past')
  await waitFor(() => expect(screen.getByTestId('live')).toBeTruthy())
  expect(screen.queryByText('Send a bot')).toBeNull()
  expect(screen.queryByText('Past bots')).toBeNull()
  expect(api.scheduled).not.toHaveBeenCalled()
})
