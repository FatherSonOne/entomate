import { beforeEach, expect, test, vi } from 'vitest'

const auth = vi.hoisted(() => ({ getSession: vi.fn(), refreshSession: vi.fn() }))
vi.mock('../services/supabaseClient', () => ({ supabase: { auth } }))
vi.mock('../services/errorTracking', () => ({ reportError: vi.fn(), captureError: vi.fn() }))

import api from '../services/api'

const session = (token) => ({ data: { session: { access_token: token } } })
let seen
/** Answers each request with the next status (the last one repeats). */
const answer = (...statuses) => {
  seen = []
  api.defaults.adapter = async (config) => {
    seen.push(config.headers.Authorization)
    const status = statuses.length > 1 ? statuses.shift() : statuses[0]
    const response = { status, data: { ok: true }, headers: {}, config }
    if (status < 400) return response
    throw Object.assign(new Error(`HTTP ${status}`), { config, response })
  }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 })
  auth.getSession.mockReset().mockResolvedValue(session('old'))
  auth.refreshSession.mockReset().mockImplementation(async () => {
    auth.getSession.mockResolvedValue(session('new'))
    return session('new')
  })
})

test('a create that hits a server error is sent once, so it cannot be made twice', async () => {
  answer(502)
  await expect(api.post('/tasks', { title: 'x' })).rejects.toMatchObject({ status: 502 })
  expect(seen).toHaveLength(1)
})

test('reads, and posts marked safe to repeat, are still tried again', async () => {
  answer(502, 200)
  await api.get('/tasks')
  expect(seen).toHaveLength(2)
  answer(502, 200)
  await api.post('/search', { q: 'x' }, { safeToRepeat: true })
  expect(seen).toHaveLength(2)
})

test('an expired token is refreshed once for all the calls that hit it', async () => {
  answer(401, 401, 200)
  await Promise.all([api.get('/a'), api.get('/b')])
  expect(auth.refreshSession).toHaveBeenCalledTimes(1)
  expect(seen).toEqual(['Bearer old', 'Bearer old', 'Bearer new', 'Bearer new'])
})

test('a session that is really over says so in words', async () => {
  auth.refreshSession.mockResolvedValue({ data: { session: null } })
  answer(401)
  await expect(api.get('/c')).rejects.toThrow('Your session has expired. Please log in again.')
  expect(seen).toHaveLength(1)
})
