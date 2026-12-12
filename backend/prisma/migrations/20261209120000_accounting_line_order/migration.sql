-- Stable print and reversal ordering; existing journal values are unchanged.
ALTER TABLE "journal_lines" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
