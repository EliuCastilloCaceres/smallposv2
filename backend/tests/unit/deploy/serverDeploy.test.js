// tests/unit/deploy/serverDeploy.test.js
// Los pasos del despliegue en el servidor y en qué orden, con un servidor de
// mentira que solo anota lo que se le pide (spec 20, T3).
const { createServerDeploy } = require('../../../../deploy/lib/serverDeploy');
const { backupIdOf } = require('../../../../deploy/lib/serverSteps');
const { buildPlan } = require('../../../../deploy/lib/serverFiles');
const { DeployError } = require('../../../../deploy/lib/errors');

const NOW = new Date('2026-12-31T20:05:00Z'); // 14:05 en México
const OLD = 'b'.repeat(40);
const NEW = 'a'.repeat(40);
const BACKUP = '20261231-1405-bbbbbbb';
const MANIFEST = { releaseId: '20261231-1405-aaaaaaa', commit: NEW, lock: 'same', app: ['RELEASE', 'app.js', 'new.js'], web: ['index.html'] };
const CURRENT = { releaseId: '20261230-0900-bbbbbbb', commit: OLD, lock: 'same', status: 'ok', app: ['RELEASE', 'app.js', 'old.js'], web: ['index.html'] };
const SERVER = {
  db: { host: 'localhost', name: 'pos' }, lock: 'same', release: OLD, current: CURRENT,
  files: { app: ['RELEASE', 'app.js', 'old.js'], web: ['index.html'] },
};

// fail: { paso: mensaje }; health: respuestas de la comprobación, en orden
const run = async ({ server = SERVER, manifest = MANIFEST, extras = null, fail = {}, health = [null], saved = '', pushFails = false } = {}) => {
  const steps = [];
  const args = {};
  const messages = [];
  const expected = [];
  const listeners = process.listenerCount('SIGINT');
  const say = (message) => messages.push(message);
  const remote = {
    run: (what, fn, list = []) => {
      steps.push(fn);
      args[fn] = list;
      const message = fail[fn]; // se lee una vez: puede fallar solo la primera
      if (message) throw new DeployError(`${what}: ${message}`);
      return fn === 'list_saved' ? saved : '1K';
    },
    upload: () => { steps.push('upload'); if (fail.upload) throw new DeployError(fail.upload); },
  };
  const git = {
    tag: (name, commit) => { steps.push('tag'); args.tag = [name, commit]; },
    pushTag: () => { steps.push('pushTag'); if (pushFails) throw new DeployError('sin red'); },
  };
  const deploy = createServerDeploy({
    log: { step: say, ok: say, info: say, warn: say, error: say }, remote, git, now: NOW,
    waitForHealth: async (url, commit) => { steps.push('health'); expected.push(commit); return health.shift() ?? null; },
    config: { healthUrl: 'https://midominio.com/api/health', keep: { code: 5, db: 10 } },
  });
  let error = null;
  try {
    await deploy({ pkg: { file: 'x.tgz', sha256: 'sha', manifest }, server, plan: buildPlan({ server, manifest, extras }) });
  } catch (err) { error = err; }
  expect(process.listenerCount('SIGINT')).toBe(listeners);
  return { steps, args, error, expected, output: messages.join('\n') };
};

const BEFORE = ['prepare_dirs', 'upload', 'receive_package', 'backup_code', 'backup_db'];
const AFTER  = ['finish', 'list_saved', 'add_history', 'tag', 'pushTag'];

describe('a deploy that goes well', () => {
  it('backs up before changing anything, checks, and closes', async () => {
    const { steps, args, error, expected } = await run();

    expect(error).toBeNull();
    expect(steps).toEqual([...BEFORE, 'install_files', 'restart_app', 'health', ...AFTER]);
    expect(expected).toEqual([NEW]);
    expect(args.receive_package).toEqual([MANIFEST.releaseId, 'sha']);
    expect(args.backup_db).toEqual([BACKUP]);
    expect(args.install_files.slice(0, 5)).toEqual([MANIFEST.releaseId, MANIFEST.app, ['index.html'], ['old.js'], []]);
    expect(JSON.parse(args.install_files[5]).status).toBe('installing');
    // Con el respaldo de lo que había, para "npm run rollback"
    expect(JSON.parse(args.finish[0])).toEqual({ ...MANIFEST, status: 'ok', backup: BACKUP });
    expect(args.tag).toEqual(['prod-20261231-1405', NEW]);
    expect(args.add_history[0]).toMatch(new RegExp(`^\\d{8}-\\d{4}\\t${MANIFEST.releaseId}\\t${NEW}\\tok$`));
  });

  it('saves with the code backup its commit and the list of that deploy', async () => {
    const { args } = await run();
    const [id, app, web, meta] = args.backup_code;

    expect([id, app, web]).toEqual([BACKUP, ['RELEASE', 'app.js', 'old.js'], ['index.html']]);
    expect(JSON.parse(meta)).toEqual({
      id: BACKUP, createdAt: NOW.toISOString(), commit: OLD, app, web, current: CURRENT,
    });
  });

  it('installs the dependencies before the restart, only when they change', async () => {
    const { steps } = await run({ manifest: { ...MANIFEST, lock: 'other' } });
    expect(steps.slice(5, 9)).toEqual(['install_files', 'install_modules', 'restart_app', 'health']);
  });

  it('deletes the old backups only at the end', async () => {
    const saved = Array.from({ length: 6 }, (_, i) => `code\t2026121${i}-0900-abc`).join('\n');
    const { steps, args } = await run({ saved });
    expect(steps.indexOf('prune')).toBeGreaterThan(steps.indexOf('health'));
    expect(args.prune).toEqual([['20261210-0900-abc'], [], []]);
  });

  it('in the first deploy, deletes the archives after the check', async () => {
    const server = { ...SERVER, release: null, current: null, files: { app: ['app.js', 'backup.zip'], web: ['index.html'] } };
    const extras = { files: null, archives: { app: ['backup.zip'], web: [] } };
    const { steps, args } = await run({ server, extras });

    expect(steps.indexOf('delete_extras')).toBeGreaterThan(steps.indexOf('health'));
    expect(args.delete_extras).toEqual([['backup.zip'], []]);
    expect(args.backup_db).toEqual(['20261231-1405-inicial']);
  });

  it('only warns when something fails after the check', async () => {
    const { steps, error, output } = await run({ pushFails: true, fail: { list_saved: 'x' } });
    expect(error).toBeNull();
    expect(steps).not.toContain('restore_code');
    expect(output).toContain('No se pudo subir la etiqueta prod-20261231-1405 a GitHub: sin red');
    expect(output).toContain('No se borraron los respaldos viejos');
  });
});

