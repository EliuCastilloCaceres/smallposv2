// deploy/lib/serverSteps.js
// Los pasos del servidor que comparten el despliegue y el regreso
// (specs/20-despliegue-con-un-comando.md, requisitos 7, 10 a 12 y 14).
const { stamp } = require('./release');
const { DeployError } = require('./errors');

const COMMIT = /^[0-9a-f]{40}$/;

// Nombre de los respaldos: la fecha y el commit que estaba en producción
const backupIdOf = (now, release) =>
  `${stamp(now)}-${COMMIT.test(release ?? '') ? release.slice(0, 7) : 'inicial'}`;

const ROLLBACK   = (id) => `npm run rollback${id ? ` -- ${id}` : ''}`;
const RESTORE_DB = (id) => `npm run rollback -- --restore-db ${id}`;

// La lista de un despliegue como la guarda el servidor; vacía si no hay
const listText = (current) => (current ? JSON.stringify(current, null, 2) : '');

// El error, con cómo quedó el servidor
const withState = (err, ...lines) => {
  const known = err instanceof DeployError ? err : new DeployError(`Falla inesperada: ${err.stack ?? err}`);
  known.state = lines.flat().filter(Boolean).join('\n');
  return known;
};

// Mientras corre action, Ctrl+C corta el paso, pero no cierra el programa: así
// puede regresar, o decir cómo quedó producción
const uninterrupted = async (log, action) => {
  const onInterrupt = () => log.warn('interrumpido: no cierres la ventana hasta que termine');
  process.on('SIGINT', onInterrupt);
  try { return await action(); } finally { process.off('SIGINT', onInterrupt); }
};

const createSteps = ({ log, remote, waitForHealth, config, now }) => ({
  // files: { app, web }, lo que se guarda del código que está en producción
  backupCode: (id, files, server) => {
    log.step('Respaldo del código');
    const meta = { id, createdAt: now.toISOString(), commit: server.release, app: files.app, web: files.web, current: server.current };
    const size = remote.run('Respaldo del código', 'backup_code', [id, files.app, files.web, JSON.stringify(meta, null, 2)]);
    log.ok(`~/deploy/backups/code/${id} (${size})`);
  },

  backupDatabase: (id) => {
    log.step('Respaldo de la base');
    const size = remote.run('Respaldo de la base', 'backup_db', [id]);
    log.ok(`~/deploy/backups/db/${id}.sql.gz (${size})`);
  },

  // Instala las dependencias si hace falta, reinicia y comprueba que corra el
  // commit esperado (null: una versión sin /api/health)
  start: async (dependencies, expected) => {
    if (dependencies) {
      log.step('Dependencias (puede tardar varios minutos)');
      remote.run('Dependencias', 'install_modules');
      log.ok('instaladas');
    }
    log.step('Reinicio y comprobación');
    remote.run('Reinicio', 'restart_app');
    const problem = await waitForHealth(config.healthUrl, expected);
    if (problem) throw new DeployError(`La comprobación falló: ${problem}.`);
    log.ok(expected === null ? 'la app responde' : `la app responde con ${expected.slice(0, 7)} y la base funciona`);
  },

  // Una línea en ~/deploy/history.log. Si no se puede, solo avisa.
  addHistory: (name, commit, result) => {
    try {
      remote.run('Historial', 'add_history', [[stamp(new Date()), name, commit ?? '-', result].join('\t')]);
    } catch (err) { log.warn(`no se anotó en el historial del servidor: ${err.message}`); }
  },
});

module.exports = { createSteps, backupIdOf, listText, withState, uninterrupted, ROLLBACK, RESTORE_DB };
