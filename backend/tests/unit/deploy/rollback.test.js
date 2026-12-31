// tests/unit/deploy/rollback.test.js
// Regresar a una versión anterior y restaurar la base: qué respaldo se usa,
// los avisos y los pasos, con un servidor de mentira (spec 20, T4).
const {
  parseArgs, parseBackups, chooseCodeBackup, chooseDatabaseBackup, buildRollbackPlan, dateOf,
  codeSummary, databaseSummary, createRollback,
} = require('../../../../deploy/lib/rollback');
const { DeployError } = require('../../../../deploy/lib/errors');

const NOW = new Date('2026-12-31T20:05:00Z'); // 14:05 en México
const OLD = 'b'.repeat(40);
const NEW = 'a'.repeat(40);

// Producción: NEW, que se desplegó sobre OLD, que se desplegó sobre la inicial
const OLD_LIST = {
  releaseId: '20261230-0900-bbbbbbb', commit: OLD, lock: 'lock-old', status: 'ok', backup: '20261230-0900-inicial',
  app: ['RELEASE', 'app.js', 'migrations/001-a.sql', 'old.js'], web: ['assets/old.js', 'index.html'],
};
const CURRENT = {
  releaseId: '20261231-1000-aaaaaaa', commit: NEW, lock: 'lock-new', status: 'ok', backup: '20261231-1000-bbbbbbb',
  app: ['RELEASE', 'app.js', 'migrations/001-a.sql', 'migrations/002-b.sql', 'new.js'], web: ['assets/new.js', 'index.html'],
};
const SERVER = {
  db: { host: 'localhost', name: 'pos' }, lock: 'file-new', release: NEW, current: CURRENT,
  files: { app: [...CURRENT.app, 'manual.js'], web: [...CURRENT.web, 'robots.txt'] },
};
const TO_OLD = {
  id: '20261231-1000-bbbbbbb', lock: 'file-old',
  meta: { id: '20261231-1000-bbbbbbb', commit: OLD, app: OLD_LIST.app, web: OLD_LIST.web, current: OLD_LIST },
};
const TO_FIRST = {
  id: '20261230-0900-inicial', lock: 'file-first',
  meta: { id: '20261230-0900-inicial', commit: null, app: ['app.js', 'gone.js'], web: ['index.html'], current: null },
};
const BACKUPS = { code: [TO_OLD, TO_FIRST], db: [{ id: TO_OLD.id, size: 10 }] };

describe('parseArgs', () => {
  it('goes to the previous version, to a given backup, or restores the database', () => {
    expect(parseArgs([])).toEqual({ mode: 'code', id: null });
    expect(parseArgs(['20261231-1000-x'])).toEqual({ mode: 'code', id: '20261231-1000-x' });
    expect(parseArgs(['--restore-db', '20261231-1000-x'])).toEqual({ mode: 'database', id: '20261231-1000-x' });
  });

  it.each([[['--restore-db']], [['--otra']], [['a', 'b']], [['--restore-db', '--x']], [['a', '--restore-db']]])(
    'does not guess with %j', (args) => {
      expect(() => parseArgs(args)).toThrow('No se entiende lo que se pidió.');
    });
});

