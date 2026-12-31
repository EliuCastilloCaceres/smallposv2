// deploy/lib/serverDeploy.js
// Los pasos del despliegue en el servidor, en orden
// (specs/20-despliegue-con-un-comando.md, requisitos 7 a 15). Recibe lo que
// usa (conexión, git, comprobación) para poder probar los pasos sin servidor.
const { stamp, releaseTag } = require('./release');
const { savedToPrune, countFiles } = require('./serverFiles');
const { DeployError } = require('./errors');

const COMMIT = /^[0-9a-f]{40}$/;

// Nombre de los respaldos: la fecha y el commit que estaba en producción
const backupIdOf = (now, release) =>
  `${stamp(now)}-${COMMIT.test(release ?? '') ? release.slice(0, 7) : 'inicial'}`;

const RESTORE_DB = (id) => `npm run rollback -- --restore-db ${id}`;

const withState = (err, state) => {
  const known = err instanceof DeployError ? err : new DeployError(`Falla inesperada: ${err.stack ?? err}`);
  known.state = state;
  return known;
};

const createServerDeploy = ({ log, remote, git, waitForHealth, config, now }) => {
  const history = (manifest, result) =>
    remote.run('Historial', 'add_history', [[stamp(new Date()), manifest.releaseId, manifest.commit, result].join('\t')]);

  const start = async (dependencies, expected) => {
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
  };

  // Requisito 13: el código regresa solo; la base, nunca
  const undo = async (err, { manifest, plan, server, backupId }) => {
    log.error(err.message);
    log.step(`Regresando a la versión anterior (respaldo ${backupId})`);
    try {
      remote.run('Código anterior', 'restore_code', [
        backupId, plan.undoRemove.app, plan.undoRemove.web, server.current ? JSON.stringify(server.current, null, 2) : '',
      ]);
      log.ok('código restaurado');
      await start(plan.dependencies, server.release);
    } catch (undoErr) {
      return withState(new DeployError(`No se pudo regresar solo a la versión anterior. ${undoErr.message}`, { hint: undoErr.hint }), [
        'Producción pudo quedar a medias: revisa el sitio ahora.',
        `Respaldos en el servidor: ~/deploy/backups/code/${backupId} y ~/deploy/backups/db/${backupId}.sql.gz`,
      ].join('\n'));
    }
    try { history(manifest, 'fallo: regreso a la version anterior'); } catch { log.warn('no se pudo anotar en el historial del servidor'); }
    return withState(err, [
      'Producción regresó a la versión anterior y funciona.',
      'La base no se restauró: si la versión que falló aplicó migraciones, siguen ahí. Solo si hace falta, el respaldo de antes del despliegue se restaura con:',
      `  ${RESTORE_DB(backupId)}`,
    ].join('\n'));
  };

  // Lo que sigue cuando la versión nueva ya funciona: si algo falla aquí, se
  // avisa, pero no se regresa
  const wrapUp = ({ manifest, plan }) => {
    const attempt = (what, action) => {
      try { return action(); } catch (err) { log.warn(`${what}: ${err.message}`); return null; }
    };
    log.step('Cierre');
    attempt('No se guardó la lista de archivos', () =>
      remote.run('Lista de archivos', 'finish', [JSON.stringify(plan.installed, null, 2)]));
    if (countFiles(plan.archives)) {
      attempt('No se borraron los comprimidos', () => {
        remote.run('Comprimidos', 'delete_extras', [plan.archives.app, plan.archives.web]);
        log.ok(`${countFiles(plan.archives)} comprimidos borrados`);
      });
    }
    attempt('No se borraron los respaldos viejos', () => {
      const old = savedToPrune(remote.run('Respaldos', 'list_saved'), config.keep);
      if (old.code.length + old.db.length + old.package.length === 0) return;
      remote.run('Respaldos viejos', 'prune', [old.code, old.db, old.package]);
      log.ok(`respaldos viejos borrados: ${old.code.length} de código y ${old.db.length} de la base`);
    });
    attempt('No se anotó en el historial del servidor', () => history(manifest, 'ok'));
    const tag = releaseTag(now);
    attempt(`No se pudo subir la etiqueta ${tag} a GitHub`, () => {
      git.tag(tag, manifest.commit);
      git.pushTag(tag);
      log.ok(`etiqueta ${tag} en GitHub`);
    });
  };

  return async ({ pkg, server, plan }) => {
    const { manifest } = pkg;
    const id = manifest.releaseId;
    const backupId = backupIdOf(now, server.release);

    try {
      log.step('Subida');
      remote.run('Carpetas', 'prepare_dirs');
      remote.upload('Subida', pkg.file, id);
      remote.run('Paquete', 'receive_package', [id, pkg.sha256]);
      log.ok('paquete en el servidor, completo');

      log.step('Respaldo del código');
      const meta = {
        id: backupId, createdAt: now.toISOString(), commit: server.release, ...plan.backup, current: server.current,
      };
      const codeSize = remote.run('Respaldo del código', 'backup_code', [
        backupId, plan.backup.app, plan.backup.web, JSON.stringify(meta, null, 2),
      ]);
      log.ok(`~/deploy/backups/code/${backupId} (${codeSize})`);

      // Al final de los respaldos, para que tenga lo último que se registró
      log.step('Respaldo de la base');
      const dbSize = remote.run('Respaldo de la base', 'backup_db', [backupId]);
      log.ok(`~/deploy/backups/db/${backupId}.sql.gz (${dbSize})`);
    } catch (err) {
      throw withState(err, 'Producción no cambió: sigue la versión de antes.');
    }

    // De aquí en adelante, Ctrl+C corta el paso, pero no deja producción a
    // medias: se regresa a la versión anterior
    const onInterrupt = () => log.warn('interrumpido: no cierres la ventana hasta que termine');
    process.on('SIGINT', onInterrupt);
    try {
      log.step('Instalación');
      remote.run('Instalación', 'install_files', [
        id, plan.put.app, plan.put.web, plan.remove.app, plan.remove.web, JSON.stringify(plan.installing, null, 2),
      ]);
      log.ok(`${countFiles(plan.put)} archivos puestos y ${countFiles(plan.remove)} borrados`);
      await start(plan.dependencies, manifest.commit);
    } catch (err) {
      throw await undo(err, { manifest, plan, server, backupId });
    } finally {
      process.off('SIGINT', onInterrupt);
    }
    wrapUp({ manifest, plan });
    return { backupId };
  };
};

module.exports = { createServerDeploy, backupIdOf };
