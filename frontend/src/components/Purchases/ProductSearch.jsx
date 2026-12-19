// src/components/Purchases/ProductSearch.jsx
// Buscador de productos de la compra (GET /purchases/products), para las
// líneas, los cambios y las devoluciones. Busca mientras se escribe. Enter
// busca de inmediato y resuelve por SKU exacto, que es lo que manda el lector
// de códigos de barras:
//  - SKU de un producto simple o de una variante → se elige solo;
//  - SKU de un producto variable → muestra sus variantes para elegir;
//  - sin coincidencia exacta → se queda como búsqueda normal.
// onPick(product, variant) recibe el producto elegido (variant null si es
// simple).
import { useEffect, useRef, useState } from 'react'
import api from '../../services/api'
import { money } from './purchaseForm'
import CameraScanButton from '../Common/scanner/CameraScanButton'
import { findSkuMatch, scanAdded, scanNotFound, scanSearchFailed } from '../Common/scanner/skuMatch'

const SEARCH_DELAY = 350

// Una opción del desplegable por producto simple o por variante
const toOptions = (products) => products.flatMap(p => (
  p.is_variable
    ? p.variants.map(v => ({ key: `${p.product_id}:${v.variant_id}`, product: p, variant: v }))
    : [{ key: `${p.product_id}:0`, product: p, variant: null }]
))

const ProductSearch = ({
  branchId, onPick, label = 'Buscar producto', scanLabel, placeholder = 'Busca por nombre o SKU, o escanea el código',
}) => {
  const [query,       setQuery]       = useState('')
  const [results,     setResults]     = useState([])
  const [isSearching, setIsSearching] = useState(false)
  const [showResults, setShowResults] = useState(false)
  const [notFound,    setNotFound]    = useState(false)
  const searchTimer = useRef(null)
  const searchInput = useRef(null)

  useEffect(() => () => clearTimeout(searchTimer.current), [])

  const fetchProducts = async (q) => {
    const params = { search: q }
    if (branchId) params.branch_id = branchId
    const { data } = await api.get('purchases/products', { params })
    return data.data ?? []
  }

  const runSearch = async (q) => {
    setIsSearching(true)
    try {
      const products = await fetchProducts(q)
      setResults(toOptions(products))
      setNotFound(products.length === 0)
      setShowResults(true)
    } catch {
      setResults([])
    } finally {
      setIsSearching(false)
    }
  }

  const changeQuery = (value) => {
    setQuery(value)
    clearTimeout(searchTimer.current)
    if (!value.trim()) { setResults([]); setShowResults(false); setNotFound(false); return }
    searchTimer.current = setTimeout(() => runSearch(value.trim()), SEARCH_DELAY)
  }

  const add = (product, variant) => {
    onPick(product, variant)
    setQuery('')
    setResults([])
    setShowResults(false)
    setNotFound(false)
    // Con la vista de cámara abierta no se enfoca: abriría el teclado debajo
    if (!document.querySelector('.cam-scanner')) searchInput.current?.focus()
  }

  // Código leído con la cámara (specs/17-escaner-con-camara.md, requisito 13):
  // mismas reglas que Enter, en modo continuo. El SKU de un producto variable
  // cierra la vista y deja sus variantes para elegir.
  const handleCameraScan = async (code) => {
    let products
    try {
      products = await fetchProducts(code)
    } catch {
      return scanSearchFailed()
    }
    const match = findSkuMatch(products, code)
    if (!match) return scanNotFound(code)
    if (match.kind === 'parent') {
      clearTimeout(searchTimer.current)
      setQuery(code)
      setResults(toOptions([match.product]))
      setNotFound(false)
      setShowResults(true)
      return { close: true }
    }
    add(match.product, match.variant)
    return scanAdded(match.variant ? `${match.product.name} · ${match.variant.label}` : match.product.name)
  }

  const handleKeyDown = async (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const q = query.trim()
    if (!q) return
    clearTimeout(searchTimer.current)

    setIsSearching(true)
    let products = []
    try {
      products = await fetchProducts(q)
    } catch {
      products = []
    } finally {
      setIsSearching(false)
    }

    const sku = q.toLowerCase()
    const simple = products.find(p => !p.is_variable && p.sku?.toLowerCase() === sku)
    if (simple) { add(simple, null); return }
    for (const p of products) {
      const variant = p.variants.find(v => v.sku?.toLowerCase() === sku)
      if (variant) { add(p, variant); return }
    }
    const parent = products.find(p => p.is_variable && p.sku?.toLowerCase() === sku)
    setResults(toOptions(parent ? [parent] : products))
    setNotFound(products.length === 0)
    setShowResults(true)
  }

  return (
    <div className="cam-search-row">
    <div className="pur-line-search">
      <i className="bi bi-upc-scan" aria-hidden="true" />
      <input ref={searchInput} type="search" className="pur-field__input" aria-label={label}
        placeholder={placeholder}
        value={query} onChange={e => changeQuery(e.target.value)} onKeyDown={handleKeyDown} />
      {isSearching && <span className="pur-spinner pur-spinner--dark pur-line-search__spinner" />}

      {showResults && (
        <ul className="pur-line-results" role="listbox" aria-label="Productos encontrados">
          {notFound && <li className="pur-line-results__empty">No se encontraron productos activos</li>}
          {results.map(({ key, product, variant }) => (
            <li key={key}>
              <button type="button" role="option" aria-selected="false" className="pur-line-results__option"
                onClick={() => add(product, variant)}>
                <span className="pur-line-results__name">
                  {product.name}{variant && <strong> · {variant.label}</strong>}
                </span>
                <span className="pur-td-muted">
                  {(variant?.sku ?? product.sku) && <>SKU {variant?.sku ?? product.sku} · </>}
                  Costo {money(product.purchase_price)}
                  {(variant ?? product).stock !== null && <> · Stock {(variant ?? product).stock} {product.uom}</>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
    <CameraScanButton continuous label={scanLabel} onScan={handleCameraScan} />
    </div>
  )
}

export default ProductSearch
