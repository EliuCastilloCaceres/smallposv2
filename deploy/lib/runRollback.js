// deploy/lib/runRollback.js
// npm run rollback (specs/20-despliegue-con-un-comando.md, requisitos 16 a
// 18). A diferencia del despliegue, no pide estar en main ni corre los tests:
// se usa cuando algo ya salió mal.
const { loadConfig } = require('./config');
const { createGit } = require('./git');
const { waitForHealth } = require('./health');
const { createPrompter } = require('./prompt');
const { REPO, CONFIG, serverText, runCommand, connect } = require('./command');
const { RESTORE_DB, ROLLBACK } = require('./serverSteps');
const {
  parseArgs, parseBackups, chooseCodeBackup, chooseDatabaseBackup, buildRollbackPlan,
  codeSummary, databaseSummary, createRollback,
} = require('./rollback');

const confirm = async (question) => {
  const prompter = createPrompter();
  try { return await prompter.confirm(question); } finally { prompter.close(); }
};

const describeWith = (git) => (commit) => {
  if (!commit) return 'la versión de antes del primer despliegue';
  return git.hasCommit(commit) ? `${commit.slice(0, 7)} · ${git.subject(commit)}` : commit.slice(0, 7);
};

const rollbackCode = async ({ log, server, backups, id, serverName, rollback }) => {
  const backup = chooseCodeBackup(backups, server, id);
  const plan = buildRollbackPlan(server, backup);
  const describe = describeWith(createGit(REPO));
  log.step('Resumen');
  log.info(codeSummary({ serverName, server, backup, backups, plan, describe }));
  if (!await confirm('¿Regresar a esa versión?')) return log.info('Cancelado: el servidor no se tocó.');

  const { beforeId } = await rollback.code({ server, backup, plan });
  log.step(`Listo: en producción está ${describe(backup.meta.commit)}`);
  if (plan.migrations.length && backups.db.some(b => b.id === backup.id)) {
    log.info(`   La base no se tocó. Si algo no funciona bien con ella: ${RESTORE_DB(backup.id)}`);
  }
  return log.info(`   Para volver a la versión que se deshizo: ${ROLLBACK(beforeId)}`);
};

const restoreDatabase = async ({ log, server, backups, id, serverName, rollback }) => {
  const backup = chooseDatabaseBackup(backups, id);
  log.step('Resumen');
  log.info(databaseSummary({ serverName, server, backup }));
  if (!await confirm('¿Restaurar la base y perder lo registrado desde entonces?')) return log.info('Cancelado: la base no se tocó.');

  const { beforeId } = await rollback.database({ server, backup });
  log.step('Listo: la base está restaurada');
  return log.info(`   Para volver a la base de antes: ${RESTORE_DB(beforeId)}`);
};

const runRollback = (args) => runCommand('rollback', async ({ log, now }) => {
  const { mode, id } = parseArgs(args);
  const config = loadConfig(CONFIG);
  const { remote, server } = connect(log, config);
  const backups = parseBackups(remote.run('Respaldos', 'list_backups'));
  const rollback = createRollback({ log, remote, waitForHealth, config, now });
  const action = mode === 'database' ? restoreDatabase : rollbackCode;
  await action({ log, server, backups, id, serverName: serverText(config), rollback });
});

module.exports = { runRollback };
