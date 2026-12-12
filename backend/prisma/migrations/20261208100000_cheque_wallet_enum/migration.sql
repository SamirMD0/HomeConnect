-- New values precede the migration that uses them. All Phase 3A constraints stay intact.
ALTER TYPE "CashBoxKind" ADD VALUE 'CHEQUE_WALLET';
CREATE TYPE "ExpenseCategoryKind" AS ENUM ('EXPENSE', 'OWNER_WITHDRAWAL', 'CAPITAL_IN');
CREATE TYPE "ChequeDirection" AS ENUM ('IN', 'OUT');
CREATE TYPE "ChequeStatus" AS ENUM ('ON_HAND', 'DEPOSITED', 'CLEARED', 'BOUNCED', 'RETURNED_TO_CUSTOMER', 'ISSUED', 'CANCELLED');
