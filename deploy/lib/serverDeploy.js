// deploy/lib/serverDeploy.js
// Los pasos del despliegue en el servidor, en orden
// (specs/20-despliegue-con-un-comando.md, requisitos 7 a 15). Recibe lo que
// usa (conexión, git, comprobación) para poder probar los pasos sin servidor.
const { releaseTag } = require('./release');
const { savedToPrune, countFiles } = require('./serverFiles');
const { createSteps, backupIdOf, listText, withState, uninterrupted, ROLLBACK, RESTORE_DB } = require('./serverSteps');
const { DeployError } = require('./errors');

const createServerDeploy = ({ log, remote, git, waitForHealth, config, now }) => {
  const steps = createSteps({ log, remote, waitForHealth, config, now });

  // Requisito 13: el código regresa solo; la base, nunca
  const undo = async (err, { manifest, plan, server, backupId, installing }) => {
    log.error(err.message);
    log.step(`Regresando a la versión anterior (respaldo ${backupId})`);
    try {
      remote.run('Código anterior', 'restore_code', [backupId, plan.undoRemove.app, plan.undoRemove.web, listText(installing)]);
      log.ok('código restaurado');
      await steps.start(plan.dependencies, server.release);
      remote.run('Lista de archivos', 'finish', [listText(server.current)]);
    } catch (undoErr) {
      return withState(new DeployError(`No se pudo regresar solo a la versión anterior. ${undoErr.message}`, { hint: undoErr.hint }),
        'Producción pudo quedar a medias: revisa el sitio ahora.',
        'Para volver a intentar el regreso:',
        `  ${ROLLBACK()}`,
        `Respaldos en el servidor: ~/deploy/backups/code/${backupId} y ~/deploy/backups/db/${backupId}.sql.gz`);
    }
    steps.addHistory(manifest.releaseId, manifest.commit, 'fallo: regreso a la version anterior');
    return withState(err,
      'Producción regresó a la versión anterior y funciona.',
      'La base no se restauró: si la versión que falló aplicó migraciones, siguen ahí. Solo si hace falta, el respaldo de antes del despliegue se restaura con:',
      `  ${RESTORE_DB(backupId)}`);
  };

  // Lo que sigue cuando la versión nueva ya funciona: si algo falla aquí, se
  // avisa, pero no se regresa
  const wrapUp = ({ manifest, plan, installed }) => {
    const attempt = (what, action) => {
      try { action(); } catch (err) { log.warn(`${what}: ${err.message}`); }
    };
    log.step('Cierre');
    attempt('No se guardó la lista de archivos', () => remote.run('Lista de archivos', 'finish', [listText(installed)]));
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
    steps.addHistory(manifest.releaseId, manifest.commit, 'ok');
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
    // Con la lista queda el respaldo de lo que había: es a donde regresa
    // "npm run rollback"
    const installing = { ...plan.installing, backup: backupId };
    const installed  = { ...plan.installed, backup: backupId };

    try {
      log.step('Subida');
      remote.run('Carpetas', 'prepare_dirs');
      remote.upload('Subida', pkg.file, id);
      remote.run('Paquete', 'receive_package', [id, pkg.sha256]);
      log.ok('paquete en el servidor, completo');
      steps.backupCode(backupId, plan.backup, server);
      // Al final de los respaldos, para que tenga lo último que se registró
      steps.backupDatabase(backupId);
    } catch (err) {
      throw withState(err, 'Producción no cambió: sigue la versión de antes.');
    }

    // De aquí en adelante, si algo falla se regresa a la versión anterior
    await uninterrupted(log, async () => {
      try {
        log.step('Instalación');
        remote.run('Instalación', 'install_files', [
          id, plan.put.app, plan.put.web, plan.remove.app, plan.remove.web, listText(installing),
        ]);
        log.ok(`${countFiles(plan.put)} archivos puestos y ${countFiles(plan.remove)} borrados`);
        await steps.start(plan.dependencies, manifest.commit);
      } catch (err) {
        throw await undo(err, { manifest, plan, server, backupId, installing });
      }
    });
    wrapUp({ manifest, plan, installed });
  };
};

module.exports = { createServerDeploy };
