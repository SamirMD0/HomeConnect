-- A write-off recognizes an existing shortage as a loss; it moves no cash.
CREATE TABLE staff_shortage_write_offs (
  id UUID NOT NULL,
  "shortageId" UUID NOT NULL,
  "branchId" UUID NOT NULL,
  "businessDate" DATE NOT NULL,
  "exchangeRate" DECIMAL(18,6) NOT NULL,
  "baseUsd" DECIMAL(18,2) NOT NULL,
  reason TEXT NOT NULL,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT staff_shortage_write_offs_pkey PRIMARY KEY (id),
  CONSTRAINT staff_shortage_write_offs_shortage_fkey FOREIGN KEY ("shortageId") REFERENCES staff_shortages(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT staff_shortage_write_offs_branch_fkey FOREIGN KEY ("branchId") REFERENCES branches(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT staff_shortage_write_offs_creator_fkey FOREIGN KEY ("createdById") REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT staff_shortage_write_offs_values_check CHECK ("exchangeRate" > 0 AND "baseUsd" >= 0 AND length(trim(reason)) > 0)
);
CREATE UNIQUE INDEX "staff_shortage_write_offs_shortageId_key" ON staff_shortage_write_offs("shortageId");
CREATE INDEX "staff_shortage_write_offs_branchId_businessDate_idx" ON staff_shortage_write_offs("branchId", "businessDate");
