// deploy/lib/rollback.js
// Regresar a una versión anterior y restaurar la base
// (specs/20-despliegue-con-un-comando.md, requisitos 16 a 18): qué respaldo se
// usa, qué cambia y los pasos en el servidor.
const { stamp } = require('./release');
const { SIDES, isProtected, countFiles } = require('./serverFiles');
const { createSteps, backupIdOf, listText, withState, uninterrupted, ROLLBACK, RESTORE_DB } = require('./serverSteps');
const { DeployError } = require('./errors');

const MIGRATION = /^migrations\/[^/]+\.sql$/;
const USAGE = [
  'Uso:',
  '  npm run rollback                         regresa al despliegue anterior',
  '  npm run rollback -- <respaldo>           regresa a ese respaldo del código',
  '  npm run rollback -- --restore-db <respaldo>   restaura la base',
].join('\n   ');

// { mode: 'code', id: null | id } o { mode: 'database', id }
const parseArgs = (args) => {
  const isId = (value) => value !== undefined && !value.startsWith('-');
  if (args.length === 0) return { mode: 'code', id: null };
  if (args.length === 1 && isId(args[0])) return { mode: 'code', id: args[0] };
  if (args.length === 2 && args[0] === '--restore-db' && isId(args[1])) return { mode: 'database', id: args[1] };
  throw new DeployError('No se entiende lo que se pidió.', { hint: USAGE });
};

// Lo que imprime "list_backups" de server.sh, del más nuevo al más viejo.
// lock: suma del package-lock.json guardado; meta: lo que guardó backupCode.
const parseBackups = (text) => {
  const backups = { code: [], db: [] };
  for (const line of text.split('\n').filter(Boolean)) {
    const [kind, id, value, meta] = line.split('\t');
    if (kind === 'code') backups.code.push({ id, lock: value, meta: JSON.parse(Buffer.from(meta, 'base64').toString('utf8')) });
    else if (kind === 'db') backups.db.push({ id, size: Number(value) });
  }
  const newestFirst = (a, b) => (a.id < b.id ? 1 : -1);
  return { code: backups.code.sort(newestFirst), db: backups.db.sort(newestFirst) };
};

const saved = (list) => (list.length ? `Hay estos: ${list.map(b => b.id).join(', ')}` : 'Todavía no hay ninguno.');

// El respaldo del código al que se regresa. Sin id, el que hizo el despliegue
// que está en producción: es lo que había justo antes de él.
const chooseCodeBackup = (backups, server, id = null) => {
  if (id === null && !server.current) {
    throw new DeployError('No hay un despliegue que deshacer: en producción está la versión de antes del primero.');
  }
  const wanted = id ?? server.current.backup;
  const backup = backups.code.find(b => b.id === wanted);
  if (!backup) throw new DeployError(`No está guardado el respaldo del código ${wanted}.`, { hint: saved(backups.code) });
  return backup;
};

const chooseDatabaseBackup = (backups, id) => {
  const backup = backups.db.find(b => b.id === id);
  if (!backup) throw new DeployError(`No está guardado el respaldo de la base ${id}.`, { hint: saved(backups.db) });
  return backup;
};

// Lo que cambia al regresar:
//   save          lo que se respalda de lo que está en producción
//   remove        lo que puso un despliegue y no estaba en esa versión
//   dependencies  si hay que instalar las dependencias
//   migrations    las que trajo lo que se deshace
//   installing    la lista del servidor mientras se regresa
const buildRollbackPlan = (server, backup) => {
  const current = server.current ?? { app: [], web: [] };
  const target = { app: backup.meta.app, web: backup.meta.web };
  const bySide = (f) => Object.fromEntries(SIDES.map(side => [side, f(side)]));
  const put = bySide(side => [...new Set([...current[side], ...target[side]])].sort());
  const exists = bySide(side => new Set(server.files[side]));

  // Se compara lo que instaló cada despliegue; si no se sabe, los archivos
  const known = server.current && backup.meta.current;
  const sameLock = known ? server.current.lock === backup.meta.current.lock : server.lock === backup.lock;

  // Desde la versión de antes del primer despliegue no hay lista: se usa la de
  // la versión a la que se va, para que se note si el regreso se corta
  const list = server.current ?? backup.meta.current;

  return {
    save:   bySide(side => put[side].filter(f => exists[side].has(f))),
    remove: bySide(side => current[side].filter(f => exists[side].has(f) && !target[side].includes(f) && !isProtected(side, f))),
    dependencies: server.current?.status === 'installing' || !sameLock,
    migrations: current.app.filter(f => MIGRATION.test(f) && !target.app.includes(f)).map(f => f.split('/').pop()).sort(),
    installing: list && { ...list, status: 'installing', ...put },
  };
};

// "20261231-1405-…" → "31/12/2026 14:05"
const dateOf = (id) => id.replace(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2}).*$/, '$3/$2/$1 $4:$5');

