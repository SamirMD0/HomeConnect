-- Accountant role (returns policy, assessment section 12). By default an
-- accountant has employee rights; it may also post sales returns immediately
-- within the admin's limits. Adding an enum value is non-destructive.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'ACCOUNTANT';
