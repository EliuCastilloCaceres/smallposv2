// deploy/lib/errors.js
// Error del despliegue con un mensaje para quien despliega y, opcionalmente,
// qué hacer para resolverlo. Los demás errores se muestran como fallas
// inesperadas.
class DeployError extends Error {
  constructor(message, { hint = null } = {}) {
    super(message);
    this.name = 'DeployError';
    this.hint = hint;
  }
}

module.exports = { DeployError };
