// deploy/lib/package.js
// Arma el paquete que se sube (specs/20-despliegue-con-un-comando.md,
// requisitos 4 y 5). Dentro del .tgz:
//   app/            lo del backend que va a producción, del commit, y RELEASE
//   web/            el frontend compilado
//   manifest.json   el despliegue, su commit y la lista de archivos de cada
//                   carpeta: con ella, el servidor sabe qué puso cada
//                   despliegue (requisito 9)
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');
const { capture, tarCommand } = require('./exec');
const { selectAppFiles, appPathspecs, forbiddenFiles } = require('./packageFiles');
const { DeployError } = require('./errors');

const MAX_LISTED = 10;

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// Archivos de una carpeta, con rutas relativas y "/"
const listFiles = (dir, base = dir) =>
  fs.readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
    })
    .sort();

const listed = (files) =>
  [...files.slice(0, MAX_LISTED).map(f => `    ${f}`), ...(files.length > MAX_LISTED ? [`    … y ${files.length - MAX_LISTED} más`] : [])]
    .join('\n');

// git: el de lib/git.js. buildWeb(outDir): compila el frontend en outDir.
// Regresa { file, manifest, size, sha256 }.
const createPackage = ({ git, commit, releaseId, workDir, buildWeb }) => {
  const staging = path.join(workDir, 'staging');
  const appDir  = path.join(staging, 'app');
  const webDir  = path.join(staging, 'web');
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(webDir, { recursive: true });

  // Backend: la lista cerrada, tal como está en el commit
  const expected = selectAppFiles(git.files(commit, 'backend/'));
  git.archive(commit, path.join(workDir, 'app.tar'), appPathspecs());
  capture(tarCommand(), ['-xf', 'app.tar', '-C', 'staging/app', '--strip-components=1'], { cwd: workDir });
  fs.rmSync(path.join(workDir, 'app.tar'));
  fs.writeFileSync(path.join(appDir, 'RELEASE'), `${commit}\n`);

  // Frontend: en una carpeta nueva, sin tocar frontend/dist
  buildWeb(webDir);

  const app = listFiles(appDir);
  const web = listFiles(webDir);
  const missing = expected.filter(f => !app.includes(f));
  if (missing.length) throw new DeployError(`Al paquete le faltan archivos del backend:\n${listed(missing)}`);
  if (!web.includes('index.html')) throw new DeployError('La compilación del frontend no generó index.html.');
  const forbidden = [...forbiddenFiles(app).map(f => `app/${f}`), ...forbiddenFiles(web).map(f => `web/${f}`)];
  if (forbidden.length) throw new DeployError(`El paquete trae archivos que nunca deben subirse:\n${listed(forbidden)}`);

  // lock: para saber si el siguiente despliegue cambia las dependencias
  const lock = sha256(path.join(appDir, 'package-lock.json'));
  const manifest = { releaseId, commit, createdAt: new Date().toISOString(), lock, app, web };
  fs.writeFileSync(path.join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const name = `${releaseId}.tgz`;
  capture(tarCommand(), ['-czf', name, '-C', 'staging', '.'], { cwd: workDir });
  fs.rmSync(staging, { recursive: true, force: true });
  const file = path.join(workDir, name);
  return { file, manifest, size: fs.statSync(file).size, sha256: sha256(file) };
};

// De las carpetas de paquetes anteriores (con el nombre del despliegue, que
// se ordena por fecha), las que sobran para conservar solo las últimas
const staleWorkDirs = (names, keep) => [...names].sort().slice(0, Math.max(0, names.length - keep));

module.exports = { createPackage, listFiles, staleWorkDirs };
