-- Enum additions must commit before a later transaction uses their values.
ALTER TYPE "StockMovementType" ADD VALUE 'BRANCH_OPENING';
ALTER TYPE "StockMovementType" ADD VALUE 'STOCK_PLACEMENT';
ALTER TYPE "StockMovementType" ADD VALUE 'UNASSIGNED_ADD';
ALTER TYPE "StockMovementType" ADD VALUE 'UNASSIGNED_REMOVE';
ALTER TYPE "StockMovementType" ADD VALUE 'UNASSIGNED_WRITE_OFF';
ALTER TYPE "StockMovementType" ADD VALUE 'TRANSFER_OUT';
ALTER TYPE "StockMovementType" ADD VALUE 'TRANSFER_IN';
ALTER TYPE "StockMovementType" ADD VALUE 'TRANSFER_CANCEL';
