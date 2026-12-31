// src/services/healthService.js
// Estado de la API para comprobar un despliegue
// (specs/20-despliegue-con-un-comando.md, requisito 19): si la base responde
// y qué commit está corriendo. No da ningún otro dato.
const fs   = require('fs');
const path = require('path');
const db   = require('../config/db');

// El despliegue escribe aquí el commit antes de reiniciar la app. Git lo
// ignora, así que en desarrollo no existe.
const RELEASE_FILE = path.join(__dirname, '../../RELEASE');
const MAX_RELEASE_LENGTH = 64;

// Primera línea del archivo, o 'dev' si no existe o está vacío
const readRelease = (file = RELEASE_FILE) => {
  let content;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch {
    return 'dev';
  }
  return content.split(/\r?\n/)[0].trim().slice(0, MAX_RELEASE_LENGTH) || 'dev';
};

// Se lee una sola vez, al cargar, para responder el commit del código que
// corre y no el del archivo: si la app no se reinició, sigue respondiendo el
// anterior y el despliegue lo nota.
const RELEASE = readRelease();

const databaseResponds = async () => {
  try {
    await db.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
};

const getHealth = async () => {
  const ok = await databaseResponds();
  return { status: ok ? 'ok' : 'error', db: ok ? 'ok' : 'error', release: RELEASE };
};

module.exports = { getHealth, readRelease };
