// deploy/lib/command.js
// Lo que comparten "npm run deploy" y "npm run rollback": el registro, los
// mensajes de error y la conexión (specs/20-despliegue-con-un-comando.md,
// requisito 20).
const path = require('path');
const { stamp } = require('./release');
const { createLogger } = require('./log');
const { createRemote } = require('./remote');
const { parseInspect } = require('./serverFiles');
const { DeployError } = require('./errors');

const REPO   = path.resolve(__dirname, '../..');
const DEPLOY = path.join(REPO, 'deploy');
const CONFIG = path.join(DEPLOY, 'config.json');

const serverText = (config) => `${config.user}@${config.host} (puerto ${config.port})`;

// Corre action({ log, now }) y, si falla, dice qué pasó, cómo quedó el
// servidor y dónde está el registro
const runCommand = async (name, action) => {
  const now = new Date();
  const log = createLogger(path.join(DEPLOY, 'logs', `${stamp(now)}-${name}.log`));
  try {
    await action({ log, now });
  } catch (err) {
    if (err instanceof DeployError) {
      log.error(err.message);
      if (err.hint) log.info(`   ${err.hint}`);
    } else {
      log.error(`Falla inesperada: ${err.stack ?? err}`);
    }
    log.info(`\n${err.state ?? 'El servidor no se tocó.'}`);
    process.exitCode = 1;
  }
  log.info(`   Registro: ${path.relative(REPO, log.file)}`);
};

const connect = (log, config) => {
  log.step('Servidor');
  const remote = createRemote(config);
  const server = parseInspect(remote.run('Revisión del servidor', 'inspect'));
  log.ok('conexión, programas y base');
  return { remote, server };
};

module.exports = { REPO, DEPLOY, CONFIG, serverText, runCommand, connect };