describe('choosing the backup', () => {
  it('reads the list of the server, the newest first', () => {
    const line = (b) => `code\t${b.id}\t${b.lock}\t${Buffer.from(JSON.stringify(b.meta)).toString('base64')}`;
    const text = [line(TO_FIRST), line(TO_OLD), 'db\t20261230-0900-inicial\t5', `db\t${TO_OLD.id}\t10`].join('\n');
    expect(parseBackups(text)).toEqual({ code: [TO_OLD, TO_FIRST], db: [{ id: TO_OLD.id, size: 10 }, { id: TO_FIRST.id, size: 5 }] });
    expect(parseBackups('')).toEqual({ code: [], db: [] });
  });

  it('by default, takes what was there before the deploy in production', () => {
    expect(chooseCodeBackup(BACKUPS, SERVER)).toBe(TO_OLD);
    expect(chooseCodeBackup(BACKUPS, { ...SERVER, current: OLD_LIST })).toBe(TO_FIRST);
  });

  it('does not take a newer backup of a version that was already undone', () => {
    const undone = { id: '20261231-1200-ccccccc', lock: 'x', meta: { ...TO_OLD.meta, commit: 'c'.repeat(40) } };
    expect(chooseCodeBackup({ ...BACKUPS, code: [undone, ...BACKUPS.code] }, SERVER)).toBe(TO_OLD);
  });

  it('takes the given one', () => {
    expect(chooseCodeBackup(BACKUPS, SERVER, TO_FIRST.id)).toBe(TO_FIRST);
    expect(chooseDatabaseBackup(BACKUPS, TO_OLD.id)).toEqual({ id: TO_OLD.id, size: 10 });
  });

  it('stops, and says which ones there are, when it is not saved', () => {
    const errorOf = (action) => { try { action(); } catch (err) { return err; } return null; };
    const code = errorOf(() => chooseCodeBackup(BACKUPS, SERVER, 'nada'));
    expect(code.message).toBe('No está guardado el respaldo del código nada.');
    expect(code.hint).toBe(`Hay estos: ${TO_OLD.id}, ${TO_FIRST.id}`);
    expect(errorOf(() => chooseDatabaseBackup({ code: [], db: [] }, 'nada')).hint).toBe('Todavía no hay ninguno.');
    expect(() => chooseCodeBackup(BACKUPS, { ...SERVER, current: null })).toThrow('No hay un despliegue que deshacer');
  });
});

describe('buildRollbackPlan', () => {
  const plan = buildRollbackPlan(SERVER, TO_OLD);

  it('deletes only what the deploys put and that version did not have', () => {
    expect(plan.remove).toEqual({ app: ['migrations/002-b.sql', 'new.js'], web: ['assets/new.js'] });
  });

  it('backs up what is in production, not the files of others', () => {
    expect(plan.save).toEqual({ app: CURRENT.app, web: CURRENT.web });
  });

  it('backs up a file of others that the old version replaces', () => {
    const server = { ...SERVER, files: { ...SERVER.files, app: [...SERVER.files.app, 'old.js'] } };
    expect(buildRollbackPlan(server, TO_OLD).save.app).toContain('old.js');
  });

  it('never deletes a protected file, even if a list has it', () => {
    const server = {
      ...SERVER, current: { ...CURRENT, app: [...CURRENT.app, 'storage/r.pdf'] },
      files: { ...SERVER.files, app: [...SERVER.files.app, 'storage/r.pdf'] },
    };
    expect(buildRollbackPlan(server, TO_OLD).remove.app).not.toContain('storage/r.pdf');
  });

  it('says which migrations came with what is undone', () => {
    expect(plan.migrations).toEqual(['002-b.sql']);
    expect(buildRollbackPlan({ ...SERVER, current: OLD_LIST }, TO_OLD).migrations).toEqual([]);
  });

  it('installs the dependencies only when they change', () => {
    const with_ = (current, meta) => buildRollbackPlan(
      { ...SERVER, current: { ...CURRENT, ...current } }, { ...TO_OLD, ...meta }).dependencies;
    expect(with_({}, {})).toBe(true);
    expect(with_({ lock: 'lock-old' }, {})).toBe(false);
    expect(with_({ lock: 'lock-old', status: 'installing' }, {})).toBe(true);
    // Sin la lista de esa versión, compara los archivos
    expect(buildRollbackPlan(SERVER, TO_FIRST).dependencies).toBe(true);
    expect(buildRollbackPlan({ ...SERVER, lock: 'file-first' }, TO_FIRST).dependencies).toBe(false);
  });

  it('while it goes back, the list has the files of both versions', () => {
    expect(plan.installing).toMatchObject({ status: 'installing', commit: NEW, backup: CURRENT.backup });
    expect(plan.installing.app).toEqual(expect.arrayContaining(['new.js', 'old.js']));
  });

  it('from the version before the first deploy, uses the list of the version it goes to', () => {
    const server = { ...SERVER, release: null, current: null, files: { app: ['app.js'], web: ['index.html'] } };
    const forward = buildRollbackPlan(server, TO_OLD);
    expect(forward.installing).toMatchObject({ status: 'installing', commit: OLD, app: OLD_LIST.app });
    expect(forward.remove).toEqual({ app: [], web: [] });
    // Si se corta y se repite, vuelve a instalar las dependencias
    expect(buildRollbackPlan({ ...server, lock: TO_OLD.lock, current: forward.installing }, TO_OLD).dependencies).toBe(true);
    expect(buildRollbackPlan(server, TO_FIRST).installing).toBeNull();
  });
});

