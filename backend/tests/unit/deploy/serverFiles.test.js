// tests/unit/deploy/serverFiles.test.js
// Qué se pone, se borra, se respalda y se conserva en el servidor (spec 20, T3).
const {
  PROTECTED, parseInspect, firstDeployExtras, buildPlan, savedToPrune,
} = require('../../../../deploy/lib/serverFiles');

const COMMIT = 'a'.repeat(40);
const MANIFEST = {
  releaseId: '20261231-1405-aaaaaaa', commit: COMMIT, lock: 'lock-new',
  app: ['RELEASE', 'app.js', 'index.js', 'migrations/021-x.sql', 'package-lock.json', 'src/a.js'],
  web: ['assets/index-new.js', 'index.html'],
};
const CURRENT = {
  releaseId: '20261230-0900-bbbbbbb', commit: 'b'.repeat(40), lock: 'lock-old', status: 'ok',
  app: ['RELEASE', 'app.js', 'index.js', 'package-lock.json', 'src/a.js', 'src/old.js'],
  web: ['assets/index-old.js', 'index.html'],
};

const serverWith = ({ app, web, ...rest }) => ({
  db: { host: 'localhost', name: 'pos' }, lock: 'lock-old', release: null, current: null, ...rest,
  files: { app, web },
});

// Un servidor antes del primer despliegue. Lo que nunca se toca no debería
// llegar (server.sh no lo lista), pero si llega tampoco se borra.
const FIRST = serverWith({
  app: ['app.js', 'backup.zip', 'index.js', 'package-lock.json', 'src/a.js', 'src/gone.js', 'stderr.log', 'storage/r.pdf'],
  web: ['.htaccess', 'api/.htaccess', 'assets/index-old.js', 'index.html', 'legacy.zip'],
});
const NEXT = serverWith({
  app: ['RELEASE', 'app.js', 'index.js', 'manual.js', 'package-lock.json', 'src/a.js', 'src/old.js'],
  web: ['assets/index-old.js', 'index.html', 'robots.txt'],
  release: CURRENT.commit, current: CURRENT,
});

describe('parseInspect', () => {
  it('reads the database, the versions, the files with their sizes and the list of the last deploy', () => {
    const server = parseInspect([
      'db\tlocalhost\tpos', 'lock\tabc', `release\t${COMMIT}`,
      `current\t${Buffer.from(JSON.stringify(CURRENT)).toString('base64')}`,
      'app\t10\tsrc/b.js', 'app\t20\tapp.js', 'web\t30\tcon espacio.txt',
    ].join('\n'));

    expect(server).toMatchObject({
      db: { host: 'localhost', name: 'pos' }, lock: 'abc', release: COMMIT, current: CURRENT,
      files: { app: ['app.js', 'src/b.js'], web: ['con espacio.txt'] },
      sizes: { app: { 'app.js': 20, 'src/b.js': 10 }, web: { 'con espacio.txt': 30 } },
    });
  });

  it('leaves in null what the server does not have', () => {
    expect(parseInspect('db\tlocalhost\tpos')).toMatchObject({ lock: null, release: null, current: null });
  });

  it('stops when the answer has no database', () => {
    expect(() => parseInspect('hola')).toThrow('El servidor no dio los datos que se esperaban.');
  });
});

describe('first deploy', () => {
  it('asks about the files that the package does not bring, with the archives apart, and never about the protected ones', () => {
    expect(firstDeployExtras(FIRST, MANIFEST)).toEqual({
      files:    { app: ['src/gone.js'], web: ['assets/index-old.js'] },
      archives: { app: ['backup.zip'], web: ['legacy.zip'] },
    });
  });

  it('asks nothing when a deploy already left its list', () => {
    expect(firstDeployExtras(NEXT, MANIFEST)).toBeNull();
  });

  it('deletes nothing without an answer', () => {
    const plan = buildPlan({ server: FIRST, manifest: MANIFEST });
    expect(plan.remove).toEqual({ app: [], web: [] });
    expect(plan.archives).toEqual({ app: [], web: [] });
  });

  it('deletes what was accepted, and backs up everything except the archives', () => {
    const extras = firstDeployExtras(FIRST, MANIFEST);
    const plan = buildPlan({ server: FIRST, manifest: MANIFEST, extras });

    expect(plan.remove).toEqual({ app: ['src/gone.js'], web: ['assets/index-old.js'] });
    expect(plan.archives).toEqual({ app: ['backup.zip'], web: ['legacy.zip'] });
    expect(plan.backup.app).toEqual(expect.arrayContaining(['app.js', 'index.js', 'src/a.js', 'src/gone.js']));
    expect([...plan.backup.app, ...plan.backup.web].filter(f => f.endsWith('.zip'))).toEqual([]);
  });

  it('only one of the two answers can be yes', () => {
    const { archives } = firstDeployExtras(FIRST, MANIFEST);
    const plan = buildPlan({ server: FIRST, manifest: MANIFEST, extras: { files: null, archives } });
    expect(plan.remove).toEqual({ app: [], web: [] });
    expect(plan.archives.app).toEqual(['backup.zip']);
  });
});

