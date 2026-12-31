import React from 'react'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest'

const api = vi.hoisted(() => ({
  botCheck: vi.fn(),
  start: vi.fn(),
  uploadPiece: vi.fn(),
  finish: vi.fn(),
  salvage: vi.fn(),
  retry: vi.fn(),
  discard: vi.fn(),
}))
const cacheMock = vi.hoisted(() => ({ invalidate: vi.fn() }))
const meetings = vi.hoisted(() => ({ reprocess: vi.fn() }))
vi.mock('../services/api', () => ({ default: {}, recordingsApi: api, meetingsApi: meetings, settingsApi: { getUser: async () => ({}) } }))
vi.mock('../services/apiCache', () => ({ default: cacheMock }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-1', name: 'Test User' } }) }))
vi.mock('../contexts/OrgContext', () => ({ useOrgSafe: () => null }))
vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ isBenchSwiss: true }) }))
vi.mock('../components/EntoAssistant/EntoAIProactiveChecker', () => ({ default: () => null }))
vi.mock('../components/bot/MissedBotAlert', () => ({ default: () => null }))
vi.mock('../components/bot/useBotDebriefWatch', () => ({ default: () => {} }))
vi.mock('../components/CommandPalette', () => ({ default: () => null }))
vi.mock('../services/strongNoise', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/strongNoise')>(),
  createStrongNoise: vi.fn(async () => new FakeAudioWorkletNode()),
}))
vi.mock('../services/strongNoisePreview', () => ({
  compareStrongNoise: vi.fn(async () => ({ before: new Blob(['before']), after: new Blob(['after']) })),
}))
vi.mock('../services/recordingEcho', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/recordingEcho')>(),
  createEchoTap: vi.fn(),
  prepareSpeakerEchoCheck: vi.fn(),
}))

import MeetingRecorder from '../components/meetings/MeetingRecorder'
import RecordingStatus from '../components/meetings/RecordingStatus'
import Layout from '../components/Layout'
import ErrorBoundary from '../components/ErrorBoundary'
import { installChunkReload } from '../services/chunkReload'
import { measureMicCheck } from '../services/recordingMicrophone'
import { createStrongNoise } from '../services/strongNoise'
import { compareStrongNoise } from '../services/strongNoisePreview'
import { createEchoTap, prepareSpeakerEchoCheck, type EchoWindow } from '../services/recordingEcho'
import {
  PieceUploader,
  canRetry,
  captureErrorMessage,
  pickAudioMime,
  tabCaptureSupported,
  toRecordingJob,
  STALE_JOB_MS,
} from '../services/meetingRecorderService'

beforeEach(() => vi.clearAllMocks())

