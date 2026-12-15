import { describe, it, expect } from 'vitest'
import { launchError } from '../components/bot/SendBotForm.jsx'
const e = (status, data, extra = {}) => Object.assign(new Error(data?.error || 'x'), { status, response: { status, data }, ...extra })
describe('launchError', () => {
  it('shows the calendar_room reason', () => {
    expect(launchError(e(409, { error: 'calendar_room', message: 'Your calendar already sends a bot.' }))).toBe('Your calendar already sends a bot.')
  })
  it('shows bot_already_sent', () => {
    expect(launchError(e(409, { error: 'bot_already_sent', message: 'A bot is already on its way.' }))).toBe('A bot is already on its way.')
  })
  it('explains too little time', () => {
    expect(launchError(e(400, { error: 'Bot launch failed', message: 'There is too little time to reserve this bot.' }))).toMatch(/Join now/)
  })
  it('network', () => {
    expect(launchError(Object.assign(new Error('x'), { isNetworkError: true }))).toMatch(/reach the server/)
  })
})
