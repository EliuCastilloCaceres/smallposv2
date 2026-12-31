// deploy/lib/run.js
// npm run deploy (specs/20-despliegue-con-un-comando.md). Por ahora (T2), la
// preparación en la PC: configuración, repositorio, tests, paquete y
// resumen. La conexión al servidor llega con la T3.
const fs   = require('fs');
const path = require('path');
const { loadConfig } = require('./config');
const { createGit } = require('./git');
const { repoProblems } = require('./checks');
const { stream, npmArgs } = require('./exec');
const { createPackage, staleWorkDirs } = require('./package');
const { buildSummary } = require('./summary');
const { stamp, releaseId } = require('./release');
const { createLogger } = require('./log');
const { DeployError } = require('./errors');

const REPO      = path.resolve(__dirname, '../..');
const DEPLOY    = path.join(REPO, 'deploy');
const WORK_ROOT = path.join(DEPLOY, '.work');
const KEEP_LOCAL_PACKAGES = 3;

const sizeText = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const runTests = (log, side) => {
  const { cmd, args } = npmArgs(['test']);
  log.step(`Tests del ${side}`);
  if (!stream(cmd, args, { cwd: path.join(REPO, side) })) {
    throw new DeployError(`Fallaron los tests del ${side}.`, { hint: 'Corrígelos antes de desplegar.' });
  }
  log.ok(`los tests del ${side} pasan`);
};

const prepare = (log, now) => {
  log.step('Configuración');
  const config = loadConfig(path.join(DEPLOY, 'config.json'));
  const server = `${config.user}@${config.host} (puerto ${config.port})`;
  log.ok(server);

  log.step('Repositorio');
  const git = createGit(REPO);
  git.fetchMain();
  const head = git.commitOf('HEAD');
  const problems = repoProblems({
    branch: git.branch(), dirtyFiles: git.dirtyFiles(), head, remoteHead: git.commitOf('origin/main'),
  });
  if (problems.length) throw new DeployError(problems.join('\n'));
  log.ok(`main en ${head.slice(0, 7)}, igual a origin/main y sin cambios`);

  log.step('Base de pruebas (mysql_test)');
  if (!stream('docker', ['compose', '--profile', 'test', 'up', '-d', '--wait', 'mysql_test'], { cwd: REPO })) {
    throw new DeployError('No se pudo levantar mysql_test.', { hint: 'Abre Docker Desktop y vuelve a intentar.' });
  }
  runTests(log, 'backend');
  runTests(log, 'frontend');

  log.step('Paquete');
  const id = releaseId(now, head);
  const vite = path.join(REPO, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js');
  const buildWeb = (outDir) => {
    if (!stream(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir'], { cwd: path.join(REPO, 'frontend') })) {
      throw new DeployError('Falló la compilación del frontend.');
    }
  };
  const pkg = createPackage({ git, commit: head, releaseId: id, workDir: path.join(WORK_ROOT, id), buildWeb });
  log.ok(`${path.relative(REPO, pkg.file)}: ${pkg.manifest.app.length} archivos del backend y ${pkg.manifest.web.length} del frontend, ${sizeText(pkg.size)}`);
  for (const old of staleWorkDirs(fs.readdirSync(WORK_ROOT), KEEP_LOCAL_PACKAGES)) {
    fs.rmSync(path.join(WORK_ROOT, old), { recursive: true, force: true });
  }

  log.step('Resumen');
  // El commit de producción, sus cambios y la base se consultan en el
  // servidor: llegan con la T3
  log.info(buildSummary({
    server,
    production: null,
    target: { commit: head, subject: git.subject(head) },
    commits: null, changes: null, migrations: null, dependencies: null, database: null,
  }));
  return { config, pkg };
};

const runDeploy = () => {
  const now = new Date();
  const log = createLogger(path.join(DEPLOY, 'logs', `${stamp(now)}-deploy.log`));
  try {
    prepare(log, now);
    log.step('Fin de la preparación');
    log.info('Todavía no se sube nada: la conexión al servidor llega con la T3 de la spec 20.');
  } catch (err) {
    if (err instanceof DeployError) {
      log.error(err.message);
      if (err.hint) log.info(`   ${err.hint}`);
    } else {
      log.error(`Falla inesperada: ${err.stack ?? err}`);
    }
    log.info('   El servidor no se tocó.');
    log.info(`   Registro: ${path.relative(REPO, log.file)}`);
    process.exitCode = 1;
  }
};

module.exports = { runDeploy };
