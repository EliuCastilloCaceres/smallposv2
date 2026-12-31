// tests/unit/services/healthService.test.js
// Estado de la API sin base real (spec 20, T1): el commit que se lee del
// archivo del despliegue y la respuesta cuando la base no responde.
const fs      = require('fs');
const os      = require('os');
const path    = require('path');
const request = require('supertest');

jest.mock('../../../src/config/db', () => ({ query: jest.fn() }));

const db  = require('../../../src/config/db');
const app = require('../../../app');
const { readRelease } = require('../../../src/services/healthService');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smallposv2-release-'));
afterAll(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

const releaseFile = (content) => {
  const file = path.join(tmpDir, `RELEASE-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(file, content);
  return file;
};

describe('readRelease', () => {
  it('reads the first line of the file, trimmed', () => {
    expect(readRelease(releaseFile('28ba343\n'))).toBe('28ba343');
    expect(readRelease(releaseFile('  41094e2  \r\nsecond line\r\n'))).toBe('41094e2');
  });

  it('answers dev when the file is missing or empty', () => {
    expect(readRelease(path.join(tmpDir, 'missing'))).toBe('dev');
    expect(readRelease(releaseFile(''))).toBe('dev');
    expect(readRelease(releaseFile('\n\n'))).toBe('dev');
  });

  it('cuts it to 64 characters', () => {
    expect(readRelease(releaseFile('a'.repeat(100)))).toBe('a'.repeat(64));
  });
});

describe('GET /api/health without a database', () => {
  beforeEach(() => db.query.mockReset());

  it('responds 503 when the database does not answer, without its error', async () => {
    db.query.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:3306'));

    const res = await request(app).get('/api/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'error', db: 'error', release: 'dev' });
    expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED|3306/);
  });

  it('responds 200 when it answers', async () => {
    db.query.mockResolvedValue([[{ 1: 1 }]]);

    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(db.query).toHaveBeenCalledWith('SELECT 1');
  });
});

describe('release of the running code', () => {
  it('keeps the commit read at start even if the file changes later', async () => {
    let content = 'abc1234\n';
    let service;
    jest.isolateModules(() => {
      jest.doMock('fs', () => ({ ...jest.requireActual('fs'), readFileSync: jest.fn(() => content) }));
      service = require('../../../src/services/healthService');
    });
    db.query.mockResolvedValue([[{ 1: 1 }]]);

    content = 'def5678\n';

    await expect(service.getHealth()).resolves.toEqual({ status: 'ok', db: 'ok', release: 'abc1234' });
    jest.dontMock('fs');
  });
});
