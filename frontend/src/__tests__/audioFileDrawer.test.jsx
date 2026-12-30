import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('../services/api', () => ({
  recordingsApi: { startImport: vi.fn(), uploadFilePart: vi.fn(), finishImport: vi.fn(), discard: vi.fn() },
}))
import { recordingsApi } from '../services/api'
import { PART_BYTES } from '../services/audioFileImport'
import AudioFileDrawer from '../components/meetings/AudioFileDrawer'

const audio = (bytes, name = 'call.mp3') => new File([new Uint8Array(bytes)], name, { type: 'audio/mpeg' })
const pick = (file) => fireEvent.change(screen.getByLabelText(/Audio file/), { target: { files: [file] } })

beforeEach(() => {
  vi.clearAllMocks()
  recordingsApi.startImport.mockResolvedValue({ meetingId: 'new-1' })
  recordingsApi.uploadFilePart.mockResolvedValue(undefined)
  recordingsApi.finishImport.mockResolvedValue({ status: 'transcribing' })
  recordingsApi.discard.mockResolvedValue(undefined)
})

describe('AudioFileDrawer', () => {
  it('replaces a meeting’s audio, sending the file in parts', async () => {
    const onSent = vi.fn()
    render(<AudioFileDrawer open onClose={() => {}} meetingId="m-1" onSent={onSent} />)
    expect(screen.queryByLabelText('Meeting name')).toBeNull()
    pick(audio(PART_BYTES + 10))
    fireEvent.click(screen.getByRole('button', { name: 'Replace audio' }))
    await waitFor(() => expect(onSent).toHaveBeenCalledWith('m-1'))
    expect(recordingsApi.startImport).not.toHaveBeenCalled()
    expect(recordingsApi.uploadFilePart.mock.calls.map(([id, part, blob]) => [id, part, blob.size])).toEqual([['m-1', 0, PART_BYTES], ['m-1', 1, 10]])
    expect(recordingsApi.finishImport).toHaveBeenCalledWith('m-1', 2)
  })

  it('adds a new meeting only after consent, named after the file', async () => {
    const onSent = vi.fn()
    render(<AudioFileDrawer open onClose={() => {}} onSent={onSent} />)
    pick(audio(10, 'Rewards Demo.mp3'))
    expect(screen.getByLabelText('Meeting name').value).toBe('Rewards Demo')
    const add = screen.getByRole('button', { name: 'Add meeting' })
    expect(add.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText(/Everyone in the meeting/))
    fireEvent.click(add)
    await waitFor(() => expect(onSent).toHaveBeenCalledWith('new-1'))
    expect(recordingsApi.startImport.mock.calls[0][0]).toMatchObject({ title: 'Rewards Demo', consentAcknowledged: true })
  })

  it('shows why the server refused, and leaves no empty meeting behind', async () => {
    recordingsApi.uploadFilePart.mockRejectedValue({ response: { status: 409, data: { error: 'This meeting is still being recorded or written up.' } } })
    const onSent = vi.fn()
    render(<AudioFileDrawer open onClose={() => {}} onSent={onSent} />)
    pick(audio(10))
    fireEvent.click(screen.getByLabelText(/Everyone in the meeting/))
    fireEvent.click(screen.getByRole('button', { name: 'Add meeting' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/still being recorded/)
    expect(recordingsApi.uploadFilePart).toHaveBeenCalledTimes(1)
    expect(recordingsApi.discard).toHaveBeenCalledWith('new-1')
    expect(onSent).not.toHaveBeenCalled()
  })
})