describe('meetingRecorderService', () => {
  test('pickAudioMime prefers webm opus and falls back', () => {
    expect(pickAudioMime(() => true)).toBe('audio/webm;codecs=opus')
    expect(pickAudioMime((t) => t === 'audio/mp4')).toBe('audio/mp4')
    expect(pickAudioMime(() => false)).toBeNull()
  })

  test('tab capture is offered on desktop browsers only', () => {
    const md = { getDisplayMedia: () => {} }
    expect(tabCaptureSupported({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', mediaDevices: md })).toBe(true)
    expect(tabCaptureSupported({ userAgent: 'Mozilla/5.0 (iPhone) Safari', mediaDevices: md })).toBe(false)
    expect(tabCaptureSupported({ userAgent: 'Chrome', mediaDevices: {} })).toBe(false)
  })

  test('toRecordingJob reads the stored job defensively', () => {
    expect(toRecordingJob(null)).toBeNull()
    expect(toRecordingJob({ status: 'weird' })).toBeNull()
    expect(toRecordingJob({ status: 'failed', mode: 'tab', error: 'No speech', updatedAt: 'x' })).toEqual({
      status: 'failed', source: null, mode: 'tab', error: 'No speech', updatedAt: 'x', speakers: null, summaryError: null,
      stage: null, stageAt: null, finishedAt: null, durationMs: 0,
    })
    expect(toRecordingJob({ status: 'transcribing', stage: 'summary', stageAt: 'y', finishedAt: 'z', durationMs: 90000 })).toMatchObject({
      stage: 'summary', stageAt: 'y', finishedAt: 'z', durationMs: 90000,
    })
    expect(toRecordingJob({ status: 'transcribing', stage: 'bogus' })?.stage).toBeNull()
  })

  test('toRecordingJob reads missed audio and drops bad entries', () => {
    expect(toRecordingJob({ status: 'done', missedAudio: [{ atMs: 5, lostMs: 9 }, { atMs: 5 }, null] })?.missedAudio).toEqual([{ atMs: 5, lostMs: 9 }])
    expect(toRecordingJob({ status: 'done' })).not.toHaveProperty('missedAudio')
  })

  test('canRetry: failed, or transcribing for too long', () => {
    const now = Date.parse('2026-11-21T12:00:00Z')
    expect(canRetry(toRecordingJob({ status: 'failed' }), now)).toBe(true)
    expect(canRetry(toRecordingJob({ status: 'transcribing', updatedAt: new Date(now - 1000).toISOString() }), now)).toBe(false)
    expect(canRetry(toRecordingJob({ status: 'transcribing', updatedAt: new Date(now - STALE_JOB_MS - 1).toISOString() }), now)).toBe(true)
    expect(canRetry(toRecordingJob({ status: 'done' }), now)).toBe(false)
  })

  test('captureErrorMessage names the problem', () => {
    expect(captureErrorMessage({ name: 'NotAllowedError' }, 'tab')).toMatch(/cancelled or blocked/)
    expect(captureErrorMessage({ name: 'NotFoundError' }, 'mic')).toBe('No microphone was found.')
  })

  test('PieceUploader sends in order, retries a dropped piece, and drains', async () => {
    const sent: number[] = []
    let failOnce = true
    const send = vi.fn(async (seq: number) => {
      if (seq === 1 && failOnce) {
        failOnce = false
        throw Object.assign(new Error('Network Error'), { isNetworkError: true })
      }
      sent.push(seq)
    })
    const up = new PieceUploader(send, () => {}, () => 0)
    up.add(new Blob(['a']), 30_000)
    up.add(new Blob(['b']), 30_000)
    up.add(new Blob([]), 30_000) // empty pieces are not pieces
    up.add(new Blob(['c']), 12_345)
    await up.drain()
    expect(sent).toEqual([0, 1, 2])
    expect(send).toHaveBeenCalledTimes(4)
    expect(up.state).toMatchObject({ recorded: 3, sent: 3, sentMs: 72_345, retrying: false, failed: null })
  })

  test('PieceUploader stops on a refusal that a retry cannot fix', async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error('x'), {
        status: 409,
        originalError: { response: { data: { error: 'This meeting is not recording.' } } },
      })
    })
    const up = new PieceUploader(send, () => {}, () => 0)
    up.add(new Blob(['a']), 1000)
    await expect(up.drain()).rejects.toThrow('This meeting is not recording.')
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('mic check level', () => {
  test.each([
    [0, 'silent'],
    [0.01, 'quiet'],
    [0.12, 'good'],
    [0.99, 'clipping'],
  ])('measures a recorded signal with peak %s as %s', async (peak, verdict) => {
    const sampleRate = 48_000
    const samples = new Float32Array(sampleRate * 5)
    // A short burst surrounded by silence represents speaking briefly in the check.
    for (let i = sampleRate; i < samples.length / 2; i++) samples[i] = peak * Math.sin(2 * Math.PI * 440 * i / sampleRate)
    const decodeAudioData = vi.fn().mockResolvedValue({ sampleRate, numberOfChannels: 1, getChannelData: () => samples })
    vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decodeAudioData })
    const sample = new Blob(['recorded sample'])
    await expect(measureMicCheck(sample)).resolves.toBe(verdict)
    expect(decodeAudioData).toHaveBeenCalledOnce()
  })
})

// ── Browser media fakes ────────────────────────────────────────────────────

class FakeTrack {
  kind: string
  listeners: Record<string, Array<() => void>> = {}
  settings: MediaTrackSettings = {}
  constraints: MediaTrackConstraints = {}
  stopped = false
  enabled = true
  muted = false
  get readyState() { return this.stopped ? 'ended' : 'live' }
  constructor(kind: string) { this.kind = kind }
  getSettings(): MediaTrackSettings { return this.settings }
  getConstraints(): MediaTrackConstraints { return this.constraints }
  async applyConstraints(constraints: MediaTrackConstraints): Promise<void> {
    this.constraints = constraints
    const setting = constraints.noiseSuppression
    this.settings.noiseSuppression = typeof setting === 'boolean' ? setting : setting?.exact
  }
  stop(): void { this.stopped = true }
  addEventListener(type: string, fn: () => void): void { (this.listeners[type] ||= []).push(fn) }
  removeEventListener(type: string, fn: () => void): void { this.listeners[type] = (this.listeners[type] ?? []).filter(handler => handler !== fn) }
}
class FakeStream {
  tracks: FakeTrack[]
  constructor(tracks: FakeTrack[] = []) { this.tracks = tracks }
  getTracks(): FakeTrack[] { return this.tracks }
  getAudioTracks(): FakeTrack[] { return this.tracks.filter((t) => t.kind === 'audio') }
  getVideoTracks(): FakeTrack[] { return this.tracks.filter((t) => t.kind === 'video') }
}
const recorders: FakeRecorder[] = []
class FakeRecorder {
  static isTypeSupported = (t: string): boolean => t.startsWith('audio/webm') || t.startsWith('video/webm')
  state = 'inactive'
  stream: FakeStream
  mimeType: string
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  private stopFns: Array<() => void> = []
  constructor(stream: FakeStream, opts: { mimeType: string }) {
    this.stream = stream
    this.mimeType = opts.mimeType
    recorders.push(this)
  }
  start(): void { this.state = 'recording' }
  pause(): void { this.state = 'paused' }
  resume(): void { this.state = 'recording' }
  requestData(): void { this.emit('flushed') }
  emit(text: string): void { this.ondataavailable?.({ data: new Blob([text], { type: this.mimeType }) }) }
  addEventListener(type: string, fn: () => void): void { if (type === 'stop') this.stopFns.push(fn) }
  removeEventListener(type: string, fn: () => void): void {
    if (type === 'stop') this.stopFns = this.stopFns.filter(listener => listener !== fn)
  }
  stop(): void {
    this.emit('last')
    this.state = 'inactive'
    this.stopFns.forEach((f) => f())
  }
}
class FakeAudioNode extends EventTarget {
  destinations = new Set<unknown>()
  gain = { value: 1 }
  connect<T>(node: T): T { this.destinations.add(node); return node }
  disconnect(node: unknown): void { this.destinations.delete(node) }
}
class FakeAudioWorkletNode extends FakeAudioNode {
  port = { postMessage: vi.fn() }
  constructor() { super(); worklets.push(this) }
}
const worklets: FakeAudioWorkletNode[] = []
const mediaSources = new Map<FakeTrack, FakeAudioNode>()
const addWorkletModule = vi.fn(async () => {})

class FakeAudioContext {
  sampleRate = 48000
  audioWorklet = { addModule: addWorkletModule }
  createMediaStreamDestination(): { stream: FakeStream } { return { stream: new FakeStream([new FakeTrack('audio')]) } }
  createGain(): FakeAudioNode { return new FakeAudioNode() }
  createMediaStreamSource(stream: FakeStream): FakeAudioNode {
    const node = new FakeAudioNode()
    const track = stream.getAudioTracks()[0]
    if (track) mediaSources.set(track, node)
    return node
  }
  createAnalyser(): { fftSize: number; frequencyBinCount: number; getByteFrequencyData: () => void; getByteTimeDomainData: (a: Uint8Array) => void } {
    return { fftSize: 0, frequencyBinCount: 8, getByteFrequencyData: () => {}, getByteTimeDomainData: (a) => a.fill(128) }
  }
  resume(): Promise<void> { return Promise.resolve() }
  close(): Promise<void> { return Promise.resolve() }
}

function routedNode(source: FakeAudioNode): FakeAudioNode {
  return Array.from(source.destinations).find((node): node is FakeAudioNode => node instanceof FakeAudioNode)!
}

const getUserMedia = vi.fn()
const getDisplayMedia = vi.fn()

beforeEach(() => {
  recorders.length = 0
  worklets.length = 0
  mediaSources.clear()
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  vi.stubGlobal('MediaStream', FakeStream)
  vi.stubGlobal('AudioContext', FakeAudioContext)
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia, getDisplayMedia } })
  getUserMedia.mockResolvedValue(new FakeStream([new FakeTrack('audio')]))
  getDisplayMedia.mockResolvedValue(new FakeStream([new FakeTrack('video'), new FakeTrack('audio')]))
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext
  api.botCheck.mockResolvedValue({ bot: null })
  api.start.mockResolvedValue({ meetingId: 'm-1' })
  api.uploadPiece.mockResolvedValue(undefined)
  api.finish.mockResolvedValue({ status: 'transcribing' })
})
afterEach(() => vi.unstubAllGlobals())

function renderRecorder(onRecorded = vi.fn()) {
  render(
    <MemoryRouter>
      <MeetingRecorder onRecorded={onRecorded} />
    </MemoryRouter>,
  )
  return onRecorded
}

