// deploy/lib/exec.js
// Programas externos (git, tar, docker, npm), siempre sin shell: las rutas de
// esta PC tienen espacios y así no hay que escaparlas.
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { DeployError } = require('./errors');

// Corre un programa y regresa su salida, sin espacios al final
const capture = (cmd, args, { cwd } = {}) =>
  execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
    .trimEnd();

// Corre un programa mostrando su salida; true si terminó bien. Sin env, con el
// ambiente de este proceso.
const stream = (cmd, args, { cwd, env } = {}) => spawnSync(cmd, args, { cwd, env, stdio: 'inherit' }).status === 0;

// En Windows, el tar del sistema (bsdtar): el de Git Bash toma "C:" como
// un servidor remoto y comprime con un gzip que no siempre está
const tarCommand = () =>
  process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

// npm se corre con el mismo Node, desde el npm que lanzó el despliegue
const npmArgs = (args) => {
  const cli = process.env.npm_execpath;
  if (!cli) throw new DeployError('Corre el despliegue con "npm run deploy", desde la raíz del proyecto.');
  return { cmd: process.execPath, args: [cli, ...args] };
};

module.exports = { capture, stream, tarCommand, npmArgs };
