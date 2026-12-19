-- Notas de venta de proveedores (spec 18, requisito 28.2).
--
-- purchases: porcentajes de IEPS e IVA que se sumaron a los costos (NULL si
-- no se sumó ninguno), descuento con su concepto, total acreditado por
-- devoluciones, total calculado, total según la nota y la diferencia entre
-- los dos (adjustment_amount = nota − calculado). total sigue siendo lo que
-- se paga. En las compras existentes, subtotal y calculated_total son su
-- total.
--
-- purchase_items: quantity son las piezas pagadas y gift_quantity las de
-- regalo; captured_cost es el costo antes de sumar impuestos, y
-- discount_amount la parte del descuento que le toca a la línea.

ALTER TABLE purchases
  ADD COLUMN subtotal          decimal(12,2) DEFAULT NULL AFTER notes,
  ADD COLUMN ieps_rate         decimal(7,4)  DEFAULT NULL AFTER subtotal,
  ADD COLUMN iva_rate          decimal(7,4)  DEFAULT NULL AFTER ieps_rate,
  ADD COLUMN discount_amount   decimal(12,2) NOT NULL DEFAULT '0.00' AFTER iva_rate,
  ADD COLUMN discount_concept  varchar(100)  DEFAULT NULL AFTER discount_amount,
  ADD COLUMN credit_total      decimal(12,2) NOT NULL DEFAULT '0.00' AFTER discount_concept,
  ADD COLUMN calculated_total  decimal(12,2) DEFAULT NULL AFTER credit_total,
  ADD COLUMN supplier_total    decimal(12,2) DEFAULT NULL AFTER calculated_total,
  ADD COLUMN adjustment_amount decimal(12,2) NOT NULL DEFAULT '0.00' AFTER supplier_total,
  ADD COLUMN adjustment_type   enum('rounding','difference') DEFAULT NULL AFTER adjustment_amount;

UPDATE purchases SET subtotal = total, calculated_total = total;

ALTER TABLE purchase_items
  ADD COLUMN gift_quantity   decimal(12,3) NOT NULL DEFAULT '0.000' AFTER quantity,
  ADD COLUMN captured_cost   decimal(16,6) DEFAULT NULL AFTER gift_quantity,
  ADD COLUMN discount_amount decimal(16,6) NOT NULL DEFAULT '0.000000' AFTER subtotal;

-- Devoluciones / notas de crédito: las piezas salen del inventario y
-- credited_amount se resta del total de la compra.
CREATE TABLE purchase_returns (
  purchase_return_id int           NOT NULL AUTO_INCREMENT,
  purchase_id        int           NOT NULL,
  product_id         int           NOT NULL,
  variant_id         int           DEFAULT NULL,
  quantity           decimal(12,3) NOT NULL,
  credited_amount    decimal(12,2) NOT NULL,
  PRIMARY KEY (purchase_return_id),
  KEY fk_pret_purchase (purchase_id),
  KEY fk_pret_product (product_id),
  KEY fk_pret_variant (variant_id),
  CONSTRAINT fk_pret_purchase FOREIGN KEY (purchase_id) REFERENCES purchases (purchase_id),
  CONSTRAINT fk_pret_product  FOREIGN KEY (product_id)  REFERENCES products (product_id),
  CONSTRAINT fk_pret_variant  FOREIGN KEY (variant_id)  REFERENCES product_variants (variant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Cambios: sale product_id y entra received_product_id, la misma cantidad.
-- received_cost_before y received_cost_after solo se llenan si entra otro
-- producto, que toma el costo del que sale.
CREATE TABLE purchase_exchanges (
  purchase_exchange_id int           NOT NULL AUTO_INCREMENT,
  purchase_id          int           NOT NULL,
  product_id           int           NOT NULL,
  variant_id           int           DEFAULT NULL,
  received_product_id  int           NOT NULL,
  received_variant_id  int           DEFAULT NULL,
  quantity             decimal(12,3) NOT NULL,
  received_cost_before decimal(16,6) DEFAULT NULL,
  received_cost_after  decimal(16,6) DEFAULT NULL,
  PRIMARY KEY (purchase_exchange_id),
  KEY fk_pex_purchase (purchase_id),
  KEY fk_pex_product (product_id),
  KEY fk_pex_variant (variant_id),
  KEY fk_pex_received_product (received_product_id),
  KEY fk_pex_received_variant (received_variant_id),
  CONSTRAINT fk_pex_purchase         FOREIGN KEY (purchase_id)         REFERENCES purchases (purchase_id),
  CONSTRAINT fk_pex_product          FOREIGN KEY (product_id)          REFERENCES products (product_id),
  CONSTRAINT fk_pex_variant          FOREIGN KEY (variant_id)          REFERENCES product_variants (variant_id),
  CONSTRAINT fk_pex_received_product FOREIGN KEY (received_product_id) REFERENCES products (product_id),
  CONSTRAINT fk_pex_received_variant FOREIGN KEY (received_variant_id) REFERENCES product_variants (variant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
