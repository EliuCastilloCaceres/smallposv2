// deploy/lib/log.js
// Mensajes del despliegue: en la consola y, con la hora, en un archivo de
// deploy/logs/ (specs/20-despliegue-con-un-comando.md, requisito 20).
const fs   = require('fs');
const path = require('path');

const createLogger = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const write = (level, message) =>
    fs.appendFileSync(file, message.split('\n').map(l => `${new Date().toISOString()} ${level.padEnd(5)} ${l}\n`).join(''));
  const out = (level, prefix, message, print = console.log) => {
    write(level, message);
    print(prefix ? `${prefix} ${message}` : message);
  };
  return {
    file,
    step:  (message) => out('STEP', '\n>>', message),
    ok:    (message) => out('OK', '   ok:', message),
    info:  (message) => out('INFO', '', message),
    warn:  (message) => out('WARN', '   aviso:', message),
    error: (message) => out('ERROR', '   error:', message, console.error),
  };
};

module.exports = { createLogger };
