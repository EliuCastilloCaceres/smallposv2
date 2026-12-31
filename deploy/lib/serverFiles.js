// deploy/lib/serverFiles.js
// Qué se pone, qué se borra y qué se respalda en el servidor
// (specs/20-despliegue-con-un-comando.md, requisitos 7 a 10 y 15). Solo
// decide: los cambios los hace deploy/server/server.sh.
const { DeployError } = require('./errors');

const SIDES = ['app', 'web'];

// Lo que nunca se toca en la carpeta de la app y en la raíz web (requisito 8)
const PROTECTED = {
  app: ['.env', 'public', 'storage', 'node_modules', 'tmp', 'stderr.log'],
  web: ['.htaccess', 'api', '.well-known', 'cgi-bin'],
};
const ARCHIVE = /\.(zip|rar|7z|gz|tgz|tar|bak)$/i;

const isProtected = (side, file) => PROTECTED[side].includes(file.split('/')[0]);
const isArchive   = (file) => ARCHIVE.test(file);

// { app: f('app'), web: f('web') }
const bySide  = (f) => Object.fromEntries(SIDES.map(side => [side, f(side)]));
const without = (files, others) => { const set = new Set(others); return files.filter(f => !set.has(f)); };
const within  = (files, others) => { const set = new Set(others); return files.filter(f => set.has(f)); };
const union   = (...lists) => [...new Set(lists.flat())].sort();

// Lo que imprime "inspect" de server.sh. sizes: { app: { archivo: bytes }, web }
const parseInspect = (text) => {
  const server = { db: null, lock: null, release: null, current: null, sizes: { app: {}, web: {} } };
  for (const line of text.split('\n').filter(Boolean)) {
    const [kind, ...rest] = line.split('\t');
    if (kind === 'db') server.db = { host: rest[0], name: rest[1] };
    else if (kind === 'lock') server.lock = rest[0];
    else if (kind === 'release') server.release = rest[0].trim() || null;
    else if (kind === 'current') server.current = JSON.parse(Buffer.from(rest[0], 'base64').toString('utf8'));
    else if (SIDES.includes(kind)) server.sizes[kind][rest.slice(1).join('\t')] = Number(rest[0]);
  }
  if (!server.db) throw new DeployError('El servidor no dio los datos que se esperaban.', { hint: text.slice(0, 500) });
  return { ...server, files: bySide(side => Object.keys(server.sizes[side]).sort()) };
};

// En el primer despliegue no se sabe qué se puso antes: los archivos que el
// paquete no trae, para preguntar si se borran. Los comprimidos van aparte
// porque no entran en el respaldo del código.
const firstDeployExtras = (server, manifest) => {
  if (server.current) return null;
  const extras = bySide(side => without(server.files[side], manifest[side]).filter(f => !isProtected(side, f)));
  return {
    files:    bySide(side => extras[side].filter(f => !isArchive(f))),
    archives: bySide(side => extras[side].filter(isArchive)),
  };
};

const NONE = { app: [], web: [] };

// Lo que va a hacer el despliegue:
//   put           archivos del paquete
//   remove        los que se borran al poner el paquete (están en el respaldo)
//   archives      los comprimidos que se borran al final (no están en él)
//   backup        lo que se respalda del código que está en producción
//   undoRemove    para regresar: lo que puso el paquete y antes no existía
//   dependencies  si hay que instalar las dependencias
//   installing    la lista del servidor mientras se instala: también lo que
//                 falta por borrar, por si se corta a la mitad
//   installed     la lista cuando termina bien
const buildPlan = ({ server, manifest, extras = null }) => {
  const forbidden = SIDES.flatMap(side => manifest[side].filter(f => isProtected(side, f)).map(f => `${side}/${f}`));
  if (forbidden.length) throw new DeployError(`El paquete trae archivos que el despliegue nunca toca: ${forbidden.join(', ')}`);

  const { current, files } = server;
  const chosen = { files: extras?.files ?? NONE, archives: extras?.archives ?? NONE };
  const remove = bySide(side => (current
    ? within(without(current[side], manifest[side]), files[side])
    : chosen.files[side]).filter(f => !isProtected(side, f)));
  const archives = bySide(side => chosen.archives[side].filter(f => !isProtected(side, f)));
  const backup = bySide(side => (current
    ? within(files[side], union(current[side], manifest[side]))
    : files[side].filter(f => !isArchive(f))));

  return {
    put: bySide(side => manifest[side]),
    remove,
    archives,
    backup,
    undoRemove:   bySide(side => without(manifest[side], backup[side])),
    // Con un despliegue a medias no se sabe qué dependencias quedaron
    dependencies: current?.status === 'installing' || (current ? current.lock : server.lock) !== manifest.lock,
    installing:   { ...manifest, status: 'installing', ...bySide(side => union(manifest[side], remove[side])) },
    installed:    { ...manifest, status: 'ok' },
  };
};

// "20261231-1405-28ba343": empieza con la fecha, así que por nombre queda en
// orden. Cualquier otro nombre no es del despliegue y no se toca.
const SAVED_ID = /^\d{8}-\d{4}-[a-z0-9]+$/;
const olderThan = (ids, keep) => {
  const own = ids.filter(id => SAVED_ID.test(id)).sort();
  return own.slice(0, Math.max(0, own.length - keep));
};

// Lo que imprime "list_saved" → los respaldos y paquetes que sobran. Los
// paquetes se conservan tantos como respaldos de código.
const savedToPrune = (text, keep) => {
  const saved = { code: [], db: [], package: [] };
  for (const line of text.split('\n').filter(Boolean)) {
    const [kind, id] = line.split('\t');
    saved[kind]?.push(id);
  }
  return { code: olderThan(saved.code, keep.code), db: olderThan(saved.db, keep.db), package: olderThan(saved.package, keep.code) };
};

const countFiles = (sides) => SIDES.reduce((sum, side) => sum + sides[side].length, 0);

module.exports = {
  SIDES, PROTECTED, isProtected, parseInspect, firstDeployExtras, buildPlan, savedToPrune, countFiles,
};
