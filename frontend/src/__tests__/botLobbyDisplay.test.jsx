import React from 'react'
import { describe, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import { BotLiveDisplay } from '../components/bot/BotDisplays'

const view = {
  sessionId: 's-1', meetingId: 'm-1', title: 'Partner sync', platform: 'meet', status: 'joining',
  phase: 'joining', joinAt: null, startedAt: null, endedAt: null, launchedBy: null, autoJoin: false,
  failure: null, meetingReady: false, marks: [], debrief: null,
}

describe('BotLiveDisplay lobby state', () => {
  test('a bot in the lobby says so and names who to admit', () => {
    render(<BotLiveDisplay view={{ ...view, lobbySince: '2026-11-30T14:20:50Z' }} canControl={false} />)
    expect(screen.getByText(/Waiting to be admitted/)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/click Admit for “Meet Mate”/)
  })
  test('a bot on its way still says Joining', () => {
    render(<BotLiveDisplay view={{ ...view, lobbySince: null }} canControl={false} />)
    expect(screen.getAllByText(/Joining/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
