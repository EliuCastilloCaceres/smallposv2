// deploy/lib/errors.js
// Error del despliegue con un mensaje para quien despliega y, opcionalmente,
// qué hacer para resolverlo (hint) y cómo quedó el servidor (state; sin él, no
// se tocó). Los demás errores se muestran como fallas
// inesperadas.
class DeployError extends Error {
  constructor(message, { hint = null } = {}) {
    super(message);
    this.name = 'DeployError';
    this.hint = hint;
    this.state = null;
  }
}

module.exports = { DeployError };
