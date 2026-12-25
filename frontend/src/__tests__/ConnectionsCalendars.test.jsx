import React from 'react'
import { render, screen, within, fireEvent } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import ConnectionsSettings from '../components/settings/ConnectionsSettings'

const { getStatus } = vi.hoisted(() => ({ getStatus: vi.fn() }))
vi.mock('../services/api', () => ({
  calendarApi: { getStatus, getCalendars: vi.fn(async () => ({ calendars: [] })) },
  checkHealth: vi.fn(async () => ({})),
  integrationsApi: { getStatus: vi.fn(async () => ({ integrations: {} })) },
}))
vi.mock('../services/authFetch', () => ({ authFetch: vi.fn(async () => ({ json: async () => ({}) })) }))

const row = async (name) => within((await screen.findByText(name)).closest('li'))
const show = (onDrawer = vi.fn()) => render(<ConnectionsSettings drawer={null} onDrawer={onDrawer} onCalendarChange={vi.fn()} calendarError={null} />)

test('Outlook has its own row while Google is the connected calendar', async () => {
  getStatus.mockResolvedValue({ configured: true, connected: true, provider: 'google', providers: { google: true, microsoft: true } })
  const onDrawer = vi.fn()
  show(onDrawer)
  const outlook = await row('Outlook calendar')
  expect(outlook.getByText('Not in use')).toBeInTheDocument()
  expect((await row('Google Calendar')).getByText('Connected')).toBeInTheDocument()
  fireEvent.click(outlook.getByRole('button', { name: 'Connect' }))
  expect(onDrawer).toHaveBeenCalledWith('calendar')
})

test('no Outlook row when the server is not set up for it', async () => {
  getStatus.mockResolvedValue({ configured: true, connected: false, providers: { google: true, microsoft: false } })
  show()
  expect((await row('Google Calendar')).getByRole('button', { name: 'Connect' })).toBeInTheDocument()
  expect(screen.queryByText('Outlook calendar')).toBeNull()
})
