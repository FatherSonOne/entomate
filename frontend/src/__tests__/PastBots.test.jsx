import React from 'react'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PastBots from '../components/bot/PastBots'
import useArchiveSelection from '../components/bot/useArchiveSelection'
import { ArchiveAction } from '../components/bot/BotReceipt'
import { botsApi } from '../services/api'
import { normalizeUpcoming } from '../services/upcomingView'

vi.mock('../services/api', () => ({ botsApi: { archive: vi.fn(), archiveMany: vi.fn(), setArchived: vi.fn(), receipt: vi.fn() } }))

it('selects exact failure statuses, excludes active runs, and keeps the selection on errors', async () => {
  const refresh = vi.fn()
  function Runs() {
    const rows = ['failed', 'stopped', 'completed', 'timeout', 'launching', 'in_call'].map(status =>
      ({ sessionId: status, status, endedAt: '2026-11-30T15:00Z', phase: 'stopped' }))
    const selection = useArchiveSelection('org', rows, refresh)
    return <>{selection.controls}{rows.map(s => <div key={s.sessionId}>{selection.checkbox(s)}</div>)}</>
  }
  render(<Runs />)
  expect(screen.getAllByRole('checkbox')).toHaveLength(4)
  fireEvent.click(screen.getByText('Select all finished'))
  fireEvent.click(screen.getByText('Select failed and stopped'))
  expect(screen.getAllByRole('checkbox').map(c => c.checked)).toEqual([true, true, false, false])
  botsApi.archiveMany.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ archivedIds: ['failed'] })
  fireEvent.click(screen.getByText('Archive selected (2)'))
  await screen.findByText(/Could not confirm/)
  expect(refresh).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Archive selected (2)'))
  await screen.findByText(/Archived 1 run. Skipped 1/)
  expect(botsApi.archiveMany).toHaveBeenCalledWith('org', ['failed', 'stopped'])
  expect(refresh).toHaveBeenCalledWith(['failed'])
})

it('shows how each bot ended, opens what happened and restores an archived one', async () => {
  const at = '2026-11-30T14:00:00Z'
  const run = { sessionId: 'run', meetingId: 'm', title: 'Investor update', platform: 'zoom', status: 'timeout', phase: 'failed',
    missed: 'Nobody let the bot in', createdAt: at, archivedAt: '2026-12-04T12:00:00Z', marks: [], debrief: null }
  botsApi.archive.mockResolvedValueOnce({ sessions: [run], more: false }).mockResolvedValue({ sessions: [], more: false })
  botsApi.receipt.mockResolvedValue({ receipt: { verdict: 'It waited 40 minutes.', steps: [] } })
  const start = new Date(Date.now() + 86_400_000).toISOString()
  const upcoming = normalizeUpcoming({ connected: true, autoJoin: { enabled: true }, events: [{ id: 'next', key: 'next@1', title: 'Investor Update', start, join: true, platform: 'zoom', meetingLink: 'https://zoom.us/j/1' }] })
  const onFilter = vi.fn()
  render(<MemoryRouter><PastBots orgId="org" filter="archived" onFilter={onFilter} upcoming={upcoming} /></MemoryRouter>)
  expect(await screen.findByText('Didn’t get in', { selector: 'li *' })).toBeTruthy()
  expect(document.querySelector('time').dateTime).toBe(at)
  fireEvent.click(screen.getByText('Why?'))
  expect(await screen.findByText('It waited 40 minutes.')).toBeTruthy()
  expect(screen.getByText('Prepare that call').getAttribute('href')).toBe('/meetings/upcoming?event=next')
  fireEvent.click(screen.getAllByText('Restore').at(-1))
  expect(await screen.findByText(/Nothing is archived/)).toBeTruthy()
  expect(botsApi.setArchived).toHaveBeenCalledWith('run', false)
  expect(botsApi.archive).toHaveBeenLastCalledWith('org', 0, 'archived')
  fireEvent.click(screen.getByRole('button', { name: 'All' }))
  expect(onFilter).toHaveBeenCalledWith('current')
})

it('hides the action for live or scheduled bots and only removes a finished run after success', async () => {
  const changed = vi.fn()
  const action = status => <ArchiveAction run={{ status, sessionId: 'run' }} onChanged={changed} />
  const view = render(action('launching'))
  expect(view.container.textContent).toBe('')
  view.rerender(action('in_call'))
  expect(view.container.textContent).toBe('')
  view.rerender(action('stopped'))
  botsApi.setArchived.mockRejectedValueOnce(new Error())
  fireEvent.click(screen.getByText('Archive'))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(changed).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Archive'))
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
})
