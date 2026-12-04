import React from 'react'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ScheduledBots from '../pages/ScheduledBots'
import { verifyReservation } from '../components/bot/Booking'
import { botsApi, calendarApi } from '../services/api'

vi.mock('../contexts/OrgContext', () => ({ useOrgSafe: () => ({ org: { id: 'org' }, myRole: 'owner' }) }))
vi.mock('../services/api', () => ({
  botsApi: { scheduled: vi.fn(), getState: vi.fn(), stop: vi.fn(), editSchedule: vi.fn() },
  calendarApi: { getUpcomingMeetings: vi.fn(), setAutoJoinOverride: vi.fn() },
}))
const at = new Date(Date.now() + 7200000).toISOString()
const link = 'https://us06web.zoom.us/j/123456789?pwd=secret'
const state = { id: 'provider', join_at: at, status_changes: [],
  meeting_url: { platform: 'zoom', meeting_id: '123456789', meeting_password: 'secret' } }

it('requires a current provider reservation with a matching room, passcode and arrival', () => {
  expect(verifyReservation(state, link, at)).toBe('Verified by Recall')
  expect(verifyReservation(state, link + 'x', at)).toBe('Check Zoom passcode')
  expect(verifyReservation(state, link.replace('789', '788'), at)).toBe('Check Zoom room')
  expect(verifyReservation(state, link, 'invalid')).toBe('Check arrival time')
  expect(verifyReservation({ ...state, status_changes: [{ code: 'fatal' }] }, link, at)).toBe('Bot failed')
  expect(verifyReservation({}, link, at)).toBe('Unable to verify')
})

it('opens one booking for a matched event, edits in place and requires confirmation before cancelling', async () => {
  botsApi.scheduled.mockResolvedValue({ sessions: [{ id: 'one', mine: true, platform: 'zoom',
    status: 'launching', join_at: at, meeting_url: link, meeting_id: 'm' }] })
  calendarApi.getUpcomingMeetings.mockResolvedValue({ connected: true, autoJoin: { enabled: true },
    events: [{ title: 'M2', id: 'event', key: 'key', start: at, joinAt: at, join: true, sessionId: 'one' }] })
  botsApi.getState.mockResolvedValue(state)
  render(<MemoryRouter><ScheduledBots /></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: /M2/ }))
  expect(await screen.findByText('Verified by Recall')).toBeTruthy()
  expect(screen.queryByText(/pwd=secret/)).toBeNull()
  fireEvent.click(screen.getByText('Edit booking'))
  fireEvent.change(screen.getByDisplayValue('M2'), { target: { value: 'M2 Friday' } })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByText('Save booking'))
  await waitFor(() => expect(botsApi.editSchedule).toHaveBeenCalledWith('one', expect.objectContaining({
    title: 'M2 Friday', joinAt: at, meetingUrl: link,
  })))
  fireEvent.click(await screen.findByText('Cancel booking'))
  expect(botsApi.stop).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Confirm cancellation'))
  await waitFor(() => expect(botsApi.stop).toHaveBeenCalledWith('one', 'manual_booking_cancelled'))
  expect(calendarApi.setAutoJoinOverride).toHaveBeenCalledWith('key', 'skip', expect.any(Array))
})