describe('MeetingRecorder', () => {
  test('pop-out frees the app for navigation and stops the same recording from the popup', async () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const popDoc = frame.contentDocument!
    const popWin = { document: popDoc, addEventListener: vi.fn(), close: vi.fn(), focus: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(popWin as unknown as Window)
    try {
      render(<MemoryRouter initialEntries={['/dashboard']}>
        <Routes><Route element={<Layout />}>
          <Route path="/dashboard" element={<h1>Dashboard</h1>} />
          <Route path="/tasks" element={<h1>Tasks page</h1>} />
        </Route></Routes>
      </MemoryRouter>)
      fireEvent.click(screen.getByRole('button', { name: /^record.*to set up/i }))
      const drawer = within(await screen.findByRole('dialog', { name: 'New meeting' }))
      fireEvent.click(await drawer.findByRole('checkbox', { name: /knows it is being recorded/i }))
      fireEvent.click(drawer.getByRole('button', { name: /start recording/i }))
      const popOut = await drawer.findByRole('button', { name: /pop out/i })
      expect(drawer.getByRole('button', { name: 'Close' })).toBeDisabled()
      fireEvent.click(popOut)

      await waitFor(() => expect(document.documentElement).not.toHaveClass('bs-scroll-lock'))
      fireEvent.click(screen.getAllByRole('link', { name: /tasks/i })[0]!)
      expect(await screen.findByRole('heading', { name: 'Tasks page' })).toBeInTheDocument()
      expect(recorders[0]?.state).toBe('recording')
      act(() => recorders[0]!.emit('piece while hidden'))
      await waitFor(() => expect(api.uploadPiece).toHaveBeenCalledTimes(1))

      fireEvent.click(screen.getAllByRole('button', { name: /recorder active/i })[0]!)
      expect(await drawer.findByRole('button', { name: 'Close' })).toBeEnabled()
      fireEvent.click(drawer.getByRole('button', { name: 'Close' }))
      fireEvent.click(within(popDoc.body).getByRole('button', { name: /pause/i }))
      expect(recorders[0]?.state).toBe('paused')
      fireEvent.click(within(popDoc.body).getByRole('button', { name: /stop recording/i }))
      await waitFor(() => expect(api.finish.mock.calls.at(-1)?.slice(0, 2)).toEqual(['m-1', 2]))
      expect(api.start).toHaveBeenCalledTimes(1)
      fireEvent.click((await screen.findAllByRole('button', { name: /review recording/i }))[0]!)
      expect(await screen.findByRole('button', { name: /open the meeting/i })).toBeInTheDocument()
    } finally {
      open.mockRestore()
      frame.remove()
    }
  })

  test('a phone that cuts the background mic: the clock waits, the loss is shown and saved', async () => {
    let dead = false
    let hidden = false
    class PhoneAudioContext extends FakeAudioContext {
      get currentTime() { return Date.now() / 1000 }
      createAnalyser() {
        return { ...super.createAnalyser(), getFloatTimeDomainData: (a: Float32Array) => a.fill(dead ? 0 : 0.1) }
      }
    }
    vi.stubGlobal('AudioContext', PhoneAudioContext)
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/150')
    const visibility = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000)
    const at = (now: number) => act(() => {
      clock.mockReturnValue(now)
      document.dispatchEvent(new Event('visibilitychange'))
    })
    try {
      renderRecorder()
      fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
      await screen.findByRole('button', { name: 'Stop recording' })
      at(110_000)
      dead = hidden = true
      at(110_000)
      at(112_000)
      expect(recorders[0]?.state).toBe('paused')
      expect(screen.getByText('Microphone cut off')).toBeInTheDocument()

      dead = hidden = false
      at(712_000)
      expect(recorders[0]?.state).toBe('recording')
      expect(screen.getByTestId('recorder-missed')).toHaveTextContent('10:02 of this meeting was not recorded')

      clock.mockReturnValue(722_000)
      fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }))
      await waitFor(() => expect(api.finish).toHaveBeenCalledWith('m-1', 2, { missedAudio: [{ atMs: 12_000, lostMs: 602_000 }] }))
      // 12 s sent at the cut and 10 s after it: the ten minutes away are in neither.
      expect(api.uploadPiece.mock.calls.map(call => call.includes(12_000) || call.includes(10_000))).toEqual([true, true])
      expect(screen.getByTestId('recorder-missed')).toBeInTheDocument()
    } finally {
      agent.mockRestore()
      visibility.mockRestore()
      clock.mockRestore()
    }
  })

  test('in the Android app the recording service is held from Start until the audio is sent', async () => {
    const plugin = { keepRecording: vi.fn(async () => {}), stopRecording: vi.fn(async () => {}) }
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: { EntomateShell: plugin } })
    vi.stubGlobal('AudioContext', class extends FakeAudioContext {
      createAnalyser() { return { ...super.createAnalyser(), getFloatTimeDomainData: (a: Float32Array) => a.fill(0.1) } }
    })
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) Chrome/150')
    try {
      renderRecorder()
      expect(screen.getByText(/Recording goes on when you open another app/)).toBeInTheDocument()
      expect(plugin.keepRecording).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
      await screen.findByRole('button', { name: 'Stop recording' })
      await waitFor(() => expect(plugin.keepRecording).toHaveBeenCalledOnce())
      expect(plugin.stopRecording).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }))
      await waitFor(() => expect(api.finish).toHaveBeenCalled())
      await waitFor(() => expect(plugin.stopRecording).toHaveBeenCalledOnce())
      expect(plugin.keepRecording).toHaveBeenCalledOnce()
    } finally {
      agent.mockRestore()
      vi.stubGlobal('Capacitor', undefined)
    }
  })

  test('start waits for the consent tick', () => {
    renderRecorder()
    const start = screen.getByRole('button', { name: /start recording/i })
    expect(start).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    expect(start).toBeEnabled()
  })

  test('a missing lazy page cannot reload the tab before the recording is saved', async () => {
    const originalLocation = window.location
    const reload = vi.fn()
    vi.stubGlobal('location', { pathname: '/tasks', reload })
    const quietConsole = vi.spyOn(console, 'error').mockImplementation(() => {})
    const staleChunk = new TypeError('Failed to fetch dynamically imported module: /assets/Tasks-old.js')
    function MissingPage(): never { throw staleChunk }

    try {
      installChunkReload()
      renderRecorder()
      fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
      fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
      const stop = await screen.findByRole('button', { name: /stop recording/i })

      window.dispatchEvent(new Event('vite:preloadError'))
      expect(reload).not.toHaveBeenCalled()
      render(<ErrorBoundary scope="page"><MissingPage /></ErrorBoundary>)
      expect(screen.getByText(/your recording is still running/i)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument()
      expect(recorders[0]?.state).toBe('recording')

      let finish!: (result: { status: string }) => void
      api.finish.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      fireEvent.click(stop)
      await waitFor(() => expect(api.finish).toHaveBeenCalledTimes(1))
      window.dispatchEvent(new Event('vite:preloadError'))
      expect(reload).not.toHaveBeenCalled()
      expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument()
      await act(async () => finish({ status: 'transcribing' }))
      await screen.findByRole('button', { name: /open the meeting/i })
      expect(reload).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
      expect(reload).toHaveBeenCalledTimes(1)
    } finally {
      vi.stubGlobal('location', originalLocation)
      quietConsole.mockRestore()
    }
  })

  test('the drawer can only dismiss once the recording is handed over', async () => {
    const onCaptureChange = vi.fn()
    render(<MemoryRouter><MeetingRecorder onCaptureChange={onCaptureChange} /></MemoryRouter>)
    expect(onCaptureChange).toHaveBeenLastCalledWith(false)

    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    expect(onCaptureChange).toHaveBeenLastCalledWith(true)
    const stop = await screen.findByRole('button', { name: /stop recording/i })
    expect(onCaptureChange).toHaveBeenLastCalledWith(true)
    expect(screen.queryByText(/what to record/i)).not.toBeInTheDocument()

    fireEvent.click(stop)
    expect(onCaptureChange).toHaveBeenLastCalledWith(true)
    await screen.findByRole('button', { name: /open the meeting/i })
    expect(onCaptureChange).toHaveBeenLastCalledWith(false)
  })

  test('records the microphone in pieces and hands the recording over', async () => {
    const onRecorded = renderRecorder()
    fireEvent.change(screen.getByLabelText(/title/i), { target: { value: 'Standup' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))

    await screen.findByRole('button', { name: /stop recording/i })
    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ title: 'Standup', mode: 'mic', mimeType: 'audio/webm;codecs=opus', consentAcknowledged: true }))
    expect(recorders).toHaveLength(1) // audio only: no video copy for the microphone

    act(() => recorders[0]!.emit('piece-0'))
    await waitFor(() => expect(api.uploadPiece).toHaveBeenCalledWith('m-1', 0, expect.any(Number), expect.any(Blob), 'audio/webm'))

    fireEvent.click(screen.getByRole('button', { name: /stop recording/i }))
    await screen.findByRole('button', { name: /open the meeting/i })
    expect(api.uploadPiece).toHaveBeenCalledTimes(2)
    expect(api.finish).toHaveBeenCalledWith('m-1', 2)
    expect(onRecorded).toHaveBeenCalledWith('m-1')
  })

  test('an untitled recording is named by this device\'s date, not the server\'s', async () => {
    renderRecorder()
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    await screen.findByRole('button', { name: /stop recording/i })
    const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ title: `Recording, ${today}` }))
  })

  test('pause stops the recorders, and paused time is not counted in the piece', async () => {
    let now = 1_000_000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    renderRecorder()
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    await screen.findByRole('button', { name: /stop recording/i })

    now += 10_000
    fireEvent.click(screen.getByRole('button', { name: /^pause$/i }))
    expect(recorders[0]!.state).toBe('paused')
    expect(screen.getByText(/nothing is recorded until you resume/i)).toBeInTheDocument()

    now += 600_000 // ten minutes paused
    fireEvent.click(screen.getByRole('button', { name: /resume/i }))
    expect(recorders[0]!.state).toBe('recording')

    now += 5_000
    act(() => recorders[0]!.emit('piece-0'))
    await waitFor(() => expect(api.uploadPiece).toHaveBeenCalledWith('m-1', 0, 15_000, expect.any(Blob), 'audio/webm'))
    clock.mockRestore()
  })

  test('the pop-out window carries the controls and closes when the recording is handed over', async () => {
    const popDoc = document.implementation.createHTMLDocument('pop')
    const popWin = { document: popDoc, addEventListener: vi.fn(), close: vi.fn(), focus: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(popWin as unknown as Window)
    renderRecorder()
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    await screen.findByRole('button', { name: /stop recording/i })

    fireEvent.click(screen.getByRole('button', { name: /pop out/i }))
    await waitFor(() => expect(popDoc.querySelector('[data-testid="recorder-pop"]')).not.toBeNull())
    expect(popDoc.querySelector('meter[aria-label="Microphone level"]')).not.toBeNull()
    expect(popDoc.querySelector('video')).toBeNull() // a microphone has no picture
    const popButton = (name: string): HTMLButtonElement =>
      [...popDoc.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) as HTMLButtonElement

    act(() => popButton('Pause').click())
    expect(recorders[0]!.state).toBe('paused')
    expect(screen.getByRole('button', { name: /resume/i })).toBeInTheDocument()

    act(() => popButton('Stop recording').click())
    await screen.findByRole('button', { name: /open the meeting/i })
    await waitFor(() => expect(popWin.close).toHaveBeenCalled())
    open.mockRestore()
  })

  test('a browser tab records its sound with the microphone, and keeps a video copy', async () => {
    renderRecorder()
    fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
    expect(screen.getByRole('checkbox', { name: /also record my microphone/i })).toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))

    await screen.findByRole('button', { name: /stop recording/i })
    expect(getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: true, video: true }))
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(recorders.map((r) => r.mimeType)).toEqual(['audio/webm;codecs=opus', 'video/webm;codecs=vp9,opus'])
    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ mode: 'tab' }))

    URL.createObjectURL = vi.fn(() => 'blob:video')
    URL.revokeObjectURL = vi.fn()
    fireEvent.click(screen.getByRole('button', { name: /stop recording/i }))
    expect(await screen.findByRole('link', { name: /download the video/i })).toHaveAttribute('href', 'blob:video')
  })

  test('the pop-out shows the shared tab and the level meter', async () => {
    const popDoc = document.implementation.createHTMLDocument('pop')
    const popWin = { document: popDoc, addEventListener: vi.fn(), close: vi.fn(), focus: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(popWin as unknown as Window)
    renderRecorder()
    fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    await screen.findByRole('button', { name: /stop recording/i })

    fireEvent.click(screen.getByRole('button', { name: /pop out/i }))
    await waitFor(() => expect(popDoc.querySelector('[data-testid="recorder-pop"]')).not.toBeNull())
    expect(open).toHaveBeenCalledWith('', 'entomate-recorder', expect.stringContaining('height=420'))
    expect(popDoc.querySelector('video[aria-label="Recording preview"]')).not.toBeNull()
    expect(popDoc.querySelector('meter[aria-label="Microphone level"]')).not.toBeNull()
    expect(popDoc.querySelector('meter[aria-label="Tab audio level"]')).not.toBeNull()
    open.mockRestore()
  })

  test('the five-second mic check uses the selected mode and releases a local sample before recording', async () => {
    const mic = new FakeTrack('audio')
    mic.settings.noiseSuppression = false
    getUserMedia.mockResolvedValueOnce(new FakeStream([mic]))
    vi.stubGlobal('OfflineAudioContext', class {
      async decodeAudioData() {
        return { sampleRate: 48_000, numberOfChannels: 1, getChannelData: () => new Float32Array(4800).fill(0.01) }
      }
    })
    const createUrl = vi.fn(() => 'blob:mic-check')
    const revokeUrl = vi.fn()
    const priorCreate = URL.createObjectURL
    const priorRevoke = URL.revokeObjectURL
    URL.createObjectURL = createUrl
    URL.revokeObjectURL = revokeUrl
    vi.useFakeTimers()
    try {
      renderRecorder()
      fireEvent.change(screen.getByRole('combobox', { name: 'Microphone mode' }), { target: { value: 'original' } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /run five-second mic check/i })) })
      expect(getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: true, noiseSuppression: false } })
      expect(api.start).not.toHaveBeenCalled()
      await act(async () => { await vi.advanceTimersByTimeAsync(4999) })
      expect(mic.stopped).toBe(false)
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(mic.stopped).toBe(true)
      expect(screen.getByLabelText('Mic check playback')).toHaveAttribute('src', 'blob:mic-check')
      expect(screen.getByText(/Mic check ready.*Original mic/)).toBeInTheDocument()
      expect(screen.getByText('Too quiet')).toBeInTheDocument()
      expect(screen.getByText(/move closer to the microphone/i)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start recording' })) })
      expect(revokeUrl).toHaveBeenCalledWith('blob:mic-check')
      expect(screen.queryByLabelText('Mic check playback')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
      URL.createObjectURL = priorCreate
      URL.revokeObjectURL = priorRevoke
    }
  })

  test('the optional preflight reports speaker echo locally and releases its microphone', async () => {
    const mic = new FakeTrack('audio')
    mic.settings.echoCancellation = false
    getUserMedia.mockResolvedValueOnce(new FakeStream([mic]))
    const start = vi.fn()
    const close = vi.fn()
    vi.mocked(prepareSpeakerEchoCheck).mockResolvedValueOnce({ start, result: () => 'echo', close })
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:speaker-check')
    vi.useFakeTimers()
    try {
      renderRecorder()
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check speaker echo' })) })
      expect(start).toHaveBeenCalledOnce()
      expect(screen.getByText(/playing a short test sound/i)).toBeInTheDocument()
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(screen.getByText(/possible speaker echo.*echo cancellation off/i)).toBeInTheDocument()
      expect(mic.stopped).toBe(true)
      expect(close).toHaveBeenCalledOnce()
      expect(api.start).not.toHaveBeenCalled()
      expect(getDisplayMedia).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      create.mockRestore()
    }
  })

  test('mic check records the levelled signal only after opt-in and keeps Original mic direct', async () => {
    const noise = new FakeTrack('audio')
    noise.settings.noiseSuppression = true
    const original = new FakeTrack('audio')
    original.settings.noiseSuppression = false
    getUserMedia.mockResolvedValueOnce(new FakeStream([noise])).mockResolvedValueOnce(new FakeStream([original]))
    vi.stubGlobal('AudioWorkletNode', FakeAudioWorkletNode)
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: () => 'blob:level-check', revokeObjectURL: () => {},
    }))
    vi.useFakeTimers()
    try {
      renderRecorder()
      const toggle = screen.getByRole('checkbox', { name: 'Auto mic level' })
      expect(toggle).not.toBeChecked()
      fireEvent.click(toggle)
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /run five-second mic check/i })) })
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(screen.getByText(/mic check ready.*auto mic level on/i)).toBeInTheDocument()
      expect(worklets).toHaveLength(1)
      expect(mediaSources.get(noise)?.destinations.has(worklets[0])).toBe(true)
      expect(recorders[0]?.stream.getAudioTracks()).not.toContain(noise)
      expect(api.start).not.toHaveBeenCalled()

      fireEvent.change(screen.getByRole('combobox', { name: 'Microphone mode' }), { target: { value: 'original' } })
      expect(screen.queryByRole('checkbox', { name: 'Auto mic level' })).toBeNull()
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /run five-second mic check/i })) })
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(screen.getByText(/mic check ready.*original mic/i)).toBeInTheDocument()
      expect(addWorkletModule).toHaveBeenCalledOnce()
      expect(recorders[1]?.stream.getAudioTracks()).toContain(original)
    } finally {
      vi.useRealTimers()
    }
  })

  test('Strong noise reduction compares two versions of a single local mic check', async () => {
    const mic = new FakeTrack('audio')
    mic.settings.noiseSuppression = true
    getUserMedia.mockResolvedValueOnce(new FakeStream([mic]))
    vi.stubGlobal('AudioWorkletNode', FakeAudioWorkletNode)
    const createObjectURL = vi.fn().mockReturnValueOnce('blob:before').mockReturnValueOnce('blob:after')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }))
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.useFakeTimers()
    try {
      renderRecorder()
      fireEvent.change(screen.getByRole('combobox', { name: 'Microphone mode' }), { target: { value: 'strong-noise-reduction' } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /run five-second mic check/i })) })
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(getUserMedia).toHaveBeenCalledOnce()
      expect(recorders[0]?.mimeType).toBe('audio/webm;codecs=pcm')
      expect(compareStrongNoise).toHaveBeenCalledOnce()
      expect(api.start).not.toHaveBeenCalled()
      expect(screen.getByText(/mic check ready.*strong noise reduction/i)).toBeInTheDocument()
      const audio = screen.getByLabelText('Mic check playback') as HTMLAudioElement
      const compare = within(screen.getByRole('group', { name: 'Compare noise reduction' }))
      expect(audio).toHaveAttribute('src', 'blob:after')
      audio.currentTime = 2
      fireEvent.click(compare.getByRole('button', { name: 'Before' }))
      expect(audio).toHaveAttribute('src', 'blob:before')
      audio.currentTime = 0
      fireEvent.loadedMetadata(audio)
      expect(audio.currentTime).toBe(2)
      expect(compare.getByRole('button', { name: 'Before' })).toHaveAttribute('aria-pressed', 'true')
      fireEvent.change(screen.getByRole('combobox', { name: 'Microphone mode' }), { target: { value: 'original' } })
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:before')
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:after')
    } finally {
      pause.mockRestore()
      vi.useRealTimers()
    }
  })

  test('live mode changes from the pop-out stay on the mic and carry through to a replacement device', async () => {
    const first = new FakeTrack('audio')
    first.settings = { deviceId: 'mic-a', noiseSuppression: true }
    first.constraints = { echoCancellation: true, deviceId: { exact: 'mic-a' } }
    const second = new FakeTrack('audio')
    second.settings = { deviceId: 'mic-b', noiseSuppression: false }
    const tab = new FakeTrack('audio')
    const changeMode = vi.spyOn(first, 'applyConstraints')
    const changeTab = vi.spyOn(tab, 'applyConstraints')
    getUserMedia.mockResolvedValueOnce(new FakeStream([first])).mockResolvedValueOnce(new FakeStream([second]))
    getDisplayMedia.mockResolvedValueOnce(new FakeStream([new FakeTrack('video'), tab]))
    Object.assign(navigator.mediaDevices, { enumerateDevices: async () => [
      { kind: 'audioinput', label: 'Mic A', deviceId: 'mic-a' },
      { kind: 'audioinput', label: 'Mic B', deviceId: 'mic-b' },
    ] })
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const popDoc = frame.contentDocument!
    const popup = { document: popDoc, addEventListener: vi.fn(), close: vi.fn(), focus: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
    try {
      renderRecorder()
      fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
      fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
      await screen.findByRole('button', { name: 'Stop recording' })
      fireEvent.click(screen.getByRole('button', { name: /pop out/i }))
      await waitFor(() => expect(popDoc.querySelector('[data-testid="recorder-pop"]')).not.toBeNull())
      const popView = within(popDoc.body)
      const mode = popView.getByRole('combobox', { name: 'Microphone mode' })
      expect(mode).toHaveValue('noise-reduction')
      fireEvent.change(mode, { target: { value: 'original' } })
      await waitFor(() => expect(mode).toHaveValue('original'))
      expect(changeMode).toHaveBeenCalledWith({
        echoCancellation: true, deviceId: { exact: 'mic-a' }, noiseSuppression: { exact: false },
      })
      expect(screen.getByRole('combobox', { name: 'Microphone mode' })).toHaveValue('original')
      changeMode.mockRejectedValueOnce(new DOMException('Unsupported', 'OverconstrainedError'))
      fireEvent.change(mode, { target: { value: 'noise-reduction' } })
      await popView.findByText('This microphone could not switch modes. Recording continues.')
      expect(mode).toHaveValue('original')
      expect(first.stopped).toBe(false)
      fireEvent.change(popView.getByRole('combobox', { name: 'Recording microphone' }), { target: { value: 'mic-b' } })
      await waitFor(() => expect(first.stopped).toBe(true))
      expect(getUserMedia).toHaveBeenLastCalledWith({
        audio: { echoCancellation: true, noiseSuppression: false, deviceId: { exact: 'mic-b' } },
      })
      expect(mode).toHaveValue('original')
      expect(changeTab).not.toHaveBeenCalled()
      expect(tab.stopped).toBe(false)
      expect(getDisplayMedia).toHaveBeenCalledTimes(1)
      expect(recorders[0]?.state).toBe('recording')
    } finally {
      open.mockRestore()
      frame.remove()
    }
  })

  test('the pop-out levels only the mic and bypasses processing in Original mic', async () => {
    vi.stubGlobal('AudioWorkletNode', FakeAudioWorkletNode)
    const mic = new FakeTrack('audio')
    mic.settings = { deviceId: 'mic-a', noiseSuppression: true }
    const tab = new FakeTrack('audio')
    getUserMedia.mockResolvedValueOnce(new FakeStream([mic]))
    getDisplayMedia.mockResolvedValueOnce(new FakeStream([new FakeTrack('video'), tab]))
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const popDoc = frame.contentDocument!
    const popup = { document: popDoc, addEventListener: vi.fn(), close: vi.fn(), focus: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
    try {
      renderRecorder()
      fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
      fireEvent.click(screen.getByRole('checkbox', { name: /save separate mic and tab tracks/i }))
      fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
      await screen.findByRole('button', { name: 'Stop recording' })
      expect(addWorkletModule).not.toHaveBeenCalled()
      const micNode = mediaSources.get(mic)!
      const tabNode = mediaSources.get(tab)!
      const levelInput = routedNode(routedNode(micNode))
      const bus = routedNode(levelInput)
      expect(Array.from(bus.destinations, node => (node as { stream: FakeStream }).stream)).toEqual([
        recorders[0]?.stream, recorders[1]?.stream,
      ])
      fireEvent.click(screen.getByRole('button', { name: /pop out/i }))
      const pop = within(popDoc.body)
      const toggle = await pop.findByRole('checkbox', { name: 'Auto mic level' })
      const tabConnections = [...tabNode.destinations]
      expect(toggle).not.toBeChecked()
      fireEvent.click(toggle)
      await waitFor(() => expect(toggle).toBeChecked())
      const level = worklets[0]!
      expect(levelInput.destinations.has(bus)).toBe(false)
      expect(levelInput.destinations.has(level)).toBe(true)
      expect(level.destinations.has(bus)).toBe(true)
      expect(screen.getByRole('checkbox', { name: 'Auto mic level' })).toBeChecked()
      fireEvent.click(toggle)
      await waitFor(() => expect(toggle).not.toBeChecked())
      expect(levelInput.destinations.has(bus)).toBe(true)
      fireEvent.click(toggle)
      await waitFor(() => expect(toggle).toBeChecked())
      expect(addWorkletModule).toHaveBeenCalledOnce()

      const mode = pop.getByRole('combobox', { name: 'Microphone mode' })
      fireEvent.change(mode, { target: { value: 'original' } })
      await waitFor(() => expect(mode).toHaveValue('original'))
      expect(pop.queryByRole('checkbox', { name: 'Auto mic level' })).toBeNull()
      expect(levelInput.destinations.has(bus)).toBe(true)
      expect(levelInput.destinations.has(level)).toBe(false)

      fireEvent.change(mode, { target: { value: 'noise-reduction' } })
      expect(await pop.findByRole('checkbox', { name: 'Auto mic level', checked: true })).toBeInTheDocument()
      expect(levelInput.destinations.has(level)).toBe(true)
      act(() => { level.dispatchEvent(new Event('processorerror')) })
      expect(pop.getByText(/auto mic level stopped.*recording continues/i)).toBeInTheDocument()
      expect(pop.getByRole('checkbox', { name: 'Auto mic level' })).not.toBeChecked()
      expect(levelInput.destinations.has(bus)).toBe(true)
      expect(Array.from(tabNode.destinations)).toEqual(tabConnections)
      expect(getUserMedia).toHaveBeenCalledOnce()
      expect(getDisplayMedia).toHaveBeenCalledOnce()
      expect(recorders.slice(0, 3).map(recorder => recorder.state)).toEqual(['recording', 'recording', 'recording'])
    } finally {
      open.mockRestore()
      frame.remove()
    }
  })

  test('the recorder starts with auto mic level when selected during setup', async () => {
    vi.stubGlobal('AudioWorkletNode', FakeAudioWorkletNode)
    const mic = new FakeTrack('audio')
    mic.settings.noiseSuppression = true
    getUserMedia.mockResolvedValueOnce(new FakeStream([mic]))
    renderRecorder()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Auto mic level' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    await screen.findByRole('button', { name: 'Stop recording' })
    expect(screen.getByRole('checkbox', { name: 'Auto mic level' })).toBeChecked()
    expect(routedNode(routedNode(mediaSources.get(mic)!)).destinations.has(worklets[0])).toBe(true)
    expect(recorders[0]?.state).toBe('recording')
  })

  test('switches Strong noise reduction from the pop-out without reacquiring mic or tab audio', async () => {
    vi.stubGlobal('AudioWorkletNode', FakeAudioWorkletNode)
    const mic = new FakeTrack('audio')
    mic.settings.noiseSuppression = true
    const tab = new FakeTrack('audio')
    const constraints = vi.spyOn(mic, 'applyConstraints')
    getUserMedia.mockResolvedValueOnce(new FakeStream([mic]))
    getDisplayMedia.mockResolvedValueOnce(new FakeStream([new FakeTrack('video'), tab]))
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const popDoc = frame.contentDocument!
    const open = vi.spyOn(window, 'open').mockReturnValue({
      document: popDoc, addEventListener: vi.fn(), close: vi.fn(), focus: vi.fn(),
    } as unknown as Window)
    try {
      renderRecorder()
      fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
      fireEvent.click(screen.getByRole('checkbox', { name: /save separate mic and tab tracks/i }))
      fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
      await screen.findByRole('button', { name: 'Stop recording' })
      const input = routedNode(mediaSources.get(mic)!)
      const levelInput = routedNode(input)
      const output = routedNode(levelInput)
      fireEvent.click(screen.getByRole('button', { name: /pop out/i }))
      const pop = within(popDoc.body)
      const mode = await pop.findByRole('combobox', { name: 'Microphone mode' })
      const tabNode = mediaSources.get(tab)!
      const tabConnections = [...tabNode.destinations]
      fireEvent.change(mode, { target: { value: 'strong-noise-reduction' } })
      await waitFor(() => expect(mode).toHaveValue('strong-noise-reduction'))
      const suppression = worklets[0]!
      expect(input.destinations.has(suppression)).toBe(true)
      expect(suppression.destinations.has(levelInput)).toBe(true)
      fireEvent.click(pop.getByRole('checkbox', { name: 'Auto mic level' }))
      await waitFor(() => expect(pop.getByRole('checkbox', { name: 'Auto mic level' })).toBeChecked())
      expect(levelInput.destinations.has(worklets[1])).toBe(true)
      fireEvent.click(pop.getByRole('button', { name: 'Mute mic' }))
      expect(output.gain.value).toBe(0)
      fireEvent.click(pop.getByRole('button', { name: 'Unmute mic' }))
      expect(output.gain.value).toBe(1)

      fireEvent.change(mode, { target: { value: 'noise-reduction' } })
      await waitFor(() => expect(mode).toHaveValue('noise-reduction'))
      expect(input.destinations.has(levelInput)).toBe(true)
      expect(input.destinations.has(suppression)).toBe(false)
      fireEvent.change(mode, { target: { value: 'strong-noise-reduction' } })
      await waitFor(() => expect(mode).toHaveValue('strong-noise-reduction'))
      expect(createStrongNoise).toHaveBeenCalledOnce()
      expect(suppression.port.postMessage).toHaveBeenCalledTimes(2)
      act(() => { suppression.dispatchEvent(new Event('processorerror')) })
      expect(mode).toHaveValue('noise-reduction')
      expect(pop.getByText(/strong noise reduction is unavailable.*still recording/i)).toBeInTheDocument()
      expect(input.destinations.has(levelInput)).toBe(true)
      expect([...tabNode.destinations]).toEqual(tabConnections)
      expect(constraints).not.toHaveBeenCalled()
      expect(getDisplayMedia).toHaveBeenCalledOnce()
      expect(getUserMedia).toHaveBeenCalledOnce()
      expect(recorders.slice(0, 3).map(recorder => recorder.state)).toEqual(['recording', 'recording', 'recording'])
    } finally {
      open.mockRestore()
      frame.remove()
    }
  })

  test.each([true, false])('starts the recorder when Strong noise reduction availability is %s', async available => {
    vi.stubGlobal('AudioWorkletNode', FakeAudioWorkletNode)
    const mic = new FakeTrack('audio')
    mic.settings.noiseSuppression = true
    getUserMedia.mockResolvedValueOnce(new FakeStream([mic]))
    if (!available) vi.mocked(createStrongNoise).mockRejectedValueOnce(new Error('Could not load RNNoise'))
    renderRecorder()
    fireEvent.change(screen.getByRole('combobox', { name: 'Microphone mode' }), { target: { value: 'strong-noise-reduction' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    await screen.findByRole('button', { name: 'Stop recording' })
    expect(screen.getByRole('combobox', { name: 'Microphone mode' })).toHaveValue(
      available ? 'strong-noise-reduction' : 'noise-reduction',
    )
    expect(createStrongNoise).toHaveBeenCalledOnce()
    expect(recorders[0]?.state).toBe('recording')
  })

  test('shows speaker echo in both controls, rechecks, then saves the affected range', async () => {
    class EchoAudioContext extends FakeAudioContext {
      destination = new FakeAudioNode()
      currentTime = 0
    }
    const tap = Object.assign(new FakeAudioNode(), {
      port: { close: vi.fn(), postMessage: vi.fn(), onmessage: null as ((event: { data: EchoWindow }) => void) | null },
    })
    vi.mocked(createEchoTap).mockResolvedValueOnce(tap as unknown as AudioWorkletNode)
    vi.stubGlobal('AudioContext', EchoAudioContext)
    vi.stubGlobal('AudioWorkletNode', FakeAudioWorkletNode)
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const popDoc = frame.contentDocument!
    const open = vi.spyOn(window, 'open').mockReturnValue({
      document: popDoc, addEventListener: vi.fn(), close: vi.fn(), focus: vi.fn(),
    } as unknown as Window)
    const clock = vi.spyOn(Date, 'now')
    try {
      renderRecorder()
      fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
      fireEvent.click(screen.getByRole('checkbox', { name: /save separate mic and tab tracks/i }))
      fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
      clock.mockReturnValue(100_000)
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
      await screen.findByRole('button', { name: 'Check for echo' })
      fireEvent.click(screen.getByRole('button', { name: /pop out/i }))
      const pop = within(popDoc.body)
      await pop.findByRole('button', { name: 'Check for echo' })

      const context = vi.mocked(createEchoTap).mock.calls[0]?.[0] as unknown as EchoAudioContext
      let seed = 21
      const tab = Float32Array.from({ length: 2160 }, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return (seed / 2 ** 31 - 1) * 0.08
      })
      const bleed = Float32Array.from(tab, (_, i) => (tab[i - 214] ?? 0) * 0.38)
      const silent = new Float32Array(tab.length)
      const sample = (endMs: number, mic: Float32Array) => {
        clock.mockReturnValue(100_000 + endMs)
        context.currentTime = endMs / 1000
        tap.port.onmessage?.({ data: { tab, mic, sampleRate: 2400, endTime: context.currentTime } })
      }
      act(() => {
        sample(900, bleed)
        sample(1800, bleed)
        sample(2700, bleed)
      })
      expect(screen.getByText(/possible speaker echo/i)).toBeInTheDocument()
      expect(pop.getByText(/possible speaker echo/i)).toBeInTheDocument()
      fireEvent.click(pop.getByRole('button', { name: 'Check again' }))
      expect(pop.getByText(/checking for speaker echo/i)).toBeInTheDocument()
      expect(tap.port.postMessage).toHaveBeenCalledWith('reset')
      act(() => {
        sample(3600, silent)
        sample(4500, silent)
      })
      expect(pop.getByText('No speaker echo detected.')).toBeInTheDocument()
      expect(screen.getByText('No speaker echo detected.')).toBeInTheDocument()
      expect(getDisplayMedia).toHaveBeenCalledOnce()
      expect(recorders.slice(0, 3).map(recorder => recorder.state)).toEqual(['recording', 'recording', 'recording'])
      clock.mockReturnValue(105_000)
      fireEvent.click(pop.getByRole('button', { name: 'Stop recording' }))
      await waitFor(() => expect(api.finish).toHaveBeenCalledWith('m-1', 1, {
        echoRanges: [{ startMs: 0, endMs: 2700 }],
      }))
      expect(tap.port.close).toHaveBeenCalledOnce()
    } finally {
      clock.mockRestore()
      open.mockRestore()
      frame.remove()
    }
  })

  test('retries the disconnected mic from the pop-out and saves only the mic gap', async () => {
    const headset = new FakeTrack('audio')
    headset.settings = { deviceId: 'usb-headset', noiseSuppression: true }
    const reconnected = new FakeTrack('audio')
    reconnected.settings = { ...headset.settings }
    Object.assign(reconnected, { label: 'USB Headset' })
    const tab = new FakeTrack('audio')
    getDisplayMedia.mockResolvedValueOnce(new FakeStream([new FakeTrack('video'), tab]))
    getUserMedia.mockResolvedValueOnce(new FakeStream([headset]))
      .mockRejectedValueOnce(new DOMException('Disconnected', 'NotFoundError'))
      .mockResolvedValueOnce(new FakeStream([reconnected]))
    const devices = new EventTarget()
    const usb = { kind: 'audioinput', deviceId: 'usb-headset', label: 'USB Headset' }
    const enumerateDevices = vi.fn().mockResolvedValue([usb])
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true, value: Object.assign(devices, { getUserMedia, getDisplayMedia, enumerateDevices }),
    })
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const popDoc = frame.contentDocument!
    const popup = { document: popDoc, addEventListener: vi.fn(), close: vi.fn(), focus: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window)
    const clock = vi.spyOn(Date, 'now')
    try {
      renderRecorder()
      fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
      fireEvent.click(screen.getByRole('checkbox', { name: /save separate mic and tab tracks/i }))
      fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
      clock.mockReturnValue(100_000)
      fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
      await screen.findByRole('button', { name: 'Stop recording' })
      fireEvent.click(screen.getByRole('button', { name: /pop out/i }))
      const pop = within(popDoc.body)
      await pop.findByRole('option', { name: 'USB Headset' })

      clock.mockReturnValue(104_000)
      enumerateDevices.mockResolvedValue([])
      await act(async () => {
        headset.stop()
        headset.settings = {}
        headset.listeners.ended?.forEach(handler => handler())
        devices.dispatchEvent(new Event('devicechange'))
      })
      expect(pop.getByText(/microphone disconnected at 0:04.*tab audio is still recording/i)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Reconnect mic' })).toBeInTheDocument()
      expect(pop.queryByRole('option', { name: 'USB Headset' })).toBeNull()
      fireEvent.click(pop.getByRole('button', { name: 'Reconnect mic' }))
      expect(await pop.findByText(/no microphone was found.*choose another/i)).toBeInTheDocument()

      enumerateDevices.mockResolvedValue([usb])
      await act(async () => { devices.dispatchEvent(new Event('devicechange')) })
      expect(pop.getByRole('option', { name: 'USB Headset' })).toBeInTheDocument()
      clock.mockReturnValue(107_000)
      fireEvent.click(pop.getByRole('button', { name: 'Reconnect mic' }))
      expect(await pop.findByText('Microphone reconnected · USB Headset')).toBeInTheDocument()
      expect(getUserMedia).toHaveBeenLastCalledWith({
        audio: { noiseSuppression: true, echoCancellation: true, deviceId: { exact: 'usb-headset' } },
      })
      expect(pop.queryByRole('button', { name: 'Reconnect mic' })).toBeNull()
      expect(getDisplayMedia).toHaveBeenCalledOnce()
      expect(tab.stopped).toBe(false)
      expect(recorders.slice(0, 3).map(recorder => recorder.state)).toEqual(['recording', 'recording', 'recording'])

      clock.mockReturnValue(110_000)
      fireEvent.click(pop.getByRole('button', { name: 'Stop recording' }))
      await waitFor(() => expect(api.finish).toHaveBeenCalledWith('m-1', 1, {
        micAudioGaps: [{ startMs: 4000, endMs: 7000 }],
      }))
    } finally {
      clock.mockRestore()
      open.mockRestore()
      frame.remove()
    }
  })

  test('restores the previous mic mode after a failed reopen while the tab keeps recording', async () => {
    const original = new FakeTrack('audio')
    original.settings = { deviceId: 'mic-a', noiseSuppression: true }
    Object.assign(original, { getCapabilities: () => ({ noiseSuppression: [true, false] }) })
    vi.spyOn(original, 'applyConstraints').mockRejectedValueOnce(new DOMException('Unavailable', 'OverconstrainedError'))
    const restored = new FakeTrack('audio')
    restored.settings = { deviceId: 'mic-a', noiseSuppression: true }
    const tab = new FakeTrack('audio')
    getDisplayMedia.mockResolvedValueOnce(new FakeStream([new FakeTrack('video'), tab]))
    getUserMedia
      .mockResolvedValueOnce(new FakeStream([original]))
      .mockRejectedValueOnce(new DOMException('Unavailable', 'NotReadableError'))
      .mockResolvedValueOnce(new FakeStream([restored]))
    renderRecorder()
    fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }))
    await screen.findByRole('button', { name: 'Stop recording' })
    const mode = screen.getByRole('combobox', { name: 'Microphone mode' })
    fireEvent.change(mode, { target: { value: 'original' } })
    expect(await screen.findByText('This microphone could not switch modes. Recording continues.')).toBeInTheDocument()
    expect(getUserMedia).toHaveBeenNthCalledWith(2, {
      audio: { noiseSuppression: false, echoCancellation: true, deviceId: { exact: 'mic-a' } },
    })
    expect(getUserMedia).toHaveBeenNthCalledWith(3, {
      audio: { noiseSuppression: true, echoCancellation: true, deviceId: { exact: 'mic-a' } },
    })
    expect(mode).toHaveValue('noise-reduction')
    expect(original.stopped).toBe(true)
    expect(restored.stopped).toBe(false)
    expect(tab.stopped).toBe(false)
    expect(getDisplayMedia).toHaveBeenCalledTimes(1)
    expect(recorders[0]?.state).toBe('recording')
  })

  test('a blocked share explains itself and makes no meeting', async () => {
    getDisplayMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
    renderRecorder()
    fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/cancelled or blocked/)
    expect(api.start).not.toHaveBeenCalled()
  })

  test('a share with no sound and no microphone is refused', async () => {
    getDisplayMedia.mockResolvedValueOnce(new FakeStream([new FakeTrack('video')]))
    renderRecorder()
    fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /also record my microphone/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/No sound was shared/)
    expect(api.start).not.toHaveBeenCalled()
  })

  test('a tab shared without its sound is refused even with the microphone on', async () => {
    getDisplayMedia.mockResolvedValueOnce(new FakeStream([new FakeTrack('video')]))
    renderRecorder()
    fireEvent.click(screen.getByRole('radio', { name: /browser tab/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/only your microphone would be heard/)
    expect(api.start).not.toHaveBeenCalled()
  })
})

