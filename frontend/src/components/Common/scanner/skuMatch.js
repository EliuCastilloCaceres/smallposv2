// src/components/Common/scanner/skuMatch.js
// Coincidencia exacta de SKU sobre los productos que devuelve una búsqueda,
// la misma regla que ya usaban el POS, el ajuste masivo, el traspaso y las
// compras al recibir Enter de un lector físico:
//  - SKU de un producto simple o de una variante → { kind: 'item', product, variant };
//  - SKU de un producto variable                → { kind: 'parent', product };
//  - sin coincidencia exacta                    → null.
// No distingue mayúsculas de minúsculas.

export const findSkuMatch = (products, code) => {
  const q = String(code ?? '').trim().toLowerCase()
  if (!q || !Array.isArray(products)) return null

  const simple = products.find(p => !p.is_variable && p.sku?.toLowerCase() === q)
  if (simple) return { kind: 'item', product: simple, variant: null }

  for (const p of products) {
    if (!p.is_variable) continue
    const variant = (p.variants ?? []).find(v => v.sku?.toLowerCase() === q)
    if (variant) return { kind: 'item', product: p, variant }
  }

  const parent = products.find(p => p.is_variable && p.sku?.toLowerCase() === q)
  if (parent) return { kind: 'parent', product: parent, variant: null }

  return null
}

// Avisos de la vista de cámara en modo continuo (requisito 13)
export const scanNotFound = (code) => ({
  message: `No se encontró un producto con el código «${code}»`,
  tone: 'error',
})

export const scanAdded = (name) => ({ message: `Agregado: ${name}`, tone: 'success' })

export const scanSearchFailed = () => ({
  message: 'No se pudo buscar el producto. Intenta de nuevo.',
  tone: 'error',
})
