import React from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

vi.stubGlobal('__APP_VERSION__', 'build-a')

const { ToastProvider } = await import('../components/vc/ToastProvider')
const { default: NewVersionNotice } = await import('../components/NewVersionNotice')

function mockLive(version: string) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ version }) })))
}

async function renderAndCheck() {
  render(<ToastProvider><NewVersionNotice /></ToastProvider>)
  await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000) })
}

describe('NewVersionNotice', () => {
  beforeEach(() => { vi.useFakeTimers(); localStorage.clear() })
  afterEach(() => { vi.useRealTimers() })

  it('stays quiet while the live version matches this build', async () => {
    mockLive('build-a')
    await renderAndCheck()
    expect(screen.queryByText('New version available')).toBeNull()
  })

  it('offers Reload and Dismiss when a newer build is live', async () => {
    mockLive('build-b')
    await renderAndCheck()
    expect(screen.getByText('New version available')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy()
  })

  it('does not ask again for a dismissed version, but does for a later one', async () => {
    mockLive('build-b')
    await renderAndCheck()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(localStorage.getItem('entomate-dismissed-version')).toBe('build-b')
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000) })
    expect(screen.queryByText('New version available')).toBeNull()

    mockLive('build-c')
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000) })
    expect(screen.getByText('New version available')).toBeTruthy()
  })
})
