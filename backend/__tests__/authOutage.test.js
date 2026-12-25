const mockGetUser = jest.fn();
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser: (...a) => mockGetUser(...a) } }) }));
jest.mock('../utils/log', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
const express = require('express');
const request = require('supertest');
const { authenticate } = require('../middleware/auth');

const app = express();
app.get('/x', authenticate, (req, res) => res.json({ ok: true }));
const call = () => request(app).get('/x').set('Authorization', 'Bearer t');

test('a bad token is 401; a sign-in service that does not answer is 503', async () => {
  mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: { name: 'AuthApiError', status: 403 } });
  expect((await call()).status).toBe(401);
  mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: { name: 'AuthRetryableFetchError', status: 0 } });
  expect((await call()).status).toBe(503);
  mockGetUser.mockRejectedValueOnce(new TypeError('fetch failed'));
  expect((await call()).status).toBe(503);
  mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'u' } }, error: null });
  expect((await call()).status).toBe(200);
});
