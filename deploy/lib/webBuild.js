// deploy/lib/webBuild.js
// Compila el frontend con la configuración de producción
// (specs/20-despliegue-con-un-comando.md, requisito 4).
const path = require('path');
const { stream } = require('./exec');
const { DeployError } = require('./errors');

// Van en el ambiente porque Vite les da prioridad sobre los .env: así el
// resultado no depende del frontend/.env de esta PC. Con una dirección de
// desarrollo ahí, el sitio quedaría sin API y /api/health no lo notaría.
const PRODUCTION_ENV = {
  NODE_ENV:      'production',
  VITE_URL_BASE: '/api/',
  VITE_TIMEZONE: 'America/Mexico_City',
};

const buildWeb = (frontendDir, outDir, { run = stream } = {}) => {
  const vite = path.join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js');
  const ok = run(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir'], {
    cwd: frontendDir, env: { ...process.env, ...PRODUCTION_ENV },
  });
  if (!ok) throw new DeployError('Falló la compilación del frontend.');
};

module.exports = { PRODUCTION_ENV, buildWeb };