describe('codeSummary', () => {
  const summary = (server, backup, backups = BACKUPS) => codeSummary({
    serverName: 's', server, backup, backups, plan: buildRollbackPlan(server, backup),
    describe: (commit) => (commit ? commit.slice(0, 7) : 'la inicial'),
  });

  it('says which version stays', () => {
    const text = summary(SERVER, TO_OLD);
    expect(text).toContain('En producción:  aaaaaaa');
    expect(text).toContain('Va a quedar:    bbbbbbb');
    expect(text).toContain('Archivos:       6 se restauran y 3 se borran');
    expect(text).toContain('20261230-0900-inicial  la inicial');
  });

  it('warns about the migrations and gives the command to restore the database', () => {
    const text = summary(SERVER, TO_OLD);
    expect(text).toContain('lo que se deshace trajo 1: 002-b.sql');
    expect(text).toContain('La base NO se toca.');
    expect(text).toContain(`npm run rollback -- --restore-db ${TO_OLD.id}`);
  });

  it('says when the backup of the database is not there anymore', () => {
    const text = summary(SERVER, TO_OLD, { ...BACKUPS, db: [] });
    expect(text).toContain('Ya no está guardado el respaldo de la base de ese momento.');
    expect(text).not.toContain('--restore-db');
  });

  it('does not talk about the database without migrations', () => {
    const text = summary({ ...SERVER, current: { ...CURRENT, app: OLD_LIST.app } }, TO_OLD);
    expect(text).toContain('Migraciones:    ninguna que deshacer');
    expect(text).not.toContain('--restore-db');
  });

  it('warns when that version comes from a deploy that was cut', () => {
    const cut = { ...TO_OLD, meta: { ...TO_OLD.meta, current: { ...OLD_LIST, status: 'installing' } } };
    expect(summary(SERVER, cut)).toContain('es de un despliegue que no terminó');
    expect(summary(SERVER, TO_OLD)).not.toContain('no terminó');
  });
});

describe('databaseSummary', () => {
  const summary = (id, release = NEW) => databaseSummary({ serverName: 's', server: { ...SERVER, release }, backup: { id } });

  it('says what is lost and since when', () => {
    expect(dateOf('20261231-1405-abc')).toBe('31/12/2026 14:05');
    const text = summary('20261231-1405-aaaaaaa');
    expect(text).toContain('se pierde TODO lo registrado desde el 31/12/2026 14:05: ventas, compras, abonos');
    expect(text).toContain('Antes de restaurar se respalda la base como está.');
    expect(text).not.toContain('vuelve a aplicar sus migraciones');
  });

  it('warns when another version is in production, because it applies its migrations again', () => {
    expect(summary('20261231-1405-bbbbbbb')).toContain('El respaldo es de cuando estaba la versión bbbbbbb, y en producción está aaaaaaa');
    expect(summary('20261231-1405-inicial')).toContain('la versión de antes del primer despliegue');
    expect(summary('20261231-1405-inicial', null)).not.toContain('vuelve a aplicar');
    expect(summary('20261231-1405-antesderestaurar')).not.toContain('vuelve a aplicar');
  });
});

