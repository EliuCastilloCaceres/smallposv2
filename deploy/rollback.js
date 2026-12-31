// deploy/rollback.js
// npm run rollback: regresa producción a una versión anterior, o restaura la
// base con --restore-db. Ver specs/20-despliegue-con-un-comando.md.
require('./lib/runRollback').runRollback(process.argv.slice(2));
