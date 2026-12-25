import React from 'react'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import OtherBookings from '../components/meetings/OtherBookings'
import { ManualBooking, verifyReservation } from '../components/bot/Booking'
import { botsApi, calendarApi } from '../services/api'

vi.mock('../contexts/OrgContext', () => ({ useOrgSafe: () => ({ org: { id: 'org' }, myRole: 'owner' }) }))
vi.mock('../services/api', () => ({
  botsApi: { scheduled: vi.fn(), getState: vi.fn(), stop: vi.fn(), editSchedule: vi.fn() },
  calendarApi: { setAutoJoinOverride: vi.fn() },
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

const booking = { id: 'one', title: 'M2', mine: true, platform: 'zoom', status: 'launching', join_at: at,
  meeting_url: link, meeting_id: 'm', calendar_event_key: null }

it('lists a hand booking, edits it in place and requires confirmation before cancelling', async () => {
  botsApi.scheduled.mockResolvedValue({ sessions: [booking, { ...booking, id: 'team', title: 'Board call', mine: false }] })
  botsApi.getState.mockResolvedValue(state)
  render(<MemoryRouter><OtherBookings events={[]} version="a" /></MemoryRouter>)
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
})

it('a teammate’s booking can be read but not changed', async () => {
  botsApi.scheduled.mockResolvedValue({ sessions: [{ ...booking, id: 'team', title: 'Board call', mine: false }] })
  botsApi.getState.mockResolvedValue(state)
  render(<MemoryRouter><OtherBookings events={[]} version="a" /></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: /Board call/ }))
  expect(await screen.findByText(/Booked by someone else/)).toBeTruthy()
  expect(screen.queryByText('Edit booking')).toBeNull()
})

it('leaves out bookings that a calendar meeting already shows', async () => {
  botsApi.scheduled.mockClear().mockResolvedValue({ sessions: [booking] })
  const { container } = render(<MemoryRouter><OtherBookings events={[{ id: 'e', sessionId: 'one' }]} version="a" /></MemoryRouter>)
  await waitFor(() => expect(botsApi.scheduled).toHaveBeenCalled())
  expect(container.textContent).toBe('')
})

it('cancelling a hand booking for a calendar meeting keeps auto-join from sending another', async () => {
  botsApi.stop.mockClear()
  render(<ManualBooking id="one" title="M2" link={link} at={at} event={{ key: 'key', copyKeys: ['c'] }} refresh={vi.fn()} />)
  fireEvent.click(screen.getByText('Cancel booking'))
  fireEvent.click(screen.getByText('Confirm cancellation'))
  await waitFor(() => expect(botsApi.stop).toHaveBeenCalledWith('one', 'manual_booking_cancelled'))
  expect(calendarApi.setAutoJoinOverride).toHaveBeenCalledWith('key', 'skip', ['c'])
})