describe('RecordingStatus', () => {
  test('nothing for a finished or non-recorded meeting', () => {
    const { container, rerender } = render(<RecordingStatus meetingId="m" recordingJob={null} onRefresh={() => {}} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<RecordingStatus meetingId="m" recordingJob={{ status: 'done' }} onRefresh={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  test('refreshes the page while the transcript is written', () => {
    vi.useFakeTimers()
    const onRefresh = vi.fn()
    render(<RecordingStatus meetingId="m" recordingJob={{ status: 'transcribing', updatedAt: new Date().toISOString() }} onRefresh={onRefresh} />)
    expect(screen.getByRole('progressbar', { name: 'Minutes progress' })).toBeInTheDocument()
    expect(screen.getByText('Recording stopped · writing the minutes')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(10_000))
    expect(onRefresh).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  test('a failure shows its reason and retries', async () => {
    api.retry.mockResolvedValue({ status: 'transcribing' })
    const onRefresh = vi.fn()
    render(<RecordingStatus meetingId="m" recordingJob={{ status: 'failed', error: 'No speech was heard.' }} onRefresh={onRefresh} />)
    expect(screen.getByRole('status')).toHaveTextContent('No speech was heard.')
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    await waitFor(() => expect(onRefresh).toHaveBeenCalled())
    expect(api.retry).toHaveBeenCalledWith('m')
  })

  test('a missing summary can be written again from the transcript', async () => {
    meetings.reprocess.mockResolvedValue({ success: true })
    const onRefresh = vi.fn()
    const job = { status: 'done', summaryError: 'Summary generation failed: bad JSON' }
    const { rerender, container } = render(<RecordingStatus meetingId="m" recordingJob={job} onRefresh={onRefresh} />)
    fireEvent.click(screen.getByRole('button', { name: /write the summary/i }))
    await waitFor(() => expect(meetings.reprocess).toHaveBeenCalledWith('m'))
    await waitFor(() => expect(onRefresh).toHaveBeenCalled())
    rerender(<RecordingStatus meetingId="m" recordingJob={job} onRefresh={onRefresh} hasSummary />)
    expect(container).toBeEmptyDOMElement()
  })

  test('a transcript import exposes a failed retry and can recover', async () => {
    meetings.reprocess.mockRejectedValueOnce(new Error('Request failed')).mockResolvedValueOnce({ success: true })
    const onRefresh = vi.fn()
    render(<RecordingStatus meetingId="import" recordingJob={null} hasTranscript onRefresh={onRefresh} />)
    const retry = screen.getByRole('button', { name: /write the summary/i })
    fireEvent.click(retry)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(onRefresh).not.toHaveBeenCalled()
    fireEvent.click(retry)
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('an unstopped recording offers to transcribe the saved audio', async () => {
    api.salvage.mockResolvedValue({ status: 'transcribing' })
    const onRefresh = vi.fn()
    render(<RecordingStatus meetingId="m" recordingJob={{ status: 'recording' }} onRefresh={onRefresh} />)
    fireEvent.click(screen.getByRole('button', { name: /transcribe the saved audio/i }))
    await waitFor(() => expect(api.salvage).toHaveBeenCalledWith('m'))
  })
})

describe('one call, one meeting (recording beside the bot)', () => {
  const BOT = { sessionId: 's-1', meetingId: 'bot-m', title: 'Weekly sync', platform: 'meet', phase: 'live', joinAt: null }

  test('says the bot has this call and records into its meeting by default', async () => {
    api.botCheck.mockResolvedValue({ bot: BOT })
    api.start.mockResolvedValue({ meetingId: 'bot-m' })
    renderRecorder()
    expect(await screen.findByText('Your bot is in a call now')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /same call/i })).toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    await screen.findByRole('button', { name: /stop recording/i })
    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ botSessionId: 's-1' }))
    expect(api.start.mock.calls[0]?.[0]?.separate).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: /stop recording/i }))
    expect(await screen.findByText(/saved with the bot’s meeting/i)).toBeInTheDocument()
  })

  test('"a different meeting" records separately', async () => {
    api.botCheck.mockResolvedValue({ bot: BOT })
    renderRecorder()
    fireEvent.click(await screen.findByRole('radio', { name: /a different meeting/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    await screen.findByRole('button', { name: /stop recording/i })
    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ separate: true }))
  })

  test('a bot that joined after the page loaded is caught on start, and the choice appears', async () => {
    api.start.mockRejectedValueOnce({
      message: 'Request failed',
      originalError: { response: { data: { error: 'The bot is already in this call.', code: 'bot_in_call', bot: BOT } } },
    })
    renderRecorder()
    fireEvent.click(screen.getByRole('checkbox', { name: /knows it is being recorded/i }))
    fireEvent.click(screen.getByRole('button', { name: /start recording/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/your bot is in a call now/i)
    expect(screen.getByRole('radio', { name: /same call/i })).toBeChecked()
  })
})

describe('RecordingStatus beside the bot', () => {
  test('a backup recording says the bot is writing and can be used instead', async () => {
    api.retry.mockResolvedValue({ status: 'transcribing' })
    const onRefresh = vi.fn()
    render(<RecordingStatus meetingId="m" recordingJob={{ status: 'backup', botSessionId: 's-1' }} onRefresh={onRefresh} />)
    expect(screen.getByRole('status')).toHaveTextContent(/bot was in this call/i)
    fireEvent.click(screen.getByRole('button', { name: /use my recording instead/i }))
    await waitFor(() => expect(api.retry).toHaveBeenCalledWith('m'))
  })

  test('the bot\'s run shows the same loader with its own words', () => {
    render(<RecordingStatus meetingId="m" recordingJob={{ status: 'transcribing', source: 'bot', stage: 'summary', updatedAt: new Date().toISOString() }} onRefresh={() => {}} />)
    expect(screen.getByText('The bot left · writing the minutes')).toBeInTheDocument()
  })

  test('toRecordingJob reads backup and the source', () => {
    expect(toRecordingJob({ status: 'backup', source: 'bot' })).toMatchObject({ status: 'backup', source: 'bot' })
    expect(toRecordingJob({ status: 'done' })?.source).toBeNull()
  })
})
