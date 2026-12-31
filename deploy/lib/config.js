// deploy/lib/config.js
// Configuración del servidor (specs/20-despliegue-con-un-comando.md,
// requisitos 1 y 2). Vive en deploy/config.json, que git ignora; nunca lleva
// contraseñas: la conexión es por llave SSH y las credenciales de la base se
// leen en el servidor.
const fs = require('fs');
const { DeployError } = require('./errors');

const DEFAULT_KEEP = { code: 5, db: 10 };
const KNOWN_KEYS = ['host', 'port', 'user', 'identityFile', 'appDir', 'webDir', 'healthUrl', 'keep'];
const SECRET_KEY = /pass|secret|token|pwd/i;

// Ruta dentro del home del servidor: sin "/" al inicio, sin ".." ni "~"
const isHomeRelative = (value) =>
  typeof value === 'string' && value.trim() !== '' && !/^[/\\~]/.test(value) &&
  !value.split(/[/\\]/).includes('..');

const isPositiveInt = (value) => Number.isInteger(value) && value > 0;

// Regresa { config, problems }: config con los valores por defecto, y la
// lista de problemas en español (vacía si todo está bien)
const validateConfig = (raw) => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { config: null, problems: ['El archivo debe tener un objeto JSON.'] };
  }
  const problems = [];
  for (const key of Object.keys(raw)) {
    if (SECRET_KEY.test(key)) problems.push(`"${key}": no guardes contraseñas aquí; la conexión es con la llave SSH.`);
    else if (!KNOWN_KEYS.includes(key)) problems.push(`"${key}" no es un campo conocido.`);
  }

  const { host, port, user, identityFile, appDir, webDir, healthUrl } = raw;
  if (typeof host !== 'string' || !/^[a-z0-9.-]+$/i.test(host)) problems.push('"host": el dominio o la IP del servidor.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('"port": el puerto SSH, un número (Namecheap usa 21098).');
  if (typeof user !== 'string' || !/^[a-z0-9_.-]+$/i.test(user)) problems.push('"user": el usuario de cPanel.');
  if (identityFile !== undefined && (typeof identityFile !== 'string' || identityFile.trim() === '')) {
    problems.push('"identityFile": la ruta de la llave privada, o quita el campo para usar la de siempre.');
  }
  if (!isHomeRelative(appDir)) problems.push('"appDir": la carpeta de la app de Node, dentro del home (ej. "mi_app").');
  if (!isHomeRelative(webDir)) problems.push('"webDir": la raíz web, dentro del home (ej. "public_html").');
  if (typeof healthUrl !== 'string' || !/^https:\/\/[^/\s]+\/api\/health$/.test(healthUrl)) {
    problems.push('"healthUrl": la dirección https completa de /api/health (ej. "https://midominio.com/api/health").');
  }

  const keep = { ...DEFAULT_KEEP, ...(raw.keep ?? {}) };
  if (raw.keep !== undefined && (typeof raw.keep !== 'object' || raw.keep === null)) problems.push('"keep" debe ser un objeto.');
  else if (!isPositiveInt(keep.code) || !isPositiveInt(keep.db)) problems.push('"keep.code" y "keep.db": cuántos respaldos conservar, números mayores a 0.');

  return { config: problems.length ? null : { ...raw, keep }, problems };
};

// JSON con líneas de comentario (//), para que el ejemplo documente cada
// campo. Solo se quitan las líneas que empiezan con //, no lo que va después
// de un valor, así una URL con // no se corta.
const parseConfigText = (text) =>
  JSON.parse(text.split(/\r?\n/).filter(line => !line.trim().startsWith('//')).join('\n'));

const loadConfig = (file) => {
  if (!fs.existsSync(file)) {
    throw new DeployError('No existe deploy/config.json.', {
      hint: 'Copia deploy/config.example.json a deploy/config.json y llena los datos de tu servidor.',
    });
  }
  let raw;
  try {
    raw = parseConfigText(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new DeployError(`deploy/config.json no es un JSON válido: ${err.message}`);
  }
  const { config, problems } = validateConfig(raw);
  if (problems.length) {
    throw new DeployError(`Revisa deploy/config.json:\n${problems.map(p => `  - ${p}`).join('\n')}`);
  }
  return config;
};

module.exports = { validateConfig, parseConfigText, loadConfig, DEFAULT_KEEP };
