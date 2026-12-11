-- Accounting-only location snapshots; existing cost/quantity columns are unchanged.
ALTER TABLE stock_movements ADD COLUMN "accountingLocationCostUsd" DECIMAL(18,6), ADD COLUMN "accountingGroupId" UUID;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_accounting_location_value_check CHECK ("accountingLocationCostUsd" IS NULL OR "accountingLocationCostUsd">=0);
CREATE INDEX stock_movements_accountingGroupId_idx ON stock_movements("accountingGroupId");

-- NULL means the presentation choice was not saved on a historical line.
ALTER TABLE supplier_purchase_lines ADD COLUMN "priceIncludesVat" BOOLEAN, ADD COLUMN "ledgerAccountId" UUID;
ALTER TABLE supplier_purchase_lines ADD CONSTRAINT supplier_purchase_lines_ledgerAccountId_fkey FOREIGN KEY ("ledgerAccountId") REFERENCES ledger_accounts(id) ON DELETE RESTRICT;
ALTER TABLE supplier_transactions ADD COLUMN "counterAccountId" UUID;
ALTER TABLE supplier_transactions ADD CONSTRAINT supplier_transactions_counterAccountId_fkey FOREIGN KEY ("counterAccountId") REFERENCES ledger_accounts(id) ON DELETE RESTRICT;

-- Preserve a line's semantic role across later posting-rule changes.
ALTER TABLE journal_lines ADD COLUMN "accountSystemKey" VARCHAR(64);
CREATE INDEX journal_lines_accountSystemKey_idx ON journal_lines("accountSystemKey");

CREATE TABLE accounting_valuation_pools (
  id VARCHAR(80) PRIMARY KEY,
  "exactUsd" DECIMAL(24,6) NOT NULL,
  "postedUsd" DECIMAL(18,2) NOT NULL
);
