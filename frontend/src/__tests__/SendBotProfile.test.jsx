import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import SendBotForm from '../components/bot/SendBotForm'

const api = vi.hoisted(() => ({ launch: vi.fn(async () => ({ sessionId: 'session' })) }))
vi.mock('../services/api', () => ({
  botsApi: { launch: api.launch, schedule: vi.fn() },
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

test('requires a future arrival and schedules it in local time', async () => {
  const { botsApi } = await import('../services/api')
  api.launch.mockClear()
  render(<SendBotForm />)
  fireEvent.change(screen.getByLabelText('Meeting link'), { target: { value: 'https://zoom.us/j/123456789' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /agreed to be recorded/ }))
  const schedule = screen.getByRole('button', { name: 'Schedule bot' })
  expect(schedule).toBeDisabled()
  const arrival = '2099-12-04T11:30'
  fireEvent.change(screen.getByLabelText(/Join date and time/), { target: { value: arrival } })
  fireEvent.click(schedule)
  await waitFor(() => expect(botsApi.schedule).toHaveBeenCalledWith(expect.objectContaining({
    joinAt: new Date(arrival).toISOString(), consentAcknowledged: true,
  })))
  expect(api.launch).not.toHaveBeenCalled()
})
