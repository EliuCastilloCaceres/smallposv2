// deploy/lib/health.js
// Comprueba que la app responde después de reiniciarla
// (specs/20-despliegue-con-un-comando.md, requisito 12).
const TIMEOUT_MS  = 60_000;
const INTERVAL_MS = 2_000;
const REQUEST_MS  = 10_000;

// Qué está mal en la respuesta, o null si está bien. expected es el commit
// que debe correr; null si es una versión sin /api/health: basta con que la
// app responda su propio "Ruta no encontrada".
const healthProblem = ({ status, body }, expected) => {
  if (expected === null) {
    if (status === 404 && String(body?.message ?? '').startsWith('Ruta no encontrada')) return null;
    return `se esperaba la versión anterior, y la app respondió ${status}`;
  }
  if (body?.db === 'error') return 'la app corre, pero la base no responde';
  if (status !== 200 || body?.db !== 'ok') return `la app respondió ${status}`;
  if (body.release !== expected) return `sigue corriendo otra versión (${String(body.release).slice(0, 7)})`;
  return null;
};

const request = async (url, fetchFn) => {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(REQUEST_MS), headers: { 'Cache-Control': 'no-cache' } });
  return { status: res.status, body: await res.json().catch(() => null) };
};

// Pregunta hasta que esté bien o se acabe el tiempo. null si está bien; si
// no, el último problema.
const waitForHealth = async (url, expected, {
  fetchFn = fetch, now = Date.now, sleep = (ms) => new Promise(r => setTimeout(r, ms)), timeoutMs = TIMEOUT_MS,
} = {}) => {
  const end = now() + timeoutMs;
  for (;;) {
    let problem;
    try {
      problem = healthProblem(await request(url, fetchFn), expected);
    } catch (err) {
      problem = `la app no respondió (${err.cause?.code ?? err.name})`;
    }
    if (problem === null || now() + INTERVAL_MS > end) return problem;
    await sleep(INTERVAL_MS);
  }
};

module.exports = { healthProblem, waitForHealth };
