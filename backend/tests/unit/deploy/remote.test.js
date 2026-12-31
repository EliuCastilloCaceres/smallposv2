// tests/unit/deploy/remote.test.js
// La conexión por SSH, la comprobación y las preguntas (spec 20, T3).
const { PassThrough } = require('stream');
const { createRemote, buildScript, quote, sshArgs, cleanError } = require('../../../../deploy/lib/remote');
const { healthProblem, waitForHealth } = require('../../../../deploy/lib/health');
const { createPrompter } = require('../../../../deploy/lib/prompt');

const CONFIG = { host: 'midominio.com', port: 21098, user: 'usuario', appDir: 'mi app', webDir: 'public_html' };

describe('buildScript', () => {
  it('sends the configuration, the script with the line endings of Linux and the step, without input', () => {
    const script = buildScript(CONFIG, 'install', ['id', ['a.js', "it's.js"], []], 'install() {\r\n  :\r\n}');

    expect(script).toBe([
      "APP_ROOT='mi app'", "WEB_ROOT='public_html'",
      "PROTECTED_APP=('.env' 'public' 'storage' 'node_modules' 'tmp' 'stderr.log')",
      "PROTECTED_WEB=('.htaccess' 'api' '.well-known' 'cgi-bin')",
      'install() {', '  :', '}',
      "install 'id' 'a.js\nit'\\''s.js' '' < /dev/null", '',
    ].join('\n'));
  });

  it('quotes so that nothing is interpreted', () => {
    expect(quote("$(rm -rf /) `x` 'y'")).toBe("'$(rm -rf /) `x` '\\''y'\\'''");
  });
});

describe('createRemote', () => {
  const remoteWith = (result) => createRemote(CONFIG, { spawn: () => ({ status: 0, stdout: '', stderr: '', ...result }) });
  const errorOf = (result) => {
    try { remoteWith(result).run('Paso', 'x'); } catch (err) { return err; }
    return null;
  };

  it('connects only with the key, never asking', () => {
    expect(sshArgs(CONFIG)).toEqual(expect.arrayContaining(['-p', '21098', 'BatchMode=yes', 'usuario@midominio.com']));
    expect(sshArgs(CONFIG)).not.toContain('-i');
    expect(sshArgs({ ...CONFIG, identityFile: 'C:/llave' })).toEqual(expect.arrayContaining(['-i', 'C:/llave']));
  });

  it('gives what the step printed', () => {
    expect(remoteWith({ stdout: 'hola\n' }).run('Paso', 'x')).toBe('hola');
  });

  it('gives the message of the step, without the warnings of ssh', () => {
    expect(cleanError('** WARNING: x\r\n\nFalló algo\n')).toBe('Falló algo');
    expect(cleanError('WARNING: option --ssl-verify-server-cert is disabled, because of x\nFalló algo')).toBe('Falló algo');
    expect(errorOf({ status: 1, stderr: '** WARNING: x\nFalló el respaldo.' }).message).toBe('Paso: Falló el respaldo.');
    expect(errorOf({ status: 2 }).message).toBe('Paso: terminó con el código 2');
  });

  it('explains the problems of the connection', () => {
    expect(errorOf({ status: 255, stderr: 'Permission denied (publickey).' }).hint).toMatch(/autorizada en cPanel/);
    expect(errorOf({ status: 255, stderr: 'Host key verification failed.' }).hint).toMatch(/ssh -p 21098 usuario@midominio\.com/);
    expect(errorOf({ status: 1, stderr: 'Shell access is not enabled on your account!' }).hint).toMatch(/Manage Shell/);
    expect(errorOf({ status: null }).message).toBe('Paso: falló la conexión al servidor.');
    expect(errorOf({ error: new Error('ENOENT') }).message).toBe('Paso: no se pudo correr ssh (ENOENT).');
  });
});

describe('healthProblem', () => {
  const ok = { status: 200, body: { status: 'ok', db: 'ok', release: 'abc1234567' } };

  it('accepts only the expected commit with the database working', () => {
    expect(healthProblem(ok, 'abc1234567')).toBeNull();
    expect(healthProblem(ok, 'other')).toBe('sigue corriendo otra versión (abc1234)');
    expect(healthProblem({ status: 503, body: { db: 'error' } }, 'x')).toBe('la app corre, pero la base no responde');
    expect(healthProblem({ status: 500, body: null }, 'x')).toBe('la app respondió 500');
  });

  it('for a version without the route, accepts the 404 of the app and nothing else', () => {
    expect(healthProblem({ status: 404, body: { message: 'Ruta no encontrada: GET /api/health' } }, null)).toBeNull();
    expect(healthProblem({ status: 404, body: null }, null)).toMatch(/respondió 404/);
    expect(healthProblem(ok, null)).toMatch(/respondió 200/);
  });
});

describe('waitForHealth', () => {
  // Un reloj que solo avanza al esperar
  const wait = async (answers, expected = 'abc') => {
    let time = 0;
    let calls = 0;
    const problem = await waitForHealth('https://x/api/health', expected, {
      now: () => time,
      sleep: async (ms) => { time += ms; },
      fetchFn: async () => {
        const answer = answers[Math.min(calls, answers.length - 1)];
        calls += 1;
        if (answer instanceof Error) throw answer;
        return { status: answer.status, json: async () => answer.body };
      },
    });
    return { problem, calls, time };
  };
  const ok = { status: 200, body: { db: 'ok', release: 'abc' } };

  it('asks again until the new version answers', async () => {
    const down = Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    expect(await wait([down, { status: 500, body: null }, ok])).toEqual({ problem: null, calls: 3, time: 4000 });
  });

  it('gives up after 60 seconds, with the last problem', async () => {
    const { problem, time } = await wait([{ status: 500, body: null }]);
    expect(problem).toBe('la app respondió 500');
    expect(time).toBe(60000);
  });

  it('says when nobody answers', async () => {
    const down = Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    expect((await wait([down])).problem).toBe('la app no respondió (ECONNREFUSED)');
  });
});

describe('createPrompter', () => {
  const answers = async (text, questions) => {
    const input = new PassThrough();
    const prompter = createPrompter({ input, output: new PassThrough() });
    input.end(text);
    const result = [];
    for (let i = 0; i < questions; i++) result.push(await prompter.confirm('¿?'));
    prompter.close();
    return result;
  };

  it('takes only "si" or "sí" as yes', async () => {
    expect(await answers('si\nSÍ\ns\n\nno\n', 5)).toEqual([true, true, false, false, false]);
  });

  it('takes a closed input as no', async () => {
    expect(await answers('', 2)).toEqual([false, false]);
  });
});
