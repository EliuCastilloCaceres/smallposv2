// tests/unit/deploy/package.test.js
// El paquete se arma con un repositorio de git de prueba (spec 20, T2): solo
// la lista cerrada del backend, del commit, con los saltos de línea de Linux,
// el frontend compilado y la lista de archivos.
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { createGit } = require('../../../../deploy/lib/git');
const { createPackage } = require('../../../../deploy/lib/package');
const { tarCommand } = require('../../../../deploy/lib/exec');

jest.setTimeout(60000);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smallposv2-deploy-package-'));
const repo = path.join(root, 'repo');
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const write = (rel, content) => {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const run = (args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });

const COMMITTED = {
  'backend/index.js':                  "require('./app');\nconsole.log('ok');\n",
  'backend/app.js':                    'module.exports = {};\n',
  'backend/migrate.js':                '// migrate\n',
  'backend/package.json':              '{ "name": "api" }\n',
  'backend/package-lock.json':         '{ "lockfileVersion": 3 }\n',
  'backend/src/services/a.js':         'module.exports = 1;\n',
  'backend/migrations/001-x.sql':      'SELECT 1;\n',
  'backend/tests/unit/a.test.js':      'test\n',
  'backend/sql-init/01.sql':           'CREATE TABLE x (id INT);\n',
  'backend/public/images/products/a.png': 'png',
  'backend/.env.example':              'DB_HOST=\n',
  'backend/dockerfile':                'FROM node\n',
  'frontend/src/main.jsx':             'x\n',
};

let git;
let commit;
let pkg;
let extracted;

beforeAll(() => {
  fs.mkdirSync(repo, { recursive: true });
  run(['init', '--quiet']);
  // Como en la PC del usuario: git convierte a CRLF al sacar archivos
  run(['config', 'core.autocrlf', 'true']);
  Object.entries(COMMITTED).forEach(([rel, content]) => write(rel, content));
  run(['add', '-A']);
  run(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'first']);
  // Después del commit: lo que solo está en la carpeta no debe entrar
  write('backend/.env', 'DB_PASSWORD=secret\n');
  write('backend/node_modules/x/index.js', 'x\n');
  write('backend/src/services/untracked.js', 'x\n');
  write('backend/app.js', 'module.exports = { changed: true };\n');

  git = createGit(repo);
  commit = git.commitOf('HEAD');
  pkg = createPackage({
    git, commit, releaseId: '20261230-1405-test', workDir: path.join(root, 'work'),
    buildWeb: (outDir) => {
      fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(outDir, 'index.html'), '<html></html>\n');
      fs.writeFileSync(path.join(outDir, 'assets', 'index-abc.js'), 'x\n');
    },
  });
  extracted = path.join(root, 'extracted');
  fs.mkdirSync(extracted);
  execFileSync(tarCommand(), ['-xzf', path.basename(pkg.file), '-C', path.relative(path.dirname(pkg.file), extracted)], {
    cwd: path.dirname(pkg.file),
  });
});

const filesIn = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(e => e.isFile())
  .map(e => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/'))
  .sort();

describe('createPackage', () => {
  it('takes only the closed list of the backend, plus RELEASE', () => {
    expect(filesIn(path.join(extracted, 'app'))).toEqual([
      'RELEASE', 'app.js', 'index.js', 'migrate.js', 'migrations/001-x.sql', 'package-lock.json', 'package.json',
      'src/services/a.js',
    ]);
  });

  it('takes the files as they are in the commit, with the line endings of Linux', () => {
    expect(fs.readFileSync(path.join(extracted, 'app', 'app.js'), 'utf8')).toBe('module.exports = {};\n');
    expect(fs.readFileSync(path.join(extracted, 'app', 'index.js'), 'utf8')).toBe("require('./app');\nconsole.log('ok');\n");
    expect(fs.readFileSync(path.join(extracted, 'app', 'RELEASE'), 'utf8')).toBe(`${commit}\n`);
  });

  it('adds the built frontend and a manifest with the files of each folder', () => {
    expect(filesIn(path.join(extracted, 'web'))).toEqual(['assets/index-abc.js', 'index.html']);
    const manifest = JSON.parse(fs.readFileSync(path.join(extracted, 'manifest.json'), 'utf8'));
    expect(manifest).toMatchObject({ releaseId: '20261230-1405-test', commit });
    expect(manifest.app).toEqual(filesIn(path.join(extracted, 'app')));
    expect(manifest.web).toEqual(['assets/index-abc.js', 'index.html']);
    expect(pkg.manifest).toEqual(manifest);
  });

  it('gives the checksums of the package and of its package-lock.json', () => {
    const sha256 = (content) => crypto.createHash('sha256').update(content).digest('hex');
    expect(pkg.manifest.lock).toBe(sha256(COMMITTED['backend/package-lock.json']));
    expect(pkg.sha256).toBe(sha256(fs.readFileSync(pkg.file)));
  });

  it('leaves only the .tgz in its folder', () => {
    expect(fs.readdirSync(path.dirname(pkg.file))).toEqual(['20261230-1405-test.tgz']);
  });

  it('stops when the build gives no index.html', () => {
    expect(() => createPackage({
      git, commit, releaseId: 'x', workDir: path.join(root, 'work-empty'), buildWeb: () => {},
    })).toThrow('La compilación del frontend no generó index.html.');
  });

  it('stops when the build brings a file that must never be uploaded', () => {
    expect(() => createPackage({
      git, commit, releaseId: 'y', workDir: path.join(root, 'work-zip'),
      buildWeb: (outDir) => {
        fs.writeFileSync(path.join(outDir, 'index.html'), 'x');
        fs.writeFileSync(path.join(outDir, 'dist.zip'), 'x');
      },
    })).toThrow(/El paquete trae archivos que nunca deben subirse:\n {4}web\/dist\.zip/);
  });
});
