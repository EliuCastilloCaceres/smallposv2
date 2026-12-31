// deploy/lib/remote.js
// Conexión al servidor por SSH, con llave (specs/20-despliegue-con-un-comando.md,
// requisito 2). Cada paso es una función de deploy/server/server.sh: se manda
// el archivo completo por la entrada de "bash -s", así no queda nada instalado
// en el servidor y siempre corre la versión de esta PC.
const fs   = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { DeployError } = require('./errors');
const { PROTECTED } = require('./serverFiles');

const SERVER_SCRIPT = path.join(__dirname, '../server/server.sh');
const SSH_FAILED = 255;

// En Windows, el ssh del sistema, igual desde PowerShell que desde Git Bash
const sshCommand = () => {
  const system = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
  return process.platform === 'win32' && fs.existsSync(system) ? system : 'ssh';
};

const sshArgs = ({ host, port, user, identityFile }) => [
  '-p', String(port),
  // Sin preguntas: si falta la llave o no se conoce el servidor, falla
  '-o', 'BatchMode=yes',
  '-o', 'ConnectTimeout=15',
  // Si la conexión se cae a medio paso, se nota en un minuto
  '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4',
  ...(identityFile ? ['-i', identityFile, '-o', 'IdentitiesOnly=yes'] : []),
  `${user}@${host}`,
];

// Texto para bash, sin que nada adentro se interprete
const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

// Las listas de archivos van como un texto con una ruta por línea
const toArg = (value) => quote(Array.isArray(value) ? value.join('\n') : value);

const buildScript = (config, fn, args = [], serverScript = fs.readFileSync(SERVER_SCRIPT, 'utf8')) => [
  `APP_ROOT=${quote(config.appDir)}`,
  `WEB_ROOT=${quote(config.webDir)}`,
  `PROTECTED_APP=(${PROTECTED.app.map(quote).join(' ')})`,
  `PROTECTED_WEB=(${PROTECTED.web.map(quote).join(' ')})`,
  // git puede sacar el archivo con saltos de línea de Windows
  serverScript.replace(/\r\n/g, '\n'),
  // La entrada es este mismo texto: ningún programa del paso debe leerla
  `${[fn, ...args.map(toArg)].join(' ')} < /dev/null`,
  '',
].join('\n');

// Lo que dijo el servidor, sin los avisos de ssh ("** WARNING: …") ni el de
// MariaDB sobre el certificado de una conexión local
const NOISE = /^(\*\* |WARNING: option --ssl-verify-server-cert)|^\s*$/;
const cleanError = (stderr) => (stderr ?? '').split(/\r?\n/).filter(l => !NOISE.test(l)).join('\n').trim();

const connectionHint = (message, { host, port, user }) => {
  if (/Permission denied/i.test(message)) return 'El servidor no aceptó la llave SSH: revisa que esté autorizada en cPanel (SSH Access).';
  if (/Host key verification failed/i.test(message)) return `Conéctate una vez a mano para aceptar el servidor: ssh -p ${port} ${user}@${host}`;
  if (/Shell access is not enabled/i.test(message)) return 'Activa el acceso SSH en cPanel (Manage Shell).';
  return 'Revisa tu conexión a internet y los datos de deploy/config.json.';
};

const createRemote = (config, { spawn = spawnSync } = {}) => {
  const check = (result, what) => {
    if (result.error) throw new DeployError(`${what}: no se pudo correr ssh (${result.error.message}).`);
    if (result.status === 0) return result.stdout ?? '';
    const message = cleanError(result.stderr);
    // 255 o sin código (se cortó): es la conexión, no el paso
    if (result.status === SSH_FAILED || result.status === null || /Shell access is not enabled/i.test(message)) {
      throw new DeployError(`${what}: falló la conexión al servidor.${message ? `\n${message}` : ''}`, { hint: connectionHint(message, config) });
    }
    throw new DeployError(`${what}: ${message || `terminó con el código ${result.status}`}`);
  };

  return {
    // Corre una función de server.sh y regresa lo que imprimió
    run: (what, fn, args) =>
      check(spawn(sshCommand(), [...sshArgs(config), 'bash -s'], {
        input: buildScript(config, fn, args), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      }), what).trimEnd(),

    // Sube el paquete a ~/deploy/packages/<id>.tgz.part; receive_package lo revisa
    upload: (what, file, id) => {
      const input = fs.openSync(file, 'r');
      try {
        check(spawn(sshCommand(), [...sshArgs(config), `cat > ${quote(`deploy/packages/${id}.tgz.part`)}`], {
          stdio: [input, 'pipe', 'pipe'], encoding: 'utf8',
        }), what);
      } finally {
        fs.closeSync(input);
      }
    },
  };
};

module.exports = { createRemote, buildScript, quote, sshArgs, cleanError };