describe('a deploy that fails before changing anything', () => {
  it.each(['prepare_dirs', 'upload', 'receive_package', 'backup_code', 'backup_db'])('stops at %s', async (step) => {
    const { steps, error } = await run({ fail: { [step]: 'sin espacio' } });

    expect(steps).toEqual(BEFORE.slice(0, BEFORE.indexOf(step) + 1));
    expect(error.message).toContain('sin espacio');
    expect(error.state).toBe('Producción no cambió: sigue la versión de antes.');
  });
});

describe('a deploy that fails after changing something', () => {
  const UNDO = ['restore_code', 'restart_app', 'health', 'finish', 'add_history'];

  it('goes back to the previous code when the check fails, and never restores the database', async () => {
    const { steps, args, error, expected } = await run({ health: ['la app respondió 500', null] });

    expect(steps).toEqual([...BEFORE, 'install_files', 'restart_app', 'health', ...UNDO]);
    expect(expected).toEqual([NEW, OLD]);
    expect(args.restore_code.slice(0, 3)).toEqual([BACKUP, ['new.js'], []]);
    // La lista de antes vuelve solo cuando la versión anterior ya funciona
    expect(JSON.parse(args.restore_code[3])).toMatchObject({ status: 'installing', backup: BACKUP });
    expect(JSON.parse(args.finish[0])).toEqual(CURRENT);
    expect(args.add_history[0]).toContain('fallo');
    expect(error.message).toBe('La comprobación falló: la app respondió 500.');
    expect(error.state).toContain('Producción regresó a la versión anterior y funciona.');
    expect(error.state).toContain(`npm run rollback -- --restore-db ${BACKUP}`);
  });

  it.each(['install_files', 'install_modules', 'restart_app'])('goes back when %s fails', async (step) => {
    let calls = 0;
    // Solo falla la primera vez: al regresar, el mismo paso funciona
    const fail = { get [step]() { calls += 1; return calls <= 1 ? 'se cortó' : undefined; } };
    const { steps, error } = await run({ manifest: { ...MANIFEST, lock: 'other' }, fail });
    expect(steps).toContain('restore_code');
    expect(steps).not.toContain('tag');
    expect(error.message).toContain('se cortó');
  });

  it('installs again the previous dependencies if they had changed', async () => {
    const { steps } = await run({ manifest: { ...MANIFEST, lock: 'other' }, health: ['x', null] });
    expect(steps.slice(-6)).toEqual(['restore_code', 'install_modules', 'restart_app', 'health', 'finish', 'add_history']);
  });

  it('in the first deploy, leaves no list and accepts a version without /api/health', async () => {
    const server = { ...SERVER, release: null, current: null, files: { app: ['app.js'], web: ['index.html'] } };
    const { args, expected } = await run({ server, health: ['x', null] });
    expect(args.restore_code.slice(0, 3)).toEqual(['20261231-1405-inicial', ['RELEASE', 'new.js'], []]);
    expect(args.finish).toEqual(['']);
    expect(expected).toEqual([NEW, null]);
  });

  it('says that production may be broken when it cannot go back', async () => {
    const { steps, error } = await run({ health: ['x'], fail: { restore_code: 'sin conexión' } });
    expect(error.message).toContain('No se pudo regresar solo a la versión anterior. Código anterior: sin conexión');
    expect(error.state).toContain('Producción pudo quedar a medias');
    expect(error.state).toContain('  npm run rollback\n');
    // Sin "finish", la lista sigue diciendo que quedó a medias
    expect(steps).not.toContain('finish');
    expect(error.state).toContain(`~/deploy/backups/code/${BACKUP}`);
  });
});

describe('backupIdOf', () => {
  it('has the date and the commit in production, if it is known', () => {
    expect(backupIdOf(NOW, OLD)).toBe(BACKUP);
    expect(backupIdOf(NOW, null)).toBe('20261231-1405-inicial');
    expect(backupIdOf(NOW, 'dev')).toBe('20261231-1405-inicial');
  });
});
