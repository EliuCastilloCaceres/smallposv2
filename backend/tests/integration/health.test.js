// tests/integration/health.test.js
// GET /api/health contra la base de pruebas (spec 20, T1).
const request = require('supertest');
const app     = require('../../app');

describe('GET /api/health', () => {
  it('responds 200 without a session, with the database up and the dev release', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'ok', release: 'dev' });
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
