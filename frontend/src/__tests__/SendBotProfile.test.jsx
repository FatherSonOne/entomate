import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import SendBotForm from '../components/bot/SendBotForm'

const api = vi.hoisted(() => ({ launch: vi.fn(async () => ({ sessionId: 'session' })) }))
vi.mock('../services/api', () => ({
  botsApi: { launch: api.launch, schedule: vi.fn() },
  calendarApi: { getUpcomingMeetings: vi.fn(async () => ({ connected: false })) },
  settingsApi: { getWorkspace: vi.fn(async () => ({})) },
}))
vi.mock('../contexts/OrgContext', () => ({
  useOrgSafe: () => ({ org: { id: 'workspace' }, myRole: 'owner' }),
}))
vi.mock('../services/supabaseClient', () => ({
  supabase: { from: () => ({
    select: () => ({ eq: () => ({ order: async () => ({
      data: [{ id: 'board', name: 'Board Meeting', focus_areas: [{ label: 'Motions and votes' }] }],
    }) }) }),
  }) },
}))

test('sets the profile at bot launch after the organizer confirms consent', async () => {
  render(<SendBotForm />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Meeting link' }), {
    target: { value: 'https://meet.google.com/abc-defg-hij' },
  })
  const profile = screen.getByRole('combobox', { name: 'Intelligence profile' })
  await waitFor(() => expect(profile).toBeEnabled())
  fireEvent.click(profile)
  fireEvent.click(await screen.findByRole('option', { name: 'Board Meeting' }))
  expect(screen.getByText(/Motions and votes/)).toBeInTheDocument()
  fireEvent.click(screen.getByText('Join now'))
  const send = screen.getByRole('button', { name: 'Send bot now' })
  expect(send).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: /agreed to be recorded/ }))
  fireEvent.click(send)
  await waitFor(() => expect(api.launch).toHaveBeenCalledWith(expect.objectContaining({
    workspaceId: 'workspace', consentAcknowledged: true, intelligenceProfileId: 'board',
  })))
})

test('sends the bot to the video link when the invite or its phone link is pasted', async () => {
  api.launch.mockClear()
  render(<SendBotForm initialTiming="now" />)
  const link = screen.getByLabelText('Meeting link')
  fireEvent.paste(link, { clipboardData: { getData: () => 'Join: https://meet.google.com/abc-defg-hij\nMore phone numbers: https://tel.meet/abc-defg-hij?hs=5' } })
  expect(link).toHaveValue('https://meet.google.com/abc-defg-hij')
  fireEvent.change(link, { target: { value: 'https://tel.meet/xyz-defg-hij?hs=5' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /agreed to be recorded/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Send bot now' }))
  await waitFor(() => expect(api.launch).toHaveBeenCalledWith(expect.objectContaining({
    meetingUrl: 'https://meet.google.com/xyz-defg-hij', platform: 'meet',
  })))
})

test('requires a future arrival and schedules it in local time', async () => {
  const { botsApi } = await import('../services/api')
  api.launch.mockClear()
  render(<SendBotForm />)
  fireEvent.change(screen.getByLabelText('Meeting link'), { target: { value: 'https://zoom.us/j/123456789' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /agreed to be recorded/ }))
  const schedule = screen.getByRole('button', { name: 'Schedule bot' })
  expect(schedule).toBeDisabled()
  const today = new Date()
  const arrival = new Date(today.getFullYear(), today.getMonth() + 1, 4, 11, 30)
  fireEvent.click(screen.getByText('Choose date'))
  fireEvent.click(screen.getByLabelText('Next month'))
  fireEvent.click(screen.getByLabelText(arrival.toLocaleDateString(undefined, { dateStyle: 'full' })))
  for (const [label, value] of [['Hour', '11'], ['Minute', '30'], ['AM or PM', 'AM']]) {
    fireEvent.click(screen.getByRole('combobox', { name: label }))
    fireEvent.click(await screen.findByRole('option', { name: value }))
  }
  fireEvent.click(schedule)
  await waitFor(() => expect(botsApi.schedule).toHaveBeenCalledWith(expect.objectContaining({
    joinAt: new Date(arrival).toISOString(), consentAcknowledged: true,
  })))
  expect(api.launch).not.toHaveBeenCalled()
})

test('routes a secondary Zoom room to the same booking and asks for an occurrence when reused', async () => {
  const { calendarApi, botsApi } = await import('../services/api')
  const meet = 'https://meet.google.com/abc-defg-hij'
  const zoom = 'https://us06web.zoom.us/j/123456789?pwd=example'
  const start = '2099-12-04T15:00:00.000Z'
  calendarApi.getUpcomingMeetings.mockResolvedValueOnce({ connected: true, autoJoin: { enabled: true }, events: [
    { id: 'a', title: 'First', start, join: true, platform: 'meet', meetingLink: meet, roomLinks: [meet, 'https://zoom.us/j/123456789'] },
    { id: 'b', title: 'Second', start: '2099-12-11T15:00:00Z', platform: 'meet', meetingLink: meet },
  ] })
  render(<SendBotForm />)
  const link = screen.getByLabelText('Meeting link')
  fireEvent.change(link, { target: { value: meet } })
  fireEvent.click(screen.getByRole('checkbox', { name: /agreed to be recorded/ }))
  expect(await screen.findByText('Choose a date from your calendar')).toBeTruthy()
  const schedule = screen.getByRole('button', { name: 'Schedule bot' })
  expect(schedule).toBeDisabled()
  fireEvent.change(link, { target: { value: zoom } })
  expect(await screen.findByText(/From your calendar/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Choose bot room' })).toHaveAttribute('href', '/meetings/upcoming?event=a')
  expect(screen.queryByRole('button', { name: 'Schedule bot' })).toBeNull()
  botsApi.schedule.mockClear()
  fireEvent.submit(link.closest('form'))
  expect(botsApi.schedule).not.toHaveBeenCalled()
})
