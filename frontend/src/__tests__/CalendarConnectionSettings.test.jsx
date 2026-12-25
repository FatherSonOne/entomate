import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, expect, test, vi, beforeEach } from 'vitest'
import CalendarConnectionSettings from '../components/settings/CalendarConnectionSettings'

const { getCalendars, getAuthUrl, disconnect } = vi.hoisted(() => ({
  getCalendars: vi.fn(),
  getAuthUrl: vi.fn(),
  disconnect: vi.fn(),
}))
vi.mock('../services/api', () => ({ calendarApi: { getCalendars, getAuthUrl, disconnect } }))

describe('Google Calendar connection', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    getCalendars.mockResolvedValue({ calendars: [{ id: 'calendar@work.example', primary: true }] })
  })

  test('shows the connected primary calendar and opens Google authorization from the switch control', async () => {
    getAuthUrl.mockResolvedValue({})
    render(<CalendarConnectionSettings status={{ configured: true, connected: true }} oauthError={null} onDisconnect={vi.fn()} />)
    expect(await screen.findByText('calendar@work.example')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Switch Google account' }))
    await waitFor(() => expect(getAuthUrl).toHaveBeenCalledWith('/settings?s=connections&dr=calendar', 'google'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open the Google account picker')
  })

  test('asks for confirmation before disconnecting and refreshes connection settings', async () => {
    const refresh = vi.fn().mockResolvedValue()
    disconnect.mockResolvedValue({})
    render(<CalendarConnectionSettings status={{ configured: true, connected: true }} oauthError={null} onDisconnect={refresh} />)
    await screen.findByText('calendar@work.example')
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect', exact: true }))
    expect(disconnect).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm disconnect' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
    expect(disconnect).toHaveBeenCalledOnce()
  })

  const both = { configured: true, providers: { google: true, microsoft: true }, outlook: { adminConsentUrl: 'https://login.example/adminconsent' } }

  test('hides Outlook until the server is set up for it', () => {
    render(<CalendarConnectionSettings status={{ configured: true, connected: false, providers: { google: true, microsoft: false } }} oauthError={null} onDisconnect={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Choose Google account' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Outlook/ })).toBeNull()
  })

  test('starts Outlook sign-in, and points to the admin link when Microsoft wanted approval', async () => {
    getAuthUrl.mockResolvedValue({})
    render(<CalendarConnectionSettings status={{ ...both, connected: false }} oauthError="outlook_cancelled" onDisconnect={vi.fn()} />)
    expect(screen.getByRole('status')).toHaveTextContent('admin approval')
    expect(screen.getByRole('button', { name: 'Copy admin approval link' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Choose Outlook account' }))
    await waitFor(() => expect(getAuthUrl).toHaveBeenCalledWith('/settings?s=connections&dr=calendar', 'microsoft'))
  })

  test('names the connected Outlook calendar and offers Google instead', async () => {
    render(<CalendarConnectionSettings status={{ ...both, connected: true, provider: 'microsoft' }} oauthError={null} onDisconnect={vi.fn()} />)
    expect(await screen.findByText('calendar@work.example')).toBeInTheDocument()
    expect(screen.getByText('Outlook calendar')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Switch Outlook account' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Use Google instead' })).toBeInTheDocument()
  })
})
