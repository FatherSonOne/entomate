import { describe, expect, test } from 'vitest'
import { isPhonePage, meetingLinkFrom } from '../services/meetingLink'

describe('meetingLinkFrom', () => {
  test('finds the video link in a whole Google Meet invite', () => {
    expect(meetingLinkFrom(`To join the video meeting, click this link: https://meet.google.com/abc-defg-hij
Otherwise, to join by phone, dial +1 505-555-0100 and enter this PIN: 123 456 789#
To view more phone numbers, click this link: https://tel.meet/abc-defg-hij?hs=5`)).toBe('https://meet.google.com/abc-defg-hij')
  })
  test('turns the phone page of a Meet call into its video link', () => {
    expect(meetingLinkFrom('https://tel.meet/abc-defg-hij?hs=5')).toBe('https://meet.google.com/abc-defg-hij')
  })
  test('keeps passcodes and drops the punctuation around a link', () => {
    expect(meetingLinkFrom('Zoom (https://us06web.zoom.us/j/123456789?pwd=a.B1&amp;from=x).')).toBe('https://us06web.zoom.us/j/123456789?pwd=a.B1&from=x')
    expect(meetingLinkFrom('<https://teams.microsoft.com/meet/123?p=xyz>')).toBe('https://teams.microsoft.com/meet/123?p=xyz')
  })
  test('leaves anything else alone', () => {
    expect(meetingLinkFrom('https://calls.example.com/room')).toBeNull()
    expect(meetingLinkFrom('')).toBeNull()
  })
  test('knows pages that only list phone numbers', () => {
    expect(isPhonePage('https://us06web.zoom.us/u/kabc')).toBe(true)
    expect(isPhonePage('https://dialin.teams.microsoft.com/x?id=1')).toBe(true)
    expect(isPhonePage('https://us06web.zoom.us/j/123')).toBe(false)
  })
})
