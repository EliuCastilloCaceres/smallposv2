// tests/unit/deploy/webBuild.test.js
// El frontend se compila con los valores de producción, no con los del
// frontend/.env de la PC (spec 20, requisito 4).
const fs   = require('fs');
const path = require('path');
const { PRODUCTION_ENV, buildWeb } = require('../../../../deploy/lib/webBuild');

const FRONTEND = path.join(__dirname, '../../../../frontend');

const build = (ok = true) => {
  const calls = [];
  buildWeb('C:/repo/frontend', 'C:/salida', { run: (...args) => { calls.push(args); return ok; } });
  return calls[0];
};

describe('buildWeb', () => {
  const before = process.env.VITE_URL_BASE;
  afterEach(() => {
    if (before === undefined) delete process.env.VITE_URL_BASE;
    else process.env.VITE_URL_BASE = before;
  });

  it('builds in the given folder', () => {
    const [cmd, args, { cwd }] = build();
    expect(cmd).toBe(process.execPath);
    expect(args.slice(1)).toEqual(['build', '--outDir', 'C:/salida', '--emptyOutDir']);
    expect(cwd).toBe('C:/repo/frontend');
  });

  it('uses the values of production, even if the PC has others', () => {
    process.env.VITE_URL_BASE = 'http://localhost:3001/api/';
    const [, , { env }] = build();
    expect(env).toMatchObject({ NODE_ENV: 'production', VITE_URL_BASE: '/api/', VITE_TIMEZONE: 'America/Mexico_City' });
    expect(Object.keys(env)).toEqual(expect.arrayContaining(Object.keys(process.env)));
  });

  it('stops when the build fails', () => {
    expect(() => build(false)).toThrow('Falló la compilación del frontend.');
  });
});

describe('PRODUCTION_ENV', () => {
  // Si el frontend empieza a usar otra variable, también debe tener su valor
  // de producción: sin él, saldría del .env de la PC
  it('has every variable that the frontend reads', () => {
    const used = fs.readdirSync(path.join(FRONTEND, 'src'), { recursive: true })
      .filter(f => /\.jsx?$/.test(f) && !/\.test\.jsx?$/.test(f))
      .flatMap(f => fs.readFileSync(path.join(FRONTEND, 'src', f), 'utf8').match(/\bVITE_[A-Z_]+/g) ?? []);

    expect(used).toContain('VITE_URL_BASE');
    expect([...new Set(used)].filter(name => !(name in PRODUCTION_ENV))).toEqual([]);
  });
});
