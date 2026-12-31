// deploy/lib/packageFiles.js
// Qué entra al paquete (specs/20-despliegue-con-un-comando.md, requisito 5):
// una lista cerrada de lo que necesita producción. Lo que no está aquí no
// entra, aunque esté en git.
const BACKEND = 'backend/';

// Del backend, relativas a backend/
const APP_FILES = ['index.js', 'app.js', 'migrate.js', 'package.json', 'package-lock.json'];
const APP_DIRS  = ['src/', 'migrations/'];

// Nunca deben llegar al paquete, por si la lista cambia por error: datos del
// servidor, secretos, dependencias, tests y archivos comprimidos o respaldos
const FORBIDDEN = [
  /(^|\/)\.env($|\.)/,
  /(^|\/)node_modules\//,
  /^public\//,
  /^storage\//,
  /(^|\/)tests?\//,
  /(^|\/)dumps\//,
  /(^|\/)sql-init\//,
  /\.(zip|rar|7z|gz|tgz|tar|sql|bak)$/i,
];
// Salvo las migraciones, que son .sql y sí van
const ALLOWED = [/^migrations\/[^/]+\.sql$/];

const isAppFile = (rel) => APP_FILES.includes(rel) || APP_DIRS.some(dir => rel.startsWith(dir));

// De los archivos que git tiene en backend/ (con su ruta completa), los que
// van a producción, relativos a backend/
const selectAppFiles = (trackedFiles) =>
  trackedFiles
    .filter(f => f.startsWith(BACKEND))
    .map(f => f.slice(BACKEND.length))
    .filter(isAppFile)
    .sort();

// Rutas de git archive para el backend
const appPathspecs = () => [...APP_FILES, ...APP_DIRS.map(d => d.slice(0, -1))].map(p => BACKEND + p);

const forbiddenFiles = (files) =>
  files.filter(f => FORBIDDEN.some(re => re.test(f)) && !ALLOWED.some(re => re.test(f)));

// Si un cambio de git llega a producción: el backend del paquete o el
// frontend que se compila (sin sus tests)
const reachesProduction = (file) => {
  if (file.startsWith(BACKEND)) return isAppFile(file.slice(BACKEND.length));
  return file.startsWith('frontend/') && !/\.test\.[jt]sx?$/.test(file) && !file.startsWith('frontend/dist/');
};

module.exports = { APP_FILES, APP_DIRS, selectAppFiles, appPathspecs, forbiddenFiles, reachesProduction };
