import React from 'react'
import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const setName = vi.fn(() => Promise.resolve({ name: 'Frankie’s notetaker', defaultName: 'Meet Mate' }))
vi.mock('../services/api', () => ({
  botsApi: {
    getName: vi.fn(() => Promise.resolve({ name: 'Meet Mate', defaultName: 'Meet Mate' })),
    setName: (...a) => setName(...a),
    stats: vi.fn(() => Promise.resolve({ stats: { sent: 6, gotIn: 3, missed: 3, rate: 50, medianLobbyMs: 120000, lobbyWaits: 2,
      reasons: [{ reason: 'Nobody admitted the bot from the lobby within 40 minutes.', count: 2 }] } })),
  },
}))

import BotNameSetting from '../components/bot/BotNameSetting'
import BotTrackRecord from '../components/bot/BotTrackRecord'
import { AskHostKey } from '../components/bot/BotDisplays'

describe('bot name setting', () => {
  test('saves a new name and says new bots use it', async () => {
    render(<BotNameSetting orgId="o1" />)
    const input = await screen.findByPlaceholderText('Meet Mate')
    fireEvent.change(input, { target: { value: '  Frankie’s notetaker ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByText('Saved. New bots join as “Frankie’s notetaker”.')).toBeTruthy()
    expect(setName).toHaveBeenCalledWith('o1', 'Frankie’s notetaker')
  })
})

describe('track record', () => {
  test('shows the admission rate, lobby wait and why bots missed', async () => {
    render(<BotTrackRecord orgId="o1" />)
    expect(await screen.findByText('50%')).toBeTruthy()
    expect(screen.getByText('3 of 6 bots, 3 missed')).toBeTruthy()
    expect(screen.getByText('2 min')).toBeTruthy()
    expect(screen.getByText(/Nobody admitted the bot from the lobby/)).toBeTruthy()
  })
})

describe('ask the host', () => {
  test('copies the message when there is no share sheet', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.assign(navigator, { clipboard: { writeText } })
    render(<AskHostKey view={{ title: 'Partner sync', botName: 'Meet Mate' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ask the host to admit it' }))
    expect(await screen.findByText(/Copied/)).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('"Meet Mate" is waiting in the lobby of Partner sync'))
  })
})
