// deploy/lib/git.js
// Lo que el despliegue le pregunta a git del repositorio
const { capture } = require('./exec');
const { DeployError } = require('./errors');

const git = (repoRoot, args) => {
  try {
    return capture('git', args, { cwd: repoRoot });
  } catch (err) {
    const detail = (err.stderr || err.message || '').toString().trim().split('\n')[0];
    throw new DeployError(`Falló "git ${args[0]}": ${detail}`);
  }
};

const lines = (text) => text.split('\n').map(l => l.trim()).filter(Boolean);

const createGit = (repoRoot) => ({
  branch:     () => git(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']),
  dirtyFiles: () => lines(git(repoRoot, ['status', '--porcelain'])),
  fetchMain:  () => git(repoRoot, ['fetch', '--quiet', 'origin', 'main']),
  commitOf:   (ref) => git(repoRoot, ['rev-parse', '--verify', `${ref}^{commit}`]),
  hasCommit:  (ref) => {
    try { capture('git', ['cat-file', '-e', `${ref}^{commit}`], { cwd: repoRoot }); return true; } catch { return false; }
  },
  subject:    (commit) => git(repoRoot, ['log', '-1', '--format=%s', commit]),
  commits:    (from, to) => lines(git(repoRoot, ['log', '--format=%h %s', `${from}..${to}`])),
  // Cambios entre dos commits, como "M\tbackend/app.js" (o "R100\tviejo\tnuevo")
  changes:    (from, to) => lines(git(repoRoot, ['diff', '--name-status', from, to])),
  // Archivos de una carpeta en un commit, con su ruta completa
  files:      (commit, dir) => lines(git(repoRoot, ['ls-tree', '-r', '--name-only', commit, '--', dir])),
  tag:        (name, commit) => git(repoRoot, ['tag', name, commit]),
  pushTag:    (name) => git(repoRoot, ['push', '--quiet', 'origin', `refs/tags/${name}`]),
  // tar con esos archivos del commit, con los saltos de línea de Linux
  archive:    (commit, out, paths) =>
    git(repoRoot, ['-c', 'core.autocrlf=false', 'archive', '--format=tar', '-o', out, commit, '--', ...paths]),
});

module.exports = { createGit };
