import { describe, expect, test, vi } from 'vitest'

vi.mock('../services/supabaseClient', () => ({ supabase: {} }))
import { audioDownloadState } from '../services/meetingRecorderService'

describe('audioDownloadState', () => {
  test('a saved copy is ready', () => {
    expect(audioDownloadState({ status: 'done', audioKept: true, playbackFile: 'org/m/playback.webm' })).toEqual({ ready: true })
  })

  test('a bot meeting whose copy is still running says it is saving, and says when it gave up', () => {
    expect(audioDownloadState({ status: 'done', source: 'bot', botSessionId: 'b', audioCopy: { state: 'copying', attempts: 1 } }))
      .toEqual({ ready: false, reason: 'Saving audio…' })
    expect(audioDownloadState({ status: 'done', source: 'bot', botSessionId: 'b', audioCopy: { state: 'failed', attempts: 4 } }))
      .toEqual({ ready: false, reason: 'Not saved' })
  })

  test('removed, recording and transcribing are disabled with a reason', () => {
    expect(audioDownloadState({ status: 'done', audioRemovedAt: '2026-12-01' })).toEqual({ ready: false, reason: 'Audio removed' })
    expect(audioDownloadState({ status: 'recording' })).toEqual({ ready: false, reason: 'Recording' })
    expect(audioDownloadState({ status: 'transcribing' })).toEqual({ ready: false, reason: 'Saving audio…' })
  })

  test('an uploaded file is ready; a meeting with no audio leaves the item out', () => {
    expect(audioDownloadState(null, 'https://x.supabase.co/storage/v1/object/public/recordings/a.mp3')).toEqual({ ready: true })
    expect(audioDownloadState(null, null)).toBeNull()
    expect(audioDownloadState({ status: 'done', source: 'browser', audioKept: true })).toBeNull()
  })
})
