-- An admin's answer to a captured event that needed review: either it was
-- rebuilt from the current source and posted as a new event, or accepted as
-- having no ledger effect. Who, when and why stay here; the reviewed event and
-- every posted journal entry are left untouched. Additive only.
CREATE TABLE "accounting_event_resolutions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "eventId" UUID NOT NULL,
  "action" VARCHAR(24) NOT NULL,
  "reason" TEXT,
  "newEventId" UUID,
  "userId" UUID NOT NULL,
  "resolvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "accounting_event_resolutions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "accounting_event_resolutions_action_check" CHECK ("action" IN ('REBUILT', 'ACCEPTED_NO_EFFECT')),
  CONSTRAINT "accounting_event_resolutions_reason_check" CHECK ("action" <> 'ACCEPTED_NO_EFFECT' OR length(btrim("reason")) > 0)
);
CREATE UNIQUE INDEX "accounting_event_resolutions_eventId_key" ON "accounting_event_resolutions"("eventId");
ALTER TABLE "accounting_event_resolutions" ADD CONSTRAINT "accounting_event_resolutions_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "accounting_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
