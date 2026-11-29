import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, test, vi } from 'vitest'
import { RecapReview } from '../components/meetings/RecapReview'

const api = vi.hoisted(() => ({ recapReview: vi.fn(), draftRecapReview: vi.fn(), resolveRecapChange: vi.fn() }))
vi.mock('../services/api', () => ({ meetingsApi: api }))

test('shows the corrected owner and due date, links the source, and approves one change at a time', async () => {
  const source = { atMs: 24_000, position: 2, eventId: 'right-line', speaker: 'Alex', text: 'Priya will send the checklist by December 4.' }
  const changes = [
    { id: 'summary', kind: 'summary', status: 'pending', before: 'Jordan owns the checklist.', after: 'Priya owns the checklist.', source },
    { id: 'action', kind: 'action', status: 'pending', source,
      before: { text: 'Send the checklist', owner: 'Jordan', dueDate: '2026-12-03' },
      after: { text: 'Send the checklist', owner: 'Priya', dueDate: '2026-12-04' } },
  ]
  const review = { revision: 'revision', changes }
  api.recapReview.mockResolvedValue({ review: null })
  api.draftRecapReview.mockResolvedValue({ review })
  api.resolveRecapChange.mockResolvedValue({ review: { ...review,
    changes: [changes[0], { ...changes[1], status: 'approved', taskId: 'approved-task' }],
  } })
  const jump = vi.fn()
  const onApproved = vi.fn()
  render(<MemoryRouter><RecapReview meetingId="meeting" onSource={jump} onApproved={onApproved} /></MemoryRouter>)
  await screen.findByText('Transcript corrected')
  const open = screen.getByRole('button', { name: 'Review recap changes' })
  await vi.waitFor(() => expect(open).toBeEnabled())
  fireEvent.click(open)
  const proposals = await screen.findByRole('list', { name: 'Proposed recap changes' })
  const action = within(proposals).getByRole('heading', { name: 'Action item' }).closest('li')!
  for (const value of ['Jordan', 'Priya', 'Dec 3, 2026', 'Dec 4, 2026']) expect(within(action).getByText(value)).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Open task' })).not.toBeInTheDocument()
  fireEvent.click(within(action).getByRole('link', { name: 'View transcript line 2 at 0:24, Alex' }))
  expect(jump).toHaveBeenCalledWith(source)
  fireEvent.click(within(action).getByRole('button', { name: /approve and create task/i }))
  expect(await within(action).findByRole('link', { name: 'Open task' })).toHaveAttribute('href', '/tasks?item=action%3Aapproved-task')
  expect(api.resolveRecapChange).toHaveBeenCalledWith('meeting', 'action', 'revision', true)
  expect(screen.getByRole('button', { name: 'Approve summary' })).toBeEnabled()
  expect(onApproved).toHaveBeenCalledWith('action')
})
