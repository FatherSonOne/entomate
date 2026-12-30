/**
 * Send an audio file to be a meeting's recording. The file goes in 4 MB parts, so a large
 * file survives a weak connection: only the part that failed is sent again.
 */
import cache from './apiCache'
import { recordingsApi } from './api'

export const AUDIO_FILE_ACCEPT = 'audio/*,.mp3,.m4a,.wav,.ogg,.webm'
export const PART_BYTES = 4 * 1024 * 1024
export const MAX_AUDIO_FILE_BYTES = 100 * PART_BYTES
const TRIES = 3

export interface AudioFileRequest {
  file: File
  /** Replace this meeting's audio; a new meeting when left out. */
  meetingId?: string
  title?: string
  recordedAt?: string
  signal?: AbortSignal
  /** 0 to 1. */
  onProgress?: (done: number) => void
}

function messageOf(err: unknown): string {
  const body = (err as { response?: { data?: { error?: unknown } } } | null)?.response?.data?.error
  if (typeof body === 'string' && body) return body
  return 'The file could not be sent. Check your connection and try again.'
}

function statusOf(err: unknown): number | undefined {
  return (err as { response?: { status?: number } } | null)?.response?.status
}

async function sendPart(meetingId: string, part: number, blob: Blob, signal?: AbortSignal): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await recordingsApi.uploadFilePart(meetingId, part, blob, signal)
      return
    } catch (err) {
      const status = statusOf(err)
      const refused = status !== undefined && status < 500 && status !== 408 && status !== 429
      if (signal?.aborted || refused || attempt === TRIES) throw err
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
    }
  }
}

/** Returns the meeting's id once the server has the whole file and has started writing. */
export async function sendAudioFile({ file, meetingId, title, recordedAt, signal, onProgress }: AudioFileRequest): Promise<string> {
  let id = meetingId
  try {
    if (!id) {
      const started = await recordingsApi.startImport({ title, recordedAt, consentAcknowledged: true }) as unknown as { meetingId: string }
      id = started.meetingId
    }
    const parts = Math.ceil(file.size / PART_BYTES)
    for (let part = 0; part < parts; part += 1) {
      signal?.throwIfAborted()
      await sendPart(id, part, file.slice(part * PART_BYTES, (part + 1) * PART_BYTES), signal)
      onProgress?.((part + 1) / parts)
    }
    await recordingsApi.finishImport(id, parts)
    cache.invalidate('/meetings')
    cache.invalidate(`/meetings/${id}`)
    return id
  } catch (err) {
    // A new meeting with no audio is of no use to anyone.
    if (!meetingId && id) await recordingsApi.discard(id).catch(() => undefined)
    throw new Error(messageOf(err))
  }
}
