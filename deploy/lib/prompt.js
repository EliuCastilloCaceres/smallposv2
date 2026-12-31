// deploy/lib/prompt.js
// Preguntas a quien despliega. Solo "si" o "sí" cuenta como sí: Enter, otra
// cosa o una entrada cerrada es no.
const readline = require('readline');

const isYes = (answer) => /^s[ií]$/i.test(answer.trim());

const createPrompter = ({ input = process.stdin, output = process.stdout } = {}) => {
  const rl = readline.createInterface({ input, output });
  const lines = [];
  const waiting = [];
  let closed = false;
  rl.on('line', line => (waiting.length ? waiting.shift()(line) : lines.push(line)));
  // Ctrl+C en una pregunta es un no, para que el despliegue diga que se canceló
  rl.on('SIGINT', () => rl.close());
  rl.on('close', () => { closed = true; waiting.splice(0).forEach(resolve => resolve('')); });

  return {
    confirm: async (question) => {
      output.write(`\n${question} (si/no): `);
      const answer = lines.length ? lines.shift() : closed ? '' : await new Promise(resolve => waiting.push(resolve));
      return isYes(answer);
    },
    close: () => rl.close(),
  };
};

module.exports = { createPrompter, isYes };
