import React from 'react'
import { describe, expect, test, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { BotLiveDisplay } from '../components/bot/BotDisplays'

const view = {
  sessionId: 's-1', meetingId: 'm-1', title: 'Partner sync', platform: 'meet', status: 'joining',
  phase: 'joining', joinAt: null, startedAt: null, endedAt: null, launchedBy: null, autoJoin: false,
  failure: null, meetingReady: false, marks: [], debrief: null,
}

test('counts down to the current reservation through joining, then shows elapsed call time', () => {
  vi.useFakeTimers()
  try {
    const at = ms => new Date(Date.now() + ms).toISOString()
    const display = props => <BotLiveDisplay view={{ ...view, ...props }} />
    const { rerender } = render(display({ phase: 'scheduled', joinAt: at(86401000) }))
    const timer = () => screen.getByRole('timer').textContent
    expect(timer()).toBe('1d 00:00:01')
    const joinAt = at(1500)
    rerender(display({ phase: 'joining', joinAt }))
    expect(timer()).toBe('00:02')
    act(() => vi.advanceTimersByTime(1000))
    expect(timer()).toBe('00:01')
    act(() => vi.advanceTimersByTime(2000))
    expect(timer()).toBe('00:00')
    rerender(display({ phase: 'live', joinAt, startedAt: at(0) }))
    act(() => vi.advanceTimersByTime(3000))
    expect(timer()).toBe('00:03')
  } finally {
    vi.useRealTimers()
  }
})

describe('BotLiveDisplay lobby state', () => {
  test('offers to record here only after two minutes in the lobby', () => {
    vi.useFakeTimers()
    try {
      const onRecordHere = vi.fn()
      render(<BotLiveDisplay view={{ ...view, lobbySince: new Date().toISOString() }} canControl={false} onRecordHere={onRecordHere} />)
      act(() => vi.advanceTimersByTime(119_000))
      expect(screen.queryByRole('button', { name: 'Record here instead' })).toBeNull()
      act(() => vi.advanceTimersByTime(2_000))
      screen.getByRole('button', { name: 'Record here instead' }).click()
      expect(onRecordHere).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  test('a bot in the lobby says so and names who to admit', () => {
    render(<BotLiveDisplay view={{ ...view, lobbySince: '2026-11-30T14:20:50Z' }} canControl={false} />)
    expect(screen.getByText(/Waiting to be admitted/)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/The host has to let “Meet Mate” in/)
    expect(screen.getByText(/gives up after 40 minutes/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ask the host to admit it' })).toBeTruthy()
  })
  test('the clock shows the wait, and the host is named', () => {
    vi.useFakeTimers()
    try {
      const lobbySince = new Date(Date.now() - 240_000).toISOString()
      const { rerender } = render(<BotLiveDisplay view={{ ...view, lobbySince }} canControl={false} host="Lee Halden" />)
      expect(screen.getByRole('timer').textContent).toBe('04:00')
      expect(screen.getByRole('alert').textContent).toMatch(/^Lee Halden has to let/)
      rerender(<BotLiveDisplay view={{ ...view, lobbySince }} canControl={false} host="you" />)
      expect(screen.getByRole('alert').textContent).toMatch(/You host this call.*Google Meet/)
      expect(screen.queryByRole('button', { name: 'Ask the host to admit it' })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
  test('a bot on its way still says Joining', () => {
    render(<BotLiveDisplay view={{ ...view, lobbySince: null }} canControl={false} />)
    expect(screen.getAllByText(/Joining/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
