import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, test, vi } from 'vitest'
import UpcomingMeetings from '../components/meetings/UpcomingMeetings'
import { needsFollowUp, normalizeUpcoming } from '../services/upcomingView'

const api = vi.hoisted(() => ({ upcoming: vi.fn(), setPref: vi.fn() }))
vi.mock('../services/api', () => ({
  calendarApi: { getUpcomingMeetings: api.upcoming, setFollowUpPref: api.setPref, getMeetingProfile: vi.fn().mockResolvedValue({ profileId: null }), setMeetingProfile: vi.fn(), setBotRoom: vi.fn() },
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
  expect(await screen.findByText(/1 meeting needs follow-up email settings/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Set up' }))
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
  await waitFor(() => expect(screen.queryByText(/meeting needs follow-up email settings/)).toBeNull())
})
