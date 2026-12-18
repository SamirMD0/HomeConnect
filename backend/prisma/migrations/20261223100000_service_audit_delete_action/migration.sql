-- Bulk product delete (2.10.x): an audit row records each deleted product.
-- The audit keeps a snapshot of the product, because the product row is gone.
ALTER TYPE "ServiceAuditAction" ADD VALUE IF NOT EXISTS 'DELETE';
