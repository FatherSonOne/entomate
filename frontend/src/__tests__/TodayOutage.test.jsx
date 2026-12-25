import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, test, vi } from 'vitest'
import Today from '../pages/Dashboard'
import { ToastProvider, useToast } from '../components/vc/ToastProvider'

const state = vi.hoisted(() => ({ down: true, calls: 0 }))
const serve = vi.hoisted(() => (data) => async () => {
  state.calls += 1
  if (state.down) throw new Error('A server error occurred.')
  return data
})
vi.mock('../services/api', () => ({
  default: {},
  meetingsApi: { list: serve({ meetings: [{ id: 'm1', title: 'Budget call', summary: 'We agreed.', decisions: [], created_at: '2026-12-01T10:00:00Z' }], count: 1 }), carryForwardPreview: async () => null },
  dashboardApi: { getActionItems: serve({ actionItems: [{ id: 'i1', task_description: 'Send the recap' }] }) },
  tasksApi: { list: serve({ count: 4 }) },
  calendarApi: { getStatus: async () => ({ connected: false }), getUpcoming: async () => ({ upcoming: [] }) },
}))
vi.mock('../contexts/OrgContext', () => ({ useOrgSafe: () => null }))
vi.mock('../components/bot/BotNow', () => ({ useBotNow: () => [], BotNowList: () => null }))

test('while the server is down Today says so, does not loop, and keeps what it had', async () => {
  render(<MemoryRouter><ToastProvider><Today /></ToastProvider></MemoryRouter>)
  expect(await screen.findByText(/Your meetings could not be loaded/)).toBeInTheDocument()
  expect(screen.queryByText('Nothing recorded yet')).not.toBeInTheDocument()
  expect(screen.queryByText('0')).not.toBeInTheDocument()
  await act(() => new Promise((r) => { setTimeout(r, 300) }))
  expect(state.calls).toBe(3)

  state.down = false
  fireEvent.click(screen.getAllByRole('button', { name: 'Try again' })[0])
  expect((await screen.findAllByText('Send the recap')).length).toBeGreaterThan(0)
  expect(screen.queryByText(/Couldn’t refresh/)).not.toBeInTheDocument()

  state.down = true
  fireEvent.keyDown(document.body, { key: 'r' })
  expect(await screen.findByText(/Couldn’t refresh meetings, action items, tasks/)).toBeInTheDocument()
  expect(screen.getAllByText('Send the recap').length).toBeGreaterThan(0)
})

test('the toast object stays the same when a toast is shown', () => {
  const seen = new Set()
  function Probe() {
    const toast = useToast()
    seen.add(toast)
    return <button onClick={() => toast.info('Hi')}>go</button>
  }
  render(<ToastProvider><Probe /></ToastProvider>)
  fireEvent.click(screen.getByText('go'))
  expect(screen.getByText('Hi')).toBeInTheDocument()
  expect(seen.size).toBe(1)
})
