import React from 'react'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import BotArchive from '../pages/BotArchive'
import useArchiveSelection from '../components/bot/useArchiveSelection'
import { ArchiveAction } from '../components/bot/BotReceipt'
import { botsApi } from '../services/api'

vi.mock('../contexts/OrgContext', () => ({ useOrgSafe: () => ({ org: { id: 'org' }, myRole: 'owner' }) }))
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

it('shows the original date and outcome, opens receipts and restores archived runs', async () => {
  const at = '2026-11-30T14:00:00Z'
  botsApi.archive.mockResolvedValueOnce({ sessions: [{ sessionId: 'run', platform: 'meet',
    status: 'failed', endedAt: at, archivedAt: '2026-12-04T12:00:00Z' }] }).mockResolvedValue({ sessions: [] })
  botsApi.receipt.mockResolvedValue({ receipt: { verdict: 'Nobody admitted the bot.', steps: [] } })
  render(<MemoryRouter><BotArchive /></MemoryRouter>)
  expect(await screen.findByText('Failed')).toBeTruthy()
  expect(document.querySelector('time').dateTime).toBe(at)
  fireEvent.click(screen.getByText('Receipt'))
  expect(await screen.findByText('Nobody admitted the bot.')).toBeTruthy()
  fireEvent.click(screen.getAllByText('Restore run').at(-1))
  expect(await screen.findByText(/No archived runs yet/)).toBeTruthy()
  expect(botsApi.setArchived).toHaveBeenCalledWith('run', false)
  fireEvent.click(screen.getByText('All finished runs'))
  await waitFor(() => expect(botsApi.archive).toHaveBeenLastCalledWith('org', 0, true))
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
  fireEvent.click(screen.getByText('Archive run'))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(changed).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Archive run'))
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
})