// fail: { paso: mensaje }; health: lo que da la comprobación
const run = async (action, { server = SERVER, backup = TO_OLD, fail = {}, health = null } = {}) => {
  const steps = [];
  const args = {};
  const expected = [];
  const say = () => {};
  const rollback = createRollback({
    log: { step: say, ok: say, info: say, warn: say, error: say }, now: NOW, config: { healthUrl: 'x' },
    remote: {
      run: (what, fn, list = []) => {
        steps.push(fn);
        args[fn] = list;
        if (fail[fn]) throw new DeployError(`${what}: ${fail[fn]}`);
        return '1K';
      },
    },
    waitForHealth: async (url, commit) => { steps.push('health'); expected.push(commit); return health; },
  });
  let error = null;
  let result = null;
  try {
    result = await rollback[action]({ server, backup, plan: action === 'code' ? buildRollbackPlan(server, backup) : undefined });
  } catch (err) { error = err; }
  return { steps, args, expected, error, result };
};

describe('going back to a version', () => {
  it('backs up the code, restores the other one and checks it, without touching the database', async () => {
    const { steps, args, expected, error, result } = await run('code');

    expect(error).toBeNull();
    expect(steps).toEqual(['backup_code', 'restore_code', 'install_modules', 'restart_app', 'health', 'finish', 'add_history']);
    expect(args.backup_code[0]).toBe('20261231-1405-aaaaaaa');
    expect(JSON.parse(args.backup_code[3])).toMatchObject({ commit: NEW, current: CURRENT });
    expect(args.restore_code.slice(0, 3)).toEqual([TO_OLD.id, ['migrations/002-b.sql', 'new.js'], ['assets/new.js']]);
    expect(expected).toEqual([OLD]);
    expect(JSON.parse(args.finish[0])).toEqual(OLD_LIST);
    expect(args.add_history[0]).toMatch(/\tregreso$/);
    expect(result).toEqual({ beforeId: '20261231-1405-aaaaaaa' });
  });

  it('goes back to the version before the first deploy, without a list', async () => {
    const { args, expected } = await run('code', { backup: TO_FIRST });
    expect(expected).toEqual([null]);
    expect(args.finish).toEqual(['']);
  });

  it('changes nothing if the backup fails', async () => {
    const { steps, error } = await run('code', { fail: { backup_code: 'sin espacio' } });
    expect(steps).toEqual(['backup_code']);
    expect(error.state).toBe('Producción no cambió: sigue la versión de antes.');
  });

  it('when the check fails, says how to go on and leaves the list as unfinished', async () => {
    const { steps, error } = await run('code', { health: 'la app respondió 500' });
    expect(steps).not.toContain('finish');
    expect(error.message).toBe('La comprobación falló: la app respondió 500.');
    expect(error.state).toContain(`  npm run rollback -- ${TO_OLD.id}`);
    expect(error.state).toContain('  npm run rollback -- 20261231-1405-aaaaaaa');
    expect(error.state).toContain(`npm run rollback -- --restore-db ${TO_OLD.id}`);
  });
});

describe('restoring the database', () => {
  const backup = { id: TO_OLD.id, size: 10 };
  const BEFORE = '20261231-1405-antesderestaurar';

  it('backs up the database as it is, restores and checks the app, without touching the code', async () => {
    const { steps, args, expected, result } = await run('database', { backup });
    expect(steps).toEqual(['backup_db', 'restore_db', 'restart_app', 'health', 'add_history']);
    expect(args.backup_db).toEqual([BEFORE]);
    expect(args.restore_db).toEqual([TO_OLD.id, BEFORE]);
    expect(expected).toEqual([NEW]);
    expect(result).toEqual({ beforeId: BEFORE });
  });

  it('does not restore if the backup of the database as it is fails', async () => {
    const { steps, error } = await run('database', { backup, fail: { backup_db: 'x' } });
    expect(steps).toEqual(['backup_db']);
    expect(error.state).toBe('La base no cambió.');
  });

  it('when it fails, gives the command to return to the database of before', async () => {
    const { steps, error } = await run('database', { backup, fail: { restore_db: 'La base quedó como estaba.' } });
    expect(steps).toEqual(['backup_db', 'restore_db', 'add_history']);
    expect(error.message).toContain('La base quedó como estaba.');
    expect(error.state).toContain(`  npm run rollback -- --restore-db ${BEFORE}`);
  });
});
