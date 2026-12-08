-- Owner decision: customer cheques use the currency BANK box until cheque clearing ships.
ALTER TYPE "PaymentMethod" ADD VALUE 'CHECK';
