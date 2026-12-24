-- The phones get each customer's deposits on the customer record, and nearly every change already re-sends it:
-- using or removing a deposit re-saves the debt, which re-sends the order and the customer.
-- A deposit paid by cheque can be refunded only once the cheque clears.
CREATE FUNCTION sync_capture_cheque_customer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(74103, 1);
  INSERT INTO sync_changes (entity, entity_id, branch_id, op)
    SELECT 'customer', p."customerId", p."branchId", 'upsert' FROM payments p
    WHERE p.id = NEW."paymentId" AND p."customerId" IS NOT NULL;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sync_changes_cheque_customer AFTER UPDATE OF status ON cheques
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION sync_capture_cheque_customer();

-- First send, for phones already in use: customers with deposits or open orders, and orders a deposit was used on
SELECT pg_advisory_xact_lock_shared(74103, 1);
INSERT INTO sync_changes (entity, entity_id, branch_id, op)
SELECT 'customer', c.id, c."branchId", 'upsert' FROM customers c
WHERE c."deletedAt" IS NULL AND (
  EXISTS (SELECT 1 FROM customer_advances a WHERE a."customerId" = c.id)
  OR EXISTS (SELECT 1 FROM prepaid_purchases p JOIN debts d ON d.id = p."debtId" WHERE d."customerId" = c.id)
  OR EXISTS (SELECT 1 FROM sales_orders o WHERE o."customerId" = c.id
    AND o."fulfillmentStatus" IN ('DRAFT', 'CONFIRMED', 'PREPARING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY')));
INSERT INTO sync_changes (entity, entity_id, branch_id, op)
SELECT 'sales_order', o.id, o."branchId", 'upsert' FROM sales_orders o
WHERE EXISTS (SELECT 1 FROM customer_advance_applications x LEFT JOIN installments i ON i.id = x."installmentId"
  WHERE x."voidedAt" IS NULL AND (x."debtId" = o."debtId" OR i."installmentPlanId" = o."installmentPlanId"));
