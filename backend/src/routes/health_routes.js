// src/routes/health_routes.js
// Sin sesión: la usa el despliegue para comprobar que la app responde
// (specs/20-despliegue-con-un-comando.md).
const express    = require('express');
const router     = express.Router();
const healthCtrl = require('../controllers/healthController');

router.get('/', healthCtrl.getHealth);

module.exports = router;
