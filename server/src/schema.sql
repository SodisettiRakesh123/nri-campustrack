CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ADMIN','DRIVER','STUDENT')),
  phone TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS buses (
  id SERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  registration_no TEXT UNIQUE,
  capacity INTEGER NOT NULL DEFAULT 50,
  status TEXT NOT NULL DEFAULT 'IDLE',
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  location_updated_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS routes (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT
);
CREATE TABLE IF NOT EXISTS route_stops (
  id SERIAL PRIMARY KEY,
  route_id INTEGER REFERENCES routes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  stop_order INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS student_bus (
  student_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  bus_id INTEGER REFERENCES buses(id) ON DELETE CASCADE,
  PRIMARY KEY(student_id, bus_id)
);
CREATE TABLE IF NOT EXISTS assignments (
  id SERIAL PRIMARY KEY,
  bus_id INTEGER REFERENCES buses(id),
  route_id INTEGER REFERENCES routes(id),
  primary_driver_id INTEGER REFERENCES users(id),
  backup_driver_id INTEGER REFERENCES users(id),
  active_driver_id INTEGER REFERENCES users(id),
  service_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'SCHEDULED',
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(bus_id, service_date)
);
CREATE TABLE IF NOT EXISTS replacement_requests (
  id SERIAL PRIMARY KEY,
  assignment_id INTEGER REFERENCES assignments(id) ON DELETE CASCADE,
  absent_driver_id INTEGER REFERENCES users(id),
  backup_driver_id INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ DEFAULT now(),
  accepted_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS trips (
  id SERIAL PRIMARY KEY,
  bus_id INTEGER REFERENCES buses(id),
  driver_id INTEGER REFERENCES users(id),
  route_id INTEGER REFERENCES routes(id),
  started_at TIMESTAMPTZ DEFAULT now(),
  ended_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  details JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assignments_date ON assignments(service_date);
CREATE INDEX IF NOT EXISTS idx_bus_location_updated ON buses(location_updated_at);
