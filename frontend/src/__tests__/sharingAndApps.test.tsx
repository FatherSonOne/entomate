import React from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const api = vi.hoisted(() => ({
  share: { get: vi.fn(), save: vi.fn(), revoke: vi.fn() },
  signOut: vi.fn(),
  apps: { list: vi.fn(), request: vi.fn(), approve: vi.fn(), disconnect: vi.fn() },
}))
vi.mock('../services/api', () => ({ shareLinkApi: api.share, aiAppsApi: api.apps }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { email: 'sam@example.com' }, signOut: api.signOut }) }))

import ShareLink from '../components/meetings/ShareLink'
import ConnectApp from '../pages/ConnectApp'
import SharedMeeting from '../pages/SharedMeeting'

const link = { url: 'https://app.test/shared/tok', includeTranscript: false, createdAt: '2026-12-25T00:00:00Z' }

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

test('a new link leaves the transcript off, and turning it off removes the link', async () => {
  api.share.get.mockResolvedValue({ data: null })
  api.share.save.mockResolvedValue({ data: link })
  api.share.revoke.mockResolvedValue({ data: null })
  render(<ShareLink meetingId="m1" hasTranscript />)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Create link' })).toHaveProperty('disabled', false))
  fireEvent.click(screen.getByRole('button', { name: 'Create link' }))
  expect(await screen.findByDisplayValue(link.url)).toBeTruthy()
  expect(api.share.save).toHaveBeenCalledWith('m1', false)
  fireEvent.click(screen.getByRole('button', { name: 'Turn off link' }))
  expect(await screen.findByRole('button', { name: 'Create link' })).toBeTruthy()
})

const openShared = () => render(
  <MemoryRouter initialEntries={['/shared/tok']}><Routes><Route path="/shared/:token" element={<SharedMeeting />} /></Routes></MemoryRouter>,
)

test('shared minutes load without a session and stay out of search', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: {
    title: 'Launch review', date: null, durationMinutes: 30, people: ['Ana'], summary: 'We ship Friday.', decisions: ['Ship'],
    keyPoints: [], sections: [], actionItems: [{ task: 'Tag it', owner: 'Ana', dueDate: null, done: false }], transcript: null,
  } }) })
  vi.stubGlobal('fetch', fetcher)
  openShared()
  expect(await screen.findByText('We ship Friday.')).toBeTruthy()
  expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit' })
  expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toContain('noindex')
  expect(screen.queryByText('Transcript')).toBeNull()
})

test('a dead link says so, and an outage can be retried', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }))
  const { unmount } = openShared()
  expect((await screen.findByRole('alert')).textContent).toMatch(/does not work/)
  unmount()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }))
  openShared()
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy()
})

const openConnect = () => render(
  <MemoryRouter initialEntries={['/connect-app?client_id=c1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb&state=s']}><ConnectApp /></MemoryRouter>,
)

test('an app is only approved when the person presses Allow', async () => {
  api.apps.request.mockResolvedValue({ data: { name: 'Claude', host: 'claude.ai', local: false, workspaces: ['Acme'] } })
  openConnect()
  expect(await screen.findByText('claude.ai')).toBeTruthy()
  expect(screen.getByText('sam@example.com')).toBeTruthy()
  expect(screen.getByText('Acme')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Use another account' }))
  expect(api.signOut).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Don’t allow' }))
  expect(screen.getByRole('status').textContent).toMatch(/Nothing was shared/)
  expect(api.apps.approve).not.toHaveBeenCalled()
})

test('an unknown app gets no Allow key', async () => {
  api.apps.request.mockRejectedValue({ response: { data: { error: 'This app is not registered.' } } })
  openConnect()
  expect((await screen.findByRole('alert')).textContent).toMatch(/not registered/)
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull()
})
