import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { meetingsApi } from '../services/api'
import BotRoomCaptions from '../components/bot/BotRoomCaptions'

vi.mock('../services/api', () => ({ meetingsApi: { get: vi.fn() } }))

const ready = { meetingId: 'meeting', meetingReady: true, phase: 'ready' }
const cached = { lines: [{ seq: 1, atMs: 16000, speaker: 'Maya', text: 'Buffered line' }] }
const meeting = { transcript_segments: [
  { atMs: 2000, speaker: 'Maya', text: 'Early in the call' },
  { atMs: 34000, speaker: 'Jon', text: 'Final decision' },
] }

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

describe('reviewing a finished bot room', () => {
  test('reopens the saved transcript after the temporary captions are gone', async () => {
    meetingsApi.get.mockResolvedValue(meeting)
    render(<BotRoomCaptions view={ready} captions={{ lines: [] }} />)
    expect(await screen.findByText('Early in the call')).toBeVisible()
    expect(screen.getByText('Final decision')).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Transcript' })).toBeVisible()
    const range = screen.getByRole('slider', { name: 'Find captions by elapsed time' })
    expect(range).toHaveAttribute('min', '2')
    expect(range).toHaveAttribute('max', '34')
    expect(meetingsApi.get).toHaveBeenCalledWith('meeting', { _noCache: true })
  })

  test('keeps the live buffer visible when the call ends until the reader switches source', async () => {
    meetingsApi.get.mockResolvedValue(meeting)
    const page = render(<BotRoomCaptions view={{ ...ready, phase: 'live' }} captions={cached} />)
    expect(screen.getByText('Buffered line')).toBeVisible()
    expect(meetingsApi.get).not.toHaveBeenCalled()
    page.rerender(<BotRoomCaptions view={ready} captions={cached} />)
    const saved = await screen.findByRole('button', { name: 'Saved transcript' })
    expect(screen.getByText('Buffered line')).toBeVisible()
    expect(screen.queryByText('Early in the call')).toBeNull()
    fireEvent.click(saved)
    expect(screen.getByText('Early in the call')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Live captions received' }))
    expect(screen.getByText('Buffered line')).toBeVisible()
  })

  test('falls back to buffered captions after a saved transcript fetch fails', async () => {
    meetingsApi.get.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(meeting)
    render(<BotRoomCaptions view={ready} captions={cached} />)
    expect(await screen.findByText('Buffered line')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Retry transcript' }))
    expect(await screen.findByText('Early in the call')).toBeVisible()
  })

  test('back to top pauses auto-follow and focuses the room header', () => {
    const view = { ...ready, phase: 'live' }
    const page = render(<><a id="bot-room-top" href="/bot">Live rooms</a><BotRoomCaptions view={view} captions={cached} /></>)
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(500)
    try {
      fireEvent.scroll(window)
      fireEvent.click(screen.getByRole('button', { name: 'Back to top' }))
      expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' })
      expect(screen.getByRole('link', { name: 'Live rooms' })).toHaveFocus()
      expect(screen.getByText('Reading earlier captions')).toBeVisible()
      const calls = vi.mocked(window.scrollTo).mock.calls.length
      page.rerender(<><a id="bot-room-top" href="/bot">Live rooms</a><BotRoomCaptions view={view}
        captions={{ lines: [...cached.lines, { seq: 2, atMs: 20000, text: 'New live caption' }] }} /></>)
      expect(window.scrollTo).toHaveBeenCalledTimes(calls)
      expect(screen.getByRole('button', { name: /Jump to latest/ })).toBeVisible()
    } finally {
      scrollY.mockRestore()
    }
  })
})
