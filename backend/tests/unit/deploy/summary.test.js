// tests/unit/deploy/summary.test.js
// Qué entra al paquete y el resumen antes de subir (spec 20, T2).
const {
  selectAppFiles, forbiddenFiles, reachesProduction,
} = require('../../../../deploy/lib/packageFiles');
const {
  parseChange, productionChanges, newMigrations, lockChanged, buildSummary,
} = require('../../../../deploy/lib/summary');
const { staleWorkDirs } = require('../../../../deploy/lib/package');

describe('files of the package', () => {
  it('takes only the closed list of the backend', () => {
    expect(selectAppFiles([
      'backend/index.js', 'backend/app.js', 'backend/migrate.js', 'backend/package.json', 'backend/package-lock.json',
      'backend/src/app/x.js', 'backend/migrations/021-x.sql',
      'backend/.env.example', 'backend/dockerfile', 'backend/jest.config.js', 'backend/tests/unit/a.test.js',
      'backend/sql-init/01.sql', 'backend/arbol.txt', 'frontend/src/main.jsx',
    ])).toEqual([
      'app.js', 'index.js', 'migrate.js', 'migrations/021-x.sql', 'package-lock.json', 'package.json', 'src/app/x.js',
    ]);
  });

  it('flags what must never be uploaded', () => {
    expect(forbiddenFiles([
      'src/a.js', '.env', 'src/.env.production', 'node_modules/x/index.js', 'public/images/products/a.png',
      'storage/purchase-receipts/a.pdf', 'tests/a.test.js', 'dumps/prod.sql', 'backend.zip', 'assets/index-abc.js',
      'RELEASE', 'index.html', 'migrations/021-x.sql', 'src/migrations/x.sql',
    ])).toEqual([
      '.env', 'src/.env.production', 'node_modules/x/index.js', 'public/images/products/a.png',
      'storage/purchase-receipts/a.pdf', 'tests/a.test.js', 'dumps/prod.sql', 'backend.zip', 'src/migrations/x.sql',
    ]);
  });

  it('knows which changes reach production', () => {
    expect(reachesProduction('backend/src/services/a.js')).toBe(true);
    expect(reachesProduction('frontend/src/components/A.jsx')).toBe(true);
    expect(reachesProduction('backend/tests/unit/a.test.js')).toBe(false);
    expect(reachesProduction('frontend/src/components/A.test.jsx')).toBe(false);
    expect(reachesProduction('specs/20-despliegue.md')).toBe(false);
    expect(reachesProduction('deploy/lib/run.js')).toBe(false);
  });
});

describe('changes between commits', () => {
  const LINES = [
    'M\tbackend/app.js',
    'A\tbackend/migrations/021-add-x.sql',
    'A\tbackend/migrations/020-add-y.sql',
    'D\tfrontend/src/Old.jsx',
    'R087\tfrontend/src/A.jsx\tfrontend/src/B.jsx',
    'M\tbackend/tests/unit/a.test.js',
    'A\tspecs/21-x.md',
  ];

  it('parses the status, the file and the old name of a rename', () => {
    expect(parseChange('R087\ta.js\tb.js')).toEqual({ status: 'se renombra', file: 'b.js', from: 'a.js' });
    expect(parseChange('M\tb.js')).toEqual({ status: 'cambia', file: 'b.js', from: null });
  });

  it('keeps the ones that reach production', () => {
    expect(productionChanges(LINES).map(c => c.file)).toEqual([
      'backend/app.js', 'backend/migrations/021-add-x.sql', 'backend/migrations/020-add-y.sql',
      'frontend/src/Old.jsx', 'frontend/src/B.jsx',
    ]);
  });

  it('finds the new migrations, in order, and the change of dependencies', () => {
    expect(newMigrations(LINES)).toEqual(['020-add-y.sql', '021-add-x.sql']);
    expect(lockChanged(LINES)).toBe(false);
    expect(lockChanged(['M\tbackend/package-lock.json'])).toBe(true);
  });
});

describe('buildSummary', () => {
  const TARGET = { commit: '6f1e2aa0011', subject: 'add health route (spec 20)' };

  it('says what is not known yet in the first deploy', () => {
    const text = buildSummary({
      server: 'usuario@midominio.com (puerto 21098)', production: null, target: TARGET,
      commits: null, changes: null, migrations: null, dependencies: null, database: null,
    });

    expect(text).toBe([
      'Resumen del despliegue',
      '  Servidor:         usuario@midominio.com (puerto 21098)',
      '  En producción:    no se sabe: es el primer despliegue con este comando',
      '  Se despliega:     6f1e2aa · add health route (spec 20)',
      '  Archivos:         se sube todo el paquete',
      '  Migraciones:      las que le falten a la base; la app las aplica al arrancar',
      '  Dependencias:     se instalan, porque no se sabe cuáles hay en producción',
      '  Base a respaldar: se consulta en el servidor',
    ].join('\n'));
  });

  it('lists the commits, files, migrations, dependencies and database when they are known', () => {
    const text = buildSummary({
      server: 's', production: { commit: '28ba343ff', releaseId: '20261223-1100-28ba343' }, target: TARGET,
      commits: ['6f1e2aa add health route'], changes: productionChanges(['M\tbackend/app.js', 'R100\tfrontend/a.js\tfrontend/b.js']),
      migrations: ['021-add-x.sql'], dependencies: true, database: { host: 'localhost', name: 'pos_db' },
    });

    expect(text).toContain('  En producción:    28ba343 · 20261223-1100-28ba343');
    expect(text).toContain('  Commits nuevos:   1\n                    6f1e2aa add health route');
    expect(text).toContain('  Archivos:         2 cambian\n                    cambia      backend/app.js\n                    se renombra frontend/a.js → frontend/b.js');
    expect(text).toContain('  Migraciones:      1\n                    021-add-x.sql');
    expect(text).toContain('  Dependencias:     cambian: se instalan');
    expect(text).toContain('  Base a respaldar: pos_db en localhost');
  });

  it('says when nothing changes', () => {
    const text = buildSummary({
      server: 's', production: { commit: 'a'.repeat(40), releaseId: 'x' }, target: TARGET,
      commits: [], changes: [], migrations: [], dependencies: false, database: null,
    });

    expect(text).toContain('Archivos:         ninguno cambia en producción');
    expect(text).toContain('Migraciones:      ninguna');
    expect(text).toContain('Dependencias:     no cambian');
  });

  it('cuts long lists at 15', () => {
    const commits = Array.from({ length: 20 }, (_, i) => `c${i}`);
    const text = buildSummary({
      server: 's', production: { commit: 'a'.repeat(40), releaseId: 'x' }, target: TARGET,
      commits, changes: [], migrations: [], dependencies: false, database: null,
    });

    expect(text).toContain('c14\n                    … y 5 más');
    expect(text).not.toContain('c15');
  });
});

describe('staleWorkDirs', () => {
  it('keeps only the newest packages of the PC', () => {
    expect(staleWorkDirs(['20261230-1405-b', '20261229-0900-a', '20261231-1000-c', '20261230-0800-z'], 3))
      .toEqual(['20261229-0900-a']);
    expect(staleWorkDirs(['20261230-1405-b'], 3)).toEqual([]);
  });
});
