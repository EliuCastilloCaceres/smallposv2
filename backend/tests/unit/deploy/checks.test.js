// tests/unit/deploy/checks.test.js
// Lo que impide desplegar (spec 20, T2): la rama, los cambios sin commit y
// que main no esté en GitHub. Y el nombre de cada despliegue.
const { repoProblems } = require('../../../../deploy/lib/checks');
const { releaseId, releaseTag } = require('../../../../deploy/lib/release');

const OK = { branch: 'main', dirtyFiles: [], head: 'abc', remoteHead: 'abc' };

describe('repoProblems', () => {
  it('lets main deploy when it is clean and equal to origin/main', () => {
    expect(repoProblems(OK)).toEqual([]);
  });

  it('stops another branch', () => {
    expect(repoProblems({ ...OK, branch: 'testing' })).toEqual(['Estás en la rama "testing": solo se despliega main.']);
  });

  it('stops changes without commit, listing up to 10', () => {
    const dirty = Array.from({ length: 12 }, (_, i) => ` M file${i}.js`);
    const [problem] = repoProblems({ ...OK, dirtyFiles: dirty });

    expect(problem).toMatch(/^Hay cambios sin commit:\n {4} M file0\.js/);
    expect(problem).toMatch(/file9\.js\n {4}… y 2 más$/);
    expect(problem).not.toMatch(/file10/);
  });

  it('stops main when it is not equal to origin/main', () => {
    expect(repoProblems({ ...OK, remoteHead: 'def' })[0]).toMatch(/main no es igual a origin\/main/);
  });

  it('reports every problem at once', () => {
    expect(repoProblems({ branch: 'main', dirtyFiles: ['?? x'], head: 'a', remoteHead: 'b' })).toHaveLength(2);
  });
});

describe('release names', () => {
  it('use the time of Mexico, whatever the timezone of the PC', () => {
    const date = new Date('2026-12-30T20:05:30Z'); // 14:05 en la Ciudad de México

    expect(releaseId(date, '28ba343f00112233')).toBe('20261230-1405-28ba343');
    expect(releaseTag(date)).toBe('prod-20261230-1405');
  });

  it('keep the day of Mexico late at night', () => {
    expect(releaseTag(new Date('2026-12-31T05:30:00Z'))).toBe('prod-20261230-2330');
  });
});
