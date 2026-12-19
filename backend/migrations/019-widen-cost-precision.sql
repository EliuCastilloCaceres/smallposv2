-- Costo con 6 decimales (spec 18, requisitos 6, 13 y 28.1).
--
-- El costo promedio ponderado y el costo con impuestos ya no se redondean al
-- centavo al guardarlos, solo al mostrarlos. Los valores existentes no
-- cambian. Las ventas y los apartados siguen congelando el costo al centavo.

ALTER TABLE products
  MODIFY purchase_price decimal(16,6) NOT NULL DEFAULT '0.000000';

ALTER TABLE purchase_items
  MODIFY unit_cost   decimal(16,6) NOT NULL,
  MODIFY cost_before decimal(16,6) NOT NULL,
  MODIFY cost_after  decimal(16,6) NOT NULL;
