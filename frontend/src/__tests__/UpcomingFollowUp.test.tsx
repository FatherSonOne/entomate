import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, test, vi } from 'vitest'
import UpcomingMeetings from '../components/meetings/UpcomingMeetings'
import { needsFollowUp, normalizeUpcoming } from '../services/upcomingView'

const api = vi.hoisted(() => ({ upcoming: vi.fn(), setPref: vi.fn(), setTold: vi.fn() }))
vi.mock('../services/api', () => ({
  calendarApi: { getUpcomingMeetings: api.upcoming, setFollowUpPref: api.setPref, setHostTold: api.setTold, getMeetingProfile: vi.fn().mockResolvedValue({ profileId: null }), setMeetingProfile: vi.fn(), setBotRoom: vi.fn() },
  meetingsApi: { carryForwardPreview: vi.fn().mockResolvedValue(null) },
  entoAiApi: { calendarBookings: { propose: vi.fn(), confirm: vi.fn(), reject: vi.fn() } },
}))
vi.mock('../contexts/OrgContext', () => ({ useOrgSafe: () => ({ org: { id: 'workspace' }, myRole: 'member' }) }))
vi.mock('../components/vc/ToastProvider', () => ({ useToast: () => ({ error: vi.fn() }) }))
vi.mock('../services/supabaseClient', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: [] }) }) }) }) },
}))

const start = new Date(Date.now() + 7 * 86_400_000).toISOString()
const event = {
  id: 'm2_1', key: 'm2_1@' + start, seriesId: 'm2', title: 'M2 Meets with Delaine', start, join: true,
  platform: 'zoom', meetingLink: 'https://zoom.us/j/1', canSchedule: true,
  attendees: [
    { name: null, email: 'me@example.org', self: true },
    { name: 'Delaine', email: 'delaine@example.org', self: false, response: 'accepted' },
    { name: 'Phyllis', email: 'phyllis@example.org', self: false, response: 'accepted' },
    { name: null, email: 'gone@example.org', self: false, response: 'declined' },
  ],
  followUp: null as unknown,
}

test('needsFollowUp asks only for future bot meetings with guests and no settings', () => {
  const [e] = normalizeUpcoming({ connected: true, events: [event] }).events
  expect(needsFollowUp(e!, true)).toBe(true)
  expect(needsFollowUp({ ...e!, followUp: { mode: 'review', recipients: null, series: true } }, true)).toBe(false)
  expect(needsFollowUp({ ...e!, attendees: e!.attendees.filter((a) => a.self) }, true)).toBe(false)
  expect(needsFollowUp(e!, false)).toBe(false)
})

test('asks for follow-up settings and saves the picked people for the series', async () => {
  api.upcoming.mockImplementation(async () => ({ connected: true, autoJoin: { enabled: true, scope: 'all' }, events: [event] }))
  api.setPref.mockImplementation(async (body) => {
    event.followUp = { mode: body.mode, recipients: body.recipients, series: true }
    return { followUp: event.followUp }
  })
  render(<MemoryRouter initialEntries={['/meetings?tab=upcoming']}><UpcomingMeetings /></MemoryRouter>)
  const before = within(await screen.findByRole('region', { name: 'Before these calls' }))
  fireEvent.click(before.getByRole('button', { name: 'Set the follow-up email for M2 Meets with Delaine' }))
  const drawer = within(await screen.findByRole('dialog', { name: 'Upcoming meeting' }))
  const section = within(drawer.getByRole('region', { name: 'Follow-up email' }))
  expect(section.getByText('Not set')).toBeTruthy()
  expect((section.getByRole('checkbox', { name: /gone@example.org/ }) as HTMLInputElement).checked).toBe(false)
  fireEvent.click(section.getByRole('checkbox', { name: /Phyllis/ }))
  fireEvent.click(section.getByRole('button', { name: 'Send on its own' }))
  fireEvent.click(section.getByRole('button', { name: 'Save follow-up settings' }))
  await waitFor(() => expect(api.setPref).toHaveBeenCalledWith({
    eventKey: event.key, copyKeys: [], seriesId: 'm2', applyToSeries: true, mode: 'auto',
    recipients: [{ name: 'Delaine', email: 'delaine@example.org' }],
  }))
  expect(await section.findByText('Saved for the series.')).toBeTruthy()
  await waitFor(() => expect(before.queryByText('Choose who gets the follow-up email')).toBeNull())
})

test('copying the message for the host marks the whole series as told, and a failed save undoes it', async () => {
  const host = { ...event, organizer: 'Lee Halden', followUp: { mode: 'review', recipients: null, series: true } }
  let toldAt: string | null = null
  const later = { ...host, id: 'm2_2', key: 'm2_2@later', start: new Date(Date.now() + 9 * 86_400_000).toISOString() }
  api.upcoming.mockImplementation(async () => ({ connected: true, autoJoin: { enabled: true, scope: 'all' }, events: [host, later].map((e) => ({ ...e, hostToldAt: toldAt })) }))
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
  api.setTold.mockImplementationOnce(async () => { toldAt = new Date().toISOString(); return { hostToldAt: toldAt } })
  render(<MemoryRouter initialEntries={['/meetings?tab=upcoming']}><UpcomingMeetings /></MemoryRouter>)
  expect(await screen.findAllByText('Lee Halden has to let the bot in. Not told yet.')).toHaveLength(2)
  const before = within(screen.getByRole('region', { name: 'Before these calls' }))
  // One line per series, not one per meeting.
  fireEvent.click(before.getByRole('button', { name: 'Copy message' }))
  await waitFor(() => expect(api.setTold).toHaveBeenCalledWith({ eventKey: host.key, copyKeys: [], seriesId: 'm2', told: true }))
  expect(await screen.findAllByText('Message for Lee Halden copied')).toHaveLength(2)
  expect(before.getByText('All done')).toBeTruthy()

  fireEvent.click(screen.getAllByRole('button', { name: /M2 Meets with Delaine, / })[0]!)
  const drawer = within(await screen.findByRole('dialog', { name: 'Upcoming meeting' }))
  api.setTold.mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(drawer.getByRole('button', { name: 'Mark as not told' }))
  await waitFor(() => expect(api.setTold).toHaveBeenCalledTimes(2))
  expect(await drawer.findByRole('button', { name: 'Mark as not told' })).toBeTruthy()
})
