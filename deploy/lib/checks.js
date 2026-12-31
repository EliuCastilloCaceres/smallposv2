// deploy/lib/checks.js
// Lo que debe cumplir el repositorio antes de desplegar
// (specs/20-despliegue-con-un-comando.md, requisito 3). Si algo falla, el
// servidor no se toca.
const MAX_LISTED = 10;

// Mensajes en español de lo que impide desplegar; vacío si se puede
const repoProblems = ({ branch, dirtyFiles, head, remoteHead }) => {
  const problems = [];
  if (branch !== 'main') problems.push(`Estás en la rama "${branch}": solo se despliega main.`);
  if (dirtyFiles.length) {
    const listed = dirtyFiles.slice(0, MAX_LISTED).map(f => `    ${f}`);
    if (dirtyFiles.length > MAX_LISTED) listed.push(`    … y ${dirtyFiles.length - MAX_LISTED} más`);
    problems.push(`Hay cambios sin commit:\n${listed.join('\n')}`);
  }
  if (branch === 'main' && head !== remoteHead) {
    problems.push('main no es igual a origin/main: haz push (o pull) para que lo que se despliega esté en GitHub.');
  }
  return problems;
};

module.exports = { repoProblems };
