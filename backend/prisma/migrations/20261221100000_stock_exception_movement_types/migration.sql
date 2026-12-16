-- M9 stock exceptions. Enum additions must commit before a later transaction uses their values.
ALTER TYPE "StockMovementType" ADD VALUE 'EXCEPTION_HOLD';
ALTER TYPE "StockMovementType" ADD VALUE 'EXCEPTION_RELEASE';
