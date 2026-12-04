import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { meetingsApi, recordingsApi } from '../services/api'
import BotRoomCaptions from '../components/bot/BotRoomCaptions'
import { findRoomTranscriptMatches } from '../services/roomTranscriptSearch'

vi.mock('../services/api', () => ({
  meetingsApi: { get: vi.fn() },
  recordingsApi: { playback: vi.fn() },
}))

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
  test('finds literal phrases across adjacent captions without searching redactions', () => {
    const lines = [
      { text: 'We agreed on Plan' },
      { text: '(B). Plan (B) starts Monday.' },
      { text: 'Earlier, we agreed on Plan' },
      { text: 'private response', hidden: true },
      { text: '(B) is still open.' },
    ]
    const result = findRoomTranscriptMatches(lines, 'plan   (b)')
    expect(result.matches).toEqual([{ lineIndex: 0 }, { lineIndex: 1 }])
    expect(result.ranges.get(1).map(range => lines[1].text.slice(range.start, range.end))).toEqual(['(B)', 'Plan (B)'])
    expect(findRoomTranscriptMatches(lines, 'private response').matches).toEqual([])
  })

  test('jumps among highlighted transcript matches and stays put when captions arrive', () => {
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
    const jump = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: jump })
    const view = { ...ready, phase: 'live' }
    const lines = [{ seq: 1, atMs: 2000, text: 'We planned a client' }, { seq: 2, atMs: 4000, text: 'review. The next client review is tomorrow.' }]
    const page = render(<BotRoomCaptions view={view} captions={{ lines }} />)
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Search', exact: true }))
      const input = screen.getByRole('searchbox', { name: 'Find a word or phrase' })
      expect(input).toHaveFocus()
      fireEvent.change(input, { target: { value: 'client review' } })
      expect(screen.getByText('2 matches')).toBeVisible()
      fireEvent.submit(screen.getByRole('search', { name: 'Search room transcript' }))
      expect(screen.getByText('1 of 2')).toBeVisible()
      expect(jump.mock.contexts[0]).toBe(screen.getByText('We planned a', { exact: false }).closest('li'))
      fireEvent.submit(screen.getByRole('search', { name: 'Search room transcript' }))
      expect(screen.getByText('2 of 2')).toBeVisible()
      expect(page.container.querySelector('[data-current-match]').textContent).toBe('client review')
      page.rerender(<BotRoomCaptions view={view} captions={{ lines: [...lines, { seq: 3, atMs: 7000, text: 'Another client review.' }] }} />)
      expect(screen.getByText('2 of 3')).toBeVisible()
      expect(jump).toHaveBeenCalledTimes(2)
      fireEvent.keyDown(input, { key: 'Escape' })
      expect(screen.getByRole('button', { name: 'Search', exact: true })).toHaveFocus()
      expect(screen.getByRole('button', { name: /Jump to latest/ })).toBeVisible()
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'scrollIntoView', original)
      else delete Element.prototype.scrollIntoView
    }
  })

  test('reopens the saved transcript after the temporary captions are gone', async () => {
    meetingsApi.get.mockResolvedValue(meeting)
    render(<BotRoomCaptions view={ready} captions={{ lines: [] }} />)
    expect(await screen.findByText('Early in the call')).toBeVisible()
    expect(screen.getByText('Final decision')).toBeVisible()
    expect(screen.queryByRole('button', { name: /Play recording from/ })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Transcript' })).toBeVisible()
    const range = screen.getByRole('slider', { name: 'Find captions by elapsed time' })
    expect(range).toHaveAttribute('min', '2')
    expect(range).toHaveAttribute('max', '34')
    expect(meetingsApi.get).toHaveBeenCalledWith('meeting', { _noCache: true })
  })

  test('plays from the precise saved timestamp and seeks again on another click', async () => {
    meetingsApi.get.mockResolvedValue({
      transcript_segments: [...meeting.transcript_segments, { atMs: 34_567, text: 'Follow up' }],
      recording_job: { status: 'done', source: 'bot', audioKept: true, durationMs: 60_000 },
    })
    recordingsApi.playback.mockResolvedValue({ url: 'https://signed.test/recording', durationMs: 60_000 })
    render(<BotRoomCaptions view={ready} captions={{ lines: [] }} />)
    const timestamps = await screen.findAllByRole('button', { name: 'Play recording from 00:34' })
    expect(recordingsApi.playback).not.toHaveBeenCalled()
    fireEvent.click(timestamps[1])
    const audio = await screen.findByTestId('recording-player')
    const play = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    Object.defineProperty(audio, 'duration', { value: 60 })
    fireEvent.loadedMetadata(audio)
    expect(audio.currentTime).toBe(34.567)
    expect(play).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Play recording from 00:02' }))
    expect(audio.currentTime).toBe(2)
    expect(play).toHaveBeenCalledTimes(2)
    expect(recordingsApi.playback).toHaveBeenCalledTimes(1)
  })

  test('uses the room recording offset and leaves lines outside the audio plain', async () => {
    meetingsApi.get.mockResolvedValue({
      ...meeting,
      recording_job: { status: 'done', source: 'room', audioKept: true, roomOffsetMs: 3_000, durationMs: 40_000 },
    })
    recordingsApi.playback.mockResolvedValue({ url: 'https://signed.test/recording', durationMs: 40_000 })
    render(<BotRoomCaptions view={ready} captions={{ lines: [] }} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Play recording from 00:34' }))
    expect(screen.queryByRole('button', { name: 'Play recording from 00:02' })).toBeNull()
    const audio = await screen.findByTestId('recording-player')
    vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    Object.defineProperty(audio, 'duration', { value: 40 })
    fireEvent.loadedMetadata(audio)
    expect(audio.currentTime).toBe(31)
  })

  test('enables timestamps when the saved audio arrives after the transcript', async () => {
    meetingsApi.get.mockResolvedValueOnce(meeting).mockResolvedValueOnce({
      ...meeting,
      recording_job: { status: 'done', source: 'bot', audioKept: true, durationMs: 60_000 },
    })
    const captions = { lines: [] }
    const page = render(<BotRoomCaptions view={{ ...ready, debrief: { audioSaved: false } }} captions={captions} />)
    expect(await screen.findByText('Early in the call')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Play recording from 00:02' })).toBeNull()
    page.rerender(<BotRoomCaptions view={{ ...ready, debrief: { audioSaved: true } }} captions={captions} />)
    expect(await screen.findByRole('button', { name: 'Play recording from 00:02' })).toBeVisible()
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
