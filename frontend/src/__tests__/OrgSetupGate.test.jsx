import React, { useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, test, vi } from 'vitest'
import OrgSetupGate from '../components/teams/OrgSetupGate'
import { OrgProvider, useOrg } from '../contexts/OrgContext'

const auth = vi.hoisted(() => ({ user: { id: 'first' }, loading: false }))
const service = vi.hoisted(() => ({ getCurrentOrg: vi.fn(), getOrgMembers: vi.fn() }))

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../services/tenantOrgService', () => ({ tenantOrgService: service }))
vi.mock('../components/teams/CreateOrgWizard', () => ({ CreateOrgWizard: () => null }))
vi.mock('../components/teams/AcceptInviteBanner', () => ({ AcceptInviteBanner: () => null }))
vi.mock('../components/teams/DeletedOrgInterstitial', () => ({ default: () => null }))

function Workspace() {
  const { org, refreshOrg } = useOrg()
  const [draft, setDraft] = useState('')
  return (
    <>
      <h1>{org.name}</h1>
      <input aria-label="Draft" value={draft} onChange={event => setDraft(event.target.value)} />
      <button type="button" onClick={refreshOrg}>Refresh workspace</button>
    </>
  )
}

function TestApp() {
  return (
    <MemoryRouter initialEntries={['/dashboard']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OrgProvider><OrgSetupGate><Workspace /></OrgSetupGate></OrgProvider>
    </MemoryRouter>
  )
}

test('a workspace refresh keeps the same user’s mounted page, and a user switch clears it', async () => {
  const first = { id: 'one', name: 'First workspace' }
  const second = { id: 'two', name: 'Second workspace' }
  service.getCurrentOrg.mockResolvedValueOnce(first)
  service.getOrgMembers.mockResolvedValue([])

  const { rerender } = render(<TestApp />)
  await screen.findByRole('heading', { name: first.name })
  fireEvent.change(screen.getByRole('textbox', { name: 'Draft' }), { target: { value: 'In progress' } })

  let finishRefresh
  service.getCurrentOrg.mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve }))
  fireEvent.click(screen.getByRole('button', { name: 'Refresh workspace' }))
  expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue('In progress')
  expect(screen.queryByText('Loading workspace')).not.toBeInTheDocument()

  let finishSwitch
  service.getCurrentOrg.mockReturnValueOnce(new Promise(resolve => { finishSwitch = resolve }))
  auth.user = { id: 'second' }
  rerender(<TestApp />)
  expect(screen.getByText('Loading workspace')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: first.name })).not.toBeInTheDocument()

  await act(async () => { finishSwitch(second) })
  await act(async () => { finishRefresh(first) })
  expect(screen.getByRole('heading', { name: second.name })).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveValue('')
})
