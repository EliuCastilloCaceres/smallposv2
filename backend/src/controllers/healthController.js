// src/controllers/healthController.js
const healthService = require('../services/healthService');

// GET /health: 200 si la base responde y 503 si no. Nunca se guarda en
// caché, para que el despliegue vea el estado real.
const getHealth = async (req, res, next) => {
  try {
    const health = await healthService.getHealth();
    res.set('Cache-Control', 'no-store');
    res.status(health.db === 'ok' ? 200 : 503).json(health);
  } catch (err) { next(err); }
};

module.exports = { getHealth };
