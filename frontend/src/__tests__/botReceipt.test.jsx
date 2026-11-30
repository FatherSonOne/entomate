import React from 'react'
import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('../services/api', () => ({
  botsApi: {
    receipt: vi.fn(() => Promise.resolve({ receipt: {
      sessionId: 's-1', verdict: 'The bot reached the Google Meet lobby and waited 40 min, but nobody admitted it.',
      why: 'Nobody admitted it from the lobby before the wait ran out.',
      steps: [
        { key: 'sent', label: 'Sent from Entomate', at: '2026-11-30T14:00:14Z' },
        { key: 'lobby', label: 'Waited in the Google Meet lobby', at: '2026-11-30T14:00:45Z' },
        { key: 'admitted', label: 'Admitted to the meeting', at: null },
      ],
      source: 'Recall status history and our log', recallUnreachable: false, text: 'receipt',
    } })),
  },
}))

import BotReceipt from '../components/bot/BotReceipt'

describe('BotReceipt', () => {
  test('shows the verdict, the reason, and which steps happened', async () => {
    render(<BotReceipt sessionId="s-1" onClose={() => {}} />)
    expect(await screen.findByText(/nobody admitted it\./)).toBeTruthy()
    expect(screen.getByText(/Why it left: Nobody admitted it from the lobby/)).toBeTruthy()
    expect(screen.getByText('Admitted to the meeting').closest('li').className).toMatch(/is-missing/)
    expect(screen.getByText('Waited in the Google Meet lobby').closest('li').className).toMatch(/is-done/)
    expect(screen.getByRole('button', { name: /Copy receipt/ })).toBeTruthy()
  })
})