describe('next deploys', () => {
  const plan = buildPlan({ server: NEXT, manifest: MANIFEST });

  it('deletes only what the last deploy put and is no longer in the package', () => {
    expect(plan.remove).toEqual({ app: ['src/old.js'], web: ['assets/index-old.js'] });
    expect(plan.archives).toEqual({ app: [], web: [] });
  });

  it('backs up what it replaces or deletes, not the files of others', () => {
    expect(plan.backup.app).toEqual(['RELEASE', 'app.js', 'index.js', 'package-lock.json', 'src/a.js', 'src/old.js']);
    expect(plan.backup.web).toEqual(['assets/index-old.js', 'index.html']);
  });

  it('backs up a file of others that the package replaces, and gives it back instead of deleting it', () => {
    const manifest = { ...MANIFEST, web: [...MANIFEST.web, 'robots.txt'] };
    const withRobots = buildPlan({ server: NEXT, manifest });
    expect(withRobots.backup.web).toContain('robots.txt');
    expect(withRobots.undoRemove.web).toEqual(['assets/index-new.js']);
  });

  it('to go back, deletes only what the package added', () => {
    expect(plan.undoRemove).toEqual({ app: ['migrations/021-x.sql'], web: ['assets/index-new.js'] });
  });

  it('does not try to back up or delete a file that someone already deleted', () => {
    const server = { ...NEXT, files: { ...NEXT.files, app: NEXT.files.app.filter(f => f !== 'src/old.js') } };
    const other = buildPlan({ server, manifest: MANIFEST });
    expect(other.remove.app).toEqual([]);
    expect(other.backup.app).not.toContain('src/old.js');
  });

  it('while it installs, the list also has what is about to be deleted', () => {
    expect(plan.installing).toMatchObject({ status: 'installing', commit: COMMIT });
    expect(plan.installing.app).toEqual(expect.arrayContaining(['migrations/021-x.sql', 'src/old.js']));
    expect(plan.installed).toEqual({ ...MANIFEST, status: 'ok' });
  });

  it('after a deploy that was cut, still deletes what was left', () => {
    const server = { ...NEXT, current: plan.installing };
    expect(buildPlan({ server, manifest: MANIFEST }).remove.app).toEqual(['src/old.js']);
  });
});

describe('protected files', () => {
  it('stops if the package brings one', () => {
    expect(() => buildPlan({ server: NEXT, manifest: { ...MANIFEST, web: ['.htaccess', 'index.html'] } }))
      .toThrow('El paquete trae archivos que el despliegue nunca toca: web/.htaccess');
    expect(() => buildPlan({ server: NEXT, manifest: { ...MANIFEST, app: ['public/images/a.png'] } }))
      .toThrow(/app\/public\/images\/a\.png/);
  });

  it('never deletes one, even if a list has it', () => {
    const current = { ...CURRENT, app: [...CURRENT.app, 'storage/r.pdf'], web: [...CURRENT.web, 'api/.htaccess'] };
    const server = { ...NEXT, current, files: { app: [...NEXT.files.app, 'storage/r.pdf'], web: [...NEXT.files.web, 'api/.htaccess'] } };
    const { remove } = buildPlan({ server, manifest: MANIFEST });
    expect(remove).toEqual({ app: ['src/old.js'], web: ['assets/index-old.js'] });
  });

  it('are the ones of the spec', () => {
    expect(PROTECTED).toEqual({
      app: ['.env', 'public', 'storage', 'node_modules', 'tmp', 'stderr.log'],
      web: ['.htaccess', 'api', '.well-known', 'cgi-bin'],
    });
  });
});

describe('dependencies', () => {
  const dependencies = (server, lock = 'lock-new') => buildPlan({ server, manifest: { ...MANIFEST, lock } }).dependencies;

  it('are installed only when package-lock.json changes', () => {
    expect(dependencies(NEXT)).toBe(true);
    expect(dependencies(NEXT, 'lock-old')).toBe(false);
  });

  it('in the first deploy, compares with the file of the server', () => {
    expect(dependencies(FIRST)).toBe(true);
    expect(dependencies(FIRST, 'lock-old')).toBe(false);
  });

  it('are always installed after a deploy that was cut', () => {
    expect(dependencies({ ...NEXT, current: { ...CURRENT, status: 'installing' } }, 'lock-old')).toBe(true);
  });
});

describe('savedToPrune', () => {
  const ids = (n) => Array.from({ length: n }, (_, i) => `202612${String(i + 10)}-0900-abcdef${i}`);
  const text = (kind, list) => list.map(id => `${kind}\t${id}`);

  it('keeps the newest ones: as many packages as code backups', () => {
    const saved = [...text('code', ids(7)), ...text('db', ids(12)), ...text('package', ids(6))].reverse().join('\n');
    expect(savedToPrune(saved, { code: 5, db: 10 })).toEqual({ code: ids(2), db: ids(2), package: ids(1) });
  });

  it('deletes nothing when there are few, or none', () => {
    expect(savedToPrune(text('code', ids(5)).join('\n'), { code: 5, db: 10 })).toEqual({ code: [], db: [], package: [] });
    expect(savedToPrune('', { code: 5, db: 10 })).toEqual({ code: [], db: [], package: [] });
  });

  it('never deletes nor counts what does not have the name of a backup', () => {
    const saved = ['db\tmi-respaldo-manual', ...text('db', ids(3))].join('\n');
    expect(savedToPrune(saved, { code: 5, db: 2 }).db).toEqual(ids(1));
  });
});