// describe(commit): el commit y su mensaje, para quien lee
const codeSummary = ({ serverName, server, backup, backups, plan, describe }) => {
  const others = backups.code.filter(b => b.id !== backup.id);
  const hasDatabase = backups.db.some(b => b.id === backup.id);
  return [
    'Regresar a una versión anterior',
    `  Servidor:       ${serverName}`,
    `  En producción:  ${describe(server.release)}`,
    `  Va a quedar:    ${describe(backup.meta.commit)}`,
    `  Respaldo:       ${backup.id} (del ${dateOf(backup.id)})`,
    `  Archivos:       ${countFiles({ app: backup.meta.app, web: backup.meta.web })} se restauran y ${countFiles(plan.remove)} se borran`,
    `  Dependencias:   ${plan.dependencies ? 'cambian: se instalan' : 'no cambian'}`,
    ...(plan.migrations.length === 0 ? ['  Migraciones:    ninguna que deshacer'] : [
      `  Migraciones:    lo que se deshace trajo ${plan.migrations.length}: ${plan.migrations.join(', ')}`,
      '',
      'La base NO se toca. La versión anterior funciona con la base como está si esas migraciones solo agregaron o ampliaron columnas o tablas.',
      hasDatabase
        ? `Si no funciona bien, después de regresar restaura también la base:\n  ${RESTORE_DB(backup.id)}`
        : 'Ya no está guardado el respaldo de la base de ese momento.',
    ]),
    ...(backup.meta.current?.status === 'installing' ? ['', 'ATENCIÓN: ese respaldo es de un despliegue que no terminó, así que puede estar a medias. Conviene regresar a otro.'] : []),
    ...(others.length ? ['', 'Otros respaldos del código (npm run rollback -- <respaldo>):', ...others.map(b => `  ${b.id}  ${describe(b.meta.commit)}`)] : []),
  ].join('\n');
};

const databaseSummary = ({ serverName, server, backup }) => {
  const version = backup.id.split('-')[2];
  const running = server.release ? server.release.slice(0, 7) : 'inicial';
  const otherVersion = (version === 'inicial' || /^[0-9a-f]{7}$/.test(version)) && version !== running;
  return [
    'Restaurar la base',
    `  Servidor:  ${serverName}`,
    `  Base:      ${server.db.name} en ${server.db.host}`,
    `  Respaldo:  ${backup.id} (del ${dateOf(backup.id)}, hora de México)`,
    '',
    `ATENCIÓN: se pierde TODO lo registrado desde el ${dateOf(backup.id)}: ventas, compras, abonos, gastos, cortes y cambios de inventario.`,
    'Hazlo con las cajas detenidas: lo que se registre mientras se restaura también se pierde.',
    'Antes de restaurar se respalda la base como está.',
    ...(otherVersion ? [
      '',
      `El respaldo es de cuando estaba ${version === 'inicial' ? 'la versión de antes del primer despliegue' : `la versión ${version}`}, y en producción está ${running}: al reiniciar, la app vuelve a aplicar sus migraciones.`,
      `Si también quieres deshacer la versión, primero corre: ${ROLLBACK()}`,
    ] : []),
  ].join('\n');
};

const createRollback = ({ log, remote, waitForHealth, config, now }) => {
  const steps = createSteps({ log, remote, waitForHealth, config, now });

  const code = async ({ server, backup, plan }) => {
    const beforeId = backupIdOf(now, server.release);
    try {
      steps.backupCode(beforeId, plan.save, server);
    } catch (err) {
      throw withState(err, 'Producción no cambió: sigue la versión de antes.');
    }
    await uninterrupted(log, async () => {
      try {
        log.step(`Código del respaldo ${backup.id}`);
        remote.run('Código', 'restore_code', [backup.id, plan.remove.app, plan.remove.web, listText(plan.installing)]);
        log.ok('restaurado');
        await steps.start(plan.dependencies, backup.meta.commit);
        remote.run('Lista de archivos', 'finish', [listText(backup.meta.current)]);
      } catch (err) {
        steps.addHistory(backup.id, backup.meta.commit, 'fallo el regreso');
        throw withState(err,
          'Producción pudo quedar a medias: revisa el sitio ahora. La base no se tocó.',
          'Para volver a intentarlo:',
          `  ${ROLLBACK(backup.id)}`,
          'Para dejar el código como estaba antes de este intento:',
          `  ${ROLLBACK(beforeId)}`,
          plan.migrations.length ? `Si la causa son las migraciones, restaura la base de esa versión:\n  ${RESTORE_DB(backup.id)}` : null);
      }
    });
    steps.addHistory(backup.id, backup.meta.commit, 'regreso');
    return { beforeId };
  };

  const database = async ({ server, backup }) => {
    // Con su propio nombre: no se confunde con el que hace un despliegue
    const beforeId = `${stamp(now)}-antesderestaurar`;
    try {
      steps.backupDatabase(beforeId);
    } catch (err) {
      throw withState(err, 'La base no cambió.');
    }
    await uninterrupted(log, async () => {
      try {
        log.step(`Base del respaldo ${backup.id}`);
        remote.run('Base', 'restore_db', [backup.id, beforeId]);
        log.ok('restaurada');
        // La app se reinicia para que aplique las migraciones que le falten
        await steps.start(false, server.release);
      } catch (err) {
        steps.addHistory(backup.id, server.release, 'fallo al restaurar la base');
        throw withState(err,
          'Revisa el sitio ahora. Para dejar la base como estaba antes de este intento:',
          `  ${RESTORE_DB(beforeId)}`);
      }
    });
    steps.addHistory(backup.id, server.release, 'base restaurada');
    return { beforeId };
  };

  return { code, database };
};

module.exports = {
  parseArgs, parseBackups, chooseCodeBackup, chooseDatabaseBackup, buildRollbackPlan, dateOf,
  codeSummary, databaseSummary, createRollback,
};
