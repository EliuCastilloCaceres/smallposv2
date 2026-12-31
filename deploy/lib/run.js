// deploy/lib/run.js
// npm run deploy (specs/20-despliegue-con-un-comando.md): la preparación en la
// PC (configuración, repositorio, tests y paquete), el resumen con lo que hay
// en el servidor, la confirmación y el despliegue.
const fs   = require('fs');
const path = require('path');
const { loadConfig } = require('./config');
const { createGit } = require('./git');
const { repoProblems } = require('./checks');
const { stream, npmArgs } = require('./exec');
const { createPackage, staleWorkDirs } = require('./package');
const { buildSummary, productionChanges, newMigrations } = require('./summary');
const { createRemote } = require('./remote');
const { SIDES, parseInspect, firstDeployExtras, buildPlan, countFiles } = require('./serverFiles');
const { createServerDeploy } = require('./serverDeploy');
const { waitForHealth } = require('./health');
const { createPrompter } = require('./prompt');
const { stamp, releaseId } = require('./release');
const { createLogger } = require('./log');
const { DeployError } = require('./errors');

const REPO      = path.resolve(__dirname, '../..');
const DEPLOY    = path.join(REPO, 'deploy');
const WORK_ROOT = path.join(DEPLOY, '.work');
const KEEP_LOCAL_PACKAGES = 3;

const sizeText = (bytes) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const serverText = (config) => `${config.user}@${config.host} (puerto ${config.port})`;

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
  log.ok(serverText(config));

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

  return { config, git, head, pkg };
};

// Lo que hay en producción y lo que cambia, para el resumen (requisito 6)
const showSummary = ({ log, config, git, head, server, plan }) => {
  const { current } = server;
  // Sin el commit de producción en este repositorio no se puede comparar
  const lines = current && git.hasCommit(current.commit) ? git.changes(current.commit, head) : null;
  log.step('Resumen');
  if (current?.status === 'installing') {
    log.warn(`el despliegue ${current.releaseId} no terminó: producción puede estar a medias`);
  }
  log.info(buildSummary({
    server: serverText(config),
    production: current,
    target: { commit: head, subject: git.subject(head) },
    commits: lines && git.commits(current.commit, head),
    changes: lines && productionChanges(lines),
    migrations: lines && newMigrations(lines),
    dependencies: plan.dependencies,
    database: server.db,
  }));
};

// Primer despliegue (requisito 9): qué se borra de lo que el paquete no trae
const askExtras = async (log, prompter, config, server, manifest) => {
  const extras = firstDeployExtras(server, manifest);
  if (!extras) return null;
  const folder = { app: config.appDir, web: config.webDir };
  const ask = async (files, title, question) => {
    if (countFiles(files) === 0) return null;
    log.info(`\n${title}`);
    for (const side of SIDES) {
      for (const file of files[side]) log.info(`    ~/${folder[side]}/${file} (${sizeText(server.sizes[side][file])})`);
    }
    const yes = await prompter.confirm(question);
    log.info(yes ? '   se van a borrar' : '   se quedan');
    return yes ? files : null;
  };
  log.step('Primer despliegue: archivos del servidor que el paquete no trae');
  return {
    files: await ask(extras.files, 'Archivos sueltos o de versiones anteriores (quedan en el respaldo del código):', '¿Borrarlos?'),
    archives: await ask(extras.archives, 'Comprimidos (NO entran en el respaldo: si se borran, no se recuperan):', '¿Borrarlos para siempre?'),
  };
};

const deploy = async (log, now) => {
  const { config, git, head, pkg } = prepare(log, now);

  log.step('Servidor');
  const remote = createRemote(config);
  const server = parseInspect(remote.run('Revisión del servidor', 'inspect'));
  log.ok('conexión, programas y base');

  const prompter = createPrompter();
  let plan;
  try {
    showSummary({ log, config, git, head, server, plan: buildPlan({ server, manifest: pkg.manifest }) });
    const extras = await askExtras(log, prompter, config, server, pkg.manifest);
    plan = buildPlan({ server, manifest: pkg.manifest, extras });
    if (!await prompter.confirm(`¿Desplegar ${head.slice(0, 7)} a producción?`)) {
      log.info('Cancelado: el servidor no se tocó.');
      return;
    }
  } finally {
    prompter.close();
  }

  const deployToServer = createServerDeploy({ log, remote, git, waitForHealth, config, now });
  await deployToServer({ pkg, server, plan });
  log.step(`Listo: ${head.slice(0, 7)} está en producción`);
  log.info(`   Registro: ${path.relative(REPO, log.file)}`);
};

const runDeploy = async () => {
  const now = new Date();
  const log = createLogger(path.join(DEPLOY, 'logs', `${stamp(now)}-deploy.log`));
  try {
    await deploy(log, now);
  } catch (err) {
    if (err instanceof DeployError) {
      log.error(err.message);
      if (err.hint) log.info(`   ${err.hint}`);
    } else {
      log.error(`Falla inesperada: ${err.stack ?? err}`);
    }
    log.info(`\n${err.state ?? 'El servidor no se tocó.'}`);
    log.info(`   Registro: ${path.relative(REPO, log.file)}`);
    process.exitCode = 1;
  }
};

module.exports = { runDeploy };
