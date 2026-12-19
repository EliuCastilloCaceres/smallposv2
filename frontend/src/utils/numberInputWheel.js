// src/utils/numberInputWheel.js
// El navegador cambia el valor del campo numérico con foco al girar la rueda
// sobre él, y así se alteraba una cantidad o un costo al desplazar un
// formulario. Sin el foco, el valor se queda y la rueda solo desplaza.
const releaseNumberInput = ({ target }) => {
  if (target.type === 'number' && target === document.activeElement) target.blur()
}

// Se instala una vez, en main.jsx, para todos los formularios de la app.
// Regresa la función que lo quita.
export const protectNumberInputsFromWheel = () => {
  document.addEventListener('wheel', releaseNumberInput, { passive: true })
  return () => document.removeEventListener('wheel', releaseNumberInput)
}
