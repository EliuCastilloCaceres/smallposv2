// deploy/lib/release.js
// Nombre de cada despliegue, con la hora de México para que no dependa de
// la zona de la PC: "20261230-1405-28ba343" y la etiqueta "prod-20261230-1405"
// (specs/20-despliegue-con-un-comando.md, requisito 14).
const TIMEZONE = 'America/Mexico_City';

const stamp = (date) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map(p => [p.type, p.value])
  );
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}`;
};

const releaseId = (date, commit) => `${stamp(date)}-${commit.slice(0, 7)}`;
const releaseTag = (date) => `prod-${stamp(date)}`;

module.exports = { stamp, releaseId, releaseTag };
