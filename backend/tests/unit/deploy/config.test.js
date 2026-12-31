// tests/unit/deploy/config.test.js
// Configuración del despliegue (spec 20, T2): deploy/config.json.
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { validateConfig, parseConfigText, loadConfig } = require('../../../../deploy/lib/config');
const { DeployError } = require('../../../../deploy/lib/errors');

const EXAMPLE = path.join(__dirname, '../../../../deploy/config.example.json');

const VALID = {
  host: 'midominio.com', port: 21098, user: 'usuario', appDir: 'mi_app', webDir: 'public_html',
  healthUrl: 'https://midominio.com/api/health',
};

const problemsOf = (overrides) => validateConfig({ ...VALID, ...overrides }).problems;

describe('validateConfig', () => {
  it('accepts the example, with its comments, and keeps 5 code and 10 database backups', () => {
    const { config, problems } = validateConfig(parseConfigText(fs.readFileSync(EXAMPLE, 'utf8')));

    expect(problems).toEqual([]);
    expect(config.keep).toEqual({ code: 5, db: 10 });
  });

  it('uses the default retention when keep is missing, and accepts other numbers', () => {
    expect(validateConfig(VALID).config.keep).toEqual({ code: 5, db: 10 });
    expect(validateConfig({ ...VALID, keep: { db: 3 } }).config.keep).toEqual({ code: 5, db: 3 });
  });

  it('rejects passwords and unknown fields', () => {
    expect(problemsOf({ password: 'x' })).toEqual(['"password": no guardes contraseñas aquí; la conexión es con la llave SSH.']);
    expect(problemsOf({ dbPassword: 'x' })[0]).toMatch(/no guardes contraseñas/);
    expect(problemsOf({ hots: 'x' })).toEqual(['"hots" no es un campo conocido.']);
  });

  it.each([
    [{ host: '' },                                  /"host"/],
    [{ host: 'mi dominio.com' },                    /"host"/],
    [{ port: '21098' },                             /"port"/],
    [{ port: 70000 },                               /"port"/],
    [{ user: 'usuario con espacio' },               /"user"/],
    [{ appDir: '/home/usuario/mi_app' },            /"appDir"/],
    [{ appDir: '~/mi_app' },                        /"appDir"/],
    [{ appDir: 'mi_app/../otra' },                  /"appDir"/],
    [{ webDir: '' },                                /"webDir"/],
    [{ healthUrl: 'http://midominio.com/api/health' }, /"healthUrl"/],
    [{ healthUrl: 'https://midominio.com/api' },    /"healthUrl"/],
    [{ identityFile: '' },                          /"identityFile"/],
    [{ keep: { code: 0 } },                         /"keep.code"/],
    [{ keep: 5 },                                   /"keep"/],
  ])('rejects %j', (overrides, message) => {
    const { config, problems } = validateConfig({ ...VALID, ...overrides });
    expect(config).toBeNull();
    expect(problems.join('\n')).toMatch(message);
  });

  it('lists every missing field at once', () => {
    expect(validateConfig({}).problems).toHaveLength(6);
  });
});

describe('parseConfigText', () => {
  it('drops comment lines only, so a URL with // stays whole', () => {
    expect(parseConfigText('// comment\n{\n  // field\n  "healthUrl": "https://x.com/api/health"\n}'))
      .toEqual({ healthUrl: 'https://x.com/api/health' });
  });
});

describe('loadConfig', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smallposv2-deploy-config-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const write = (name, text) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, text);
    return file;
  };

  it('tells to copy the example when the file is missing', () => {
    expect(() => loadConfig(path.join(dir, 'config.json'))).toThrow(DeployError);
    try { loadConfig(path.join(dir, 'config.json')); } catch (err) {
      expect(err.hint).toMatch(/Copia deploy\/config.example.json a deploy\/config.json/);
    }
  });

  it('reports invalid JSON and every problem of the file', () => {
    expect(() => loadConfig(write('broken.json', '{ "host": '))).toThrow(/no es un JSON válido/);
    expect(() => loadConfig(write('bad.json', JSON.stringify({ ...VALID, port: 'x', password: 'y' }))))
      .toThrow(/Revisa deploy\/config.json:\n {2}- "password".*\n {2}- "port"/s);
  });

  it('returns the configuration with its defaults', () => {
    expect(loadConfig(write('ok.json', JSON.stringify(VALID)))).toEqual({ ...VALID, keep: { code: 5, db: 10 } });
  });
});
