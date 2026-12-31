// deploy/lib/summary.js
// Resumen que se muestra antes de subir (specs/20-despliegue-con-un-comando.md,
// requisito 6). Lo que todavía no se sabe llega como null: por ejemplo, en el
// primer despliegue no se conoce el commit de producción.
const { reachesProduction } = require('./packageFiles');

const MAX_LISTED = 15;
const STATUS = { A: 'nuevo', M: 'cambia', D: 'se borra', R: 'se renombra', C: 'se copia', T: 'cambia' };
const MIGRATION = /^backend\/migrations\/[^/]+\.sql$/;

// "M\tbackend/app.js" o "R100\tviejo\tnuevo" → { status, file, from }
const parseChange = (line) => {
  const [code, ...paths] = line.split('\t');
  return { status: STATUS[code[0]] ?? code, file: paths[paths.length - 1], from: paths.length > 1 ? paths[0] : null };
};

const productionChanges = (lines) =>
  lines.map(parseChange).filter(c => reachesProduction(c.file) || (c.from !== null && reachesProduction(c.from)));

const newMigrations = (lines) =>
  lines.map(parseChange).filter(c => c.status === 'nuevo' && MIGRATION.test(c.file)).map(c => c.file.split('/').pop()).sort();

const lockChanged = (lines) => lines.map(parseChange).some(c => c.file === 'backend/package-lock.json');

const short = (commit) => commit.slice(0, 7);

const list = (items) => [
  ...items.slice(0, MAX_LISTED).map(i => `                    ${i}`),
  ...(items.length > MAX_LISTED ? [`                    … y ${items.length - MAX_LISTED} más`] : []),
];

const buildSummary = ({ server, production, target, commits, changes, migrations, dependencies, database }) => {
  const out = ['Resumen del despliegue', `  Servidor:         ${server}`];

  out.push(production
    ? `  En producción:    ${short(production.commit)} · ${production.releaseId}`
    : '  En producción:    no se sabe: es el primer despliegue con este comando');
  out.push(`  Se despliega:     ${short(target.commit)} · ${target.subject}`);

  if (commits) {
    out.push(`  Commits nuevos:   ${commits.length}`, ...list(commits));
  }

  if (changes) {
    out.push(`  Archivos:         ${changes.length === 0 ? 'ninguno cambia en producción' : `${changes.length} cambian`}`);
    out.push(...list(changes.map(c => `${c.status.padEnd(12)}${c.from ? `${c.from} → ` : ''}${c.file}`)));
  } else {
    out.push('  Archivos:         se sube todo el paquete');
  }

  if (migrations === null) out.push('  Migraciones:      las que le falten a la base; la app las aplica al arrancar');
  else if (migrations.length === 0) out.push('  Migraciones:      ninguna');
  else out.push(`  Migraciones:      ${migrations.length}`, ...list(migrations));

  if (dependencies === null) out.push('  Dependencias:     se instalan, porque no se sabe cuáles hay en producción');
  else out.push(`  Dependencias:     ${dependencies ? 'cambian: se instalan' : 'no cambian'}`);

  out.push(database
    ? `  Base a respaldar: ${database.name} en ${database.host}`
    : '  Base a respaldar: se consulta en el servidor');

  return out.join('\n');
};

module.exports = { parseChange, productionChanges, newMigrations, lockChanged, buildSummary };
