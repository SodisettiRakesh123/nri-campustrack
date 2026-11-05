-- NRI CampusTrack 2.0 additive migration. Safe to run after the original schema.sql.
BEGIN;

CREATE TABLE IF NOT EXISTS breakdown_reports (
  id BIGSERIAL PRIMARY KEY,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  bus_id INTEGER NOT NULL REFERENCES buses(id),
  driver_id INTEGER NOT NULL REFERENCES users(id),
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACKNOWLEDGED','RESOLVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(180) NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS push_tokens (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expo_push_token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL CHECK (platform IN ('android','ios')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id);

CREATE TABLE IF NOT EXISTS driver_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  verified_by INTEGER REFERENCES users(id),
  verified_at TIMESTAMPTZ
);
INSERT INTO driver_profiles(user_id)
  SELECT id FROM users WHERE role='DRIVER'
  ON CONFLICT(user_id) DO NOTHING;

-- Resolve any historical duplicate open trips before adding the one-open-trip constraint.
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY bus_id ORDER BY started_at DESC, id DESC) AS rn
  FROM trips WHERE ended_at IS NULL
)
UPDATE trips SET ended_at=now() WHERE id IN (SELECT id FROM ranked WHERE rn>1);

-- Enforce at most one active trip per bus, including concurrent requests.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_trip_per_bus
  ON trips(bus_id) WHERE ended_at IS NULL;

-- Prevent duplicate pending backup requests for the same assignment.
WITH ranked_requests AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY assignment_id ORDER BY created_at DESC, id DESC) AS rn
  FROM replacement_requests WHERE status='PENDING'
)
UPDATE replacement_requests SET status='SUPERSEDED'
WHERE id IN (SELECT id FROM ranked_requests WHERE rn>1);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_pending_replacement_per_assignment
  ON replacement_requests(assignment_id) WHERE status='PENDING';

CREATE INDEX IF NOT EXISTS idx_student_bus_student ON student_bus(student_id);
CREATE INDEX IF NOT EXISTS idx_assignments_active_driver_date
  ON assignments(active_driver_id, service_date);

COMMIT;
