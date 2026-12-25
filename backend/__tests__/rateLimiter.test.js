/** Audit finding 4: limiters have separate counters and do not double count. */
const express = require('express');
const request = require('supertest');

function freshLimiters() {
  jest.resetModules();
  return require('../middleware/rateLimiter');
}

test('ordinary API calls do not use up the AI allowance', async () => {
  const { apiLimiter, aiLimiter } = freshLimiters();
  const app = express();
  app.use(apiLimiter);
  app.get('/page', (req, res) => res.json({ ok: true }));
  app.post('/ai', aiLimiter, (req, res) => res.json({ ok: true }));
  for (let i = 0; i < 15; i++) await request(app).get('/page').expect(200);
  await request(app).post('/ai').expect(200);
});

test('a limiter applied twice counts a request once', async () => {
  const { rateLimiter } = freshLimiters();
  const lim = rateLimiter({ max: 3 });
  const app = express();
  app.use(lim);
  app.get('/x', lim, (req, res) => res.json({ ok: true }));
  for (let i = 0; i < 3; i++) await request(app).get('/x').expect(200);
  const res = await request(app).get('/x');
  expect(res.status).toBe(429);
  expect(res.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
});

test('signed-in users are counted separately', async () => {
  const { rateLimiter } = freshLimiters();
  const lim = rateLimiter({ max: 1 });
  const app = express();
  app.use((req, _res, next) => { req.user = { id: req.headers['x-user'] }; next(); });
  app.get('/x', lim, (req, res) => res.json({ ok: true }));
  await request(app).get('/x').set('x-user', 'a').expect(200);
  await request(app).get('/x').set('x-user', 'b').expect(200);
  await request(app).get('/x').set('x-user', 'a').expect(429);
});

test('one busy person does not block a colleague at the same address, and Recall is never limited', async () => {
  const { floodLimiter, apiLimiter } = freshLimiters();
  const app = express();
  app.use('/api', floodLimiter);
  app.use((req, _res, next) => { req.user = { id: req.headers['x-user'] || 'anonymous' }; next(); });
  app.use('/api', apiLimiter);
  app.all(/.*/, (req, res) => res.json({ ok: true }));
  const hit = (path, user) => { const r = request(app)[path.includes('realtime') ? 'post' : 'get'](path); return user ? r.set('x-user', user) : r; };
  const many = async (n, ...args) => { const codes = []; for (let i = 0; i < n; i++) codes.push((await hit(...args)).status); return codes; };
  expect(new Set(await many(300, '/api/x', 'alice'))).toEqual(new Set([200]));
  expect((await hit('/api/x', 'alice')).status).toBe(429);
  expect((await hit('/api/x', 'bob')).status).toBe(200);
  await many(100, '/api/x');
  expect((await hit('/api/x')).status).toBe(429);
  expect((await hit('/api/admin/bots/realtime/s1?token=t')).status).toBe(200);
});
