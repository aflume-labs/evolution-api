ALTER TABLE "Instance"
  ADD COLUMN "pausedAt" TIMESTAMPTZ(3),
  ADD COLUMN "pauseReason" VARCHAR(32),
  ADD CONSTRAINT "Instance_pause_check" CHECK (
    ("pausedAt" IS NULL) = ("pauseReason" IS NULL)
    AND "pauseReason" IN ('route_parked', 'proxy_outage_paused')
  );
