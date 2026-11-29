import { useCallback, useEffect, useRef, useState } from 'react'
import { captureErrorMessage } from '../../services/meetingRecorderService'
import { captureMicCheck, measureMicCheck, type MicCheckLevel, type MicMode } from '../../services/recordingMicrophone'
import { compareStrongNoise } from '../../services/strongNoisePreview'
import type { SpeakerEchoResult } from '../../services/recordingEcho'

interface MicCheckPlayback {
  url: string
  afterUrl?: string
  label: string
  mode: MicMode | null
  level: MicCheckLevel | null
  levelStatus: 'on' | 'unavailable' | null
  notice?: string
  echo?: SpeakerEchoResult
  echoCancellation?: string
}

export function useMicCheck(mode: MicMode, deviceId: string | undefined, enabled: boolean, autoMicLevel: boolean) {
  const [playback, setPlayback] = useState<MicCheckPlayback | null>(null)
  const [running, setRunning] = useState(false)
  const [checkingSpeakers, setCheckingSpeakers] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)

  const clear = useCallback(() => {
    request.current?.abort()
    request.current = null
    setRunning(false)
    setCheckingSpeakers(false)
    setPlayback(null)
    setError('')
  }, [])
  useEffect(() => { clear() }, [mode, deviceId, enabled, autoMicLevel, clear])
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (playback) return () => {
      URL.revokeObjectURL(playback.url)
      if (playback.afterUrl) URL.revokeObjectURL(playback.afterUrl)
    }
  }, [playback])

  const start = async (speakerEcho = false) => {
    if (!enabled || request.current) return
    const controller = new AbortController()
    request.current = controller
    setRunning(true)
    setCheckingSpeakers(speakerEcho)
    setPlayback(null)
    setError('')
    try {
      const compare = mode === 'strong-noise-reduction'
      const raw = await captureMicCheck(mode, deviceId, controller.signal, autoMicLevel && !compare, speakerEcho)
      if (controller.signal.aborted) return
      let before = raw.sample
      let after: Blob | undefined
      let notice: string | undefined
      if (compare) {
        try {
          if (raw.mode !== 'noise-reduction') throw new Error('The microphone mode could not be confirmed.')
          const comparison = await compareStrongNoise(raw.sample, autoMicLevel, controller.signal)
          before = comparison.before
          after = comparison.after
        } catch {
          notice = 'Strong noise reduction could not be previewed. You can still play the microphone sample.'
        }
      }
      if (controller.signal.aborted) return
      const level = speakerEcho ? null : await measureMicCheck(after ?? before)
      if (!controller.signal.aborted) setPlayback({
        url: URL.createObjectURL(before),
        afterUrl: after ? URL.createObjectURL(after) : undefined,
        label: raw.label,
        mode: after ? mode : raw.mode,
        level,
        levelStatus: after && autoMicLevel ? 'on' : raw.levelStatus,
        notice,
        echo: raw.echo,
        echoCancellation: raw.echoCancellation,
      })
    } catch (err) {
      if (!controller.signal.aborted) setError(captureErrorMessage(err, 'mic'))
    } finally {
      if (request.current === controller) {
        request.current = null
        setRunning(false)
        setCheckingSpeakers(false)
      }
    }
  }
  return { playback, running, checkingSpeakers, error, start, clear, pending: () => request.current !== null }
}
