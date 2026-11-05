
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { Server } from 'socket.io';

import { pool } from './db.js';
import { auth, allow } from './auth.js';
import adminBuses from './admin-buses.js';
import adminDrivers from './admin-drivers.js';
import adminStudents from './admin-students.js';
import adminRoutes from './admin-routes.js';
import driverOperations from './driver-operations.js';

dotenv.config();

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.includes('replace-this')) {
  console.warn('WARNING: Set a strong JWT_SECRET in .env before deployment.');
}

const app = express();
const server = http.createServer(app);

const webOrigin = process.env.WEB_ORIGIN || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : 'http://localhost:5173');

const io = new Server(server, {
  cors: { origin: webOrigin }
});

// Socket connections must authenticate just like REST requests.
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));
    socket.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    next(new Error('Invalid or expired token'));
  }
});

app.use(cors({ origin: webOrigin }));
app.use(express.json({ limit: '2mb' }));

// HEALTH CHECK
app.get('/api/health', (_, res) => {
  res.json({ ok: true, service: 'NRI CampusTrack API' });
});

// ADMIN MANAGEMENT APIs
app.use('/api/admin/buses', adminBuses);
app.use('/api/admin/drivers', adminDrivers);
app.use('/api/admin/students', adminStudents);
app.use('/api/admin/routes', adminRoutes);
app.use('/api', driverOperations);

// LOGIN
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    const q = await pool.query(
      `SELECT id, name, email, password_hash, role
       FROM users WHERE email=$1`,
      [email.toLowerCase()]
    );

    const u = q.rows[0];

    if (!u || !(await bcrypt.compare(password, u.password_hash))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign(
      {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role
      },
      process.env.JWT_SECRET,
      { expiresIn: '12h' }
    );

    res.json({
      token,
      user: {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// CURRENT USER
app.get('/api/me', auth, (req, res) => {
  res.json({ user: req.user });
});

// BUS LIST
app.get('/api/buses', auth, async (req, res) => {
  try {
    const studentFilter = req.user.role === 'STUDENT'
      ? 'JOIN student_bus sb ON sb.bus_id=b.id AND sb.student_id=$1'
      : '';

    const params = req.user.role === 'STUDENT'
      ? [req.user.id]
      : [];

    const q = await pool.query(
      `SELECT
        b.id,
        b.code,
        b.registration_no,
        b.capacity,
        b.status,
        b.latitude,
        b.longitude,
        b.location_updated_at,
        a.active_driver_id,
        u.name AS driver_name,
        r.name AS route_name
       FROM buses b
       ${studentFilter}
       LEFT JOIN assignments a
         ON a.bus_id=b.id AND a.service_date=CURRENT_DATE
       LEFT JOIN users u ON u.id=a.active_driver_id
       LEFT JOIN routes r ON r.id=a.route_id
       ORDER BY b.code`,
      params
    );

    res.json({ buses: q.rows });
  } catch (error) {
    console.error('Bus list error:', error);
    res.status(500).json({ error: 'Unable to load buses' });
  }
});

// DRIVER CHECK-IN
app.post('/api/driver/check-in', auth, allow('DRIVER'), async (req, res) => {
  try {
    const q = await pool.query(
      `UPDATE assignments
       SET status='CHECKED_IN'
       WHERE active_driver_id=$1
       AND service_date=CURRENT_DATE
       RETURNING id,bus_id`,
      [req.user.id]
    );

    if (!q.rowCount) {
      return res.status(404).json({
        error: 'No active bus assignment for today'
      });
    }

    await pool.query('UPDATE driver_profiles SET is_available=FALSE WHERE user_id=$1', [req.user.id]);

    await pool.query(
      `INSERT INTO audit_logs(actor_id,action,details)
       VALUES($1,'DRIVER_CHECK_IN',$2)`,
      [
        req.user.id,
        JSON.stringify({ assignmentId: q.rows[0].id })
      ]
    );

    res.json({ ok: true, assignment: q.rows[0] });
  } catch (error) {
    console.error('Check-in error:', error);
    res.status(500).json({ error: 'Check-in failed' });
  }
});

// DRIVER GPS LOCATION
app.post('/api/driver/location', auth, allow('DRIVER'), async (req, res) => {
  try {
    const { latitude, longitude } = req.body;

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      return res.status(400).json({
        error: 'Valid latitude and longitude required'
      });
    }

    const a = await pool.query(
      `SELECT bus_id
       FROM assignments
       WHERE active_driver_id=$1
       AND service_date=CURRENT_DATE`,
      [req.user.id]
    );

    if (!a.rowCount) {
      return res.status(403).json({
        error: 'No active bus assignment'
      });
    }

    const busId = a.rows[0].bus_id;

    const q = await pool.query(
      `UPDATE buses
       SET latitude=$1,
           longitude=$2,
           status='ON_ROUTE',
           location_updated_at=now()
       WHERE id=$3
       RETURNING id,code,latitude,longitude,location_updated_at`,
      [latitude, longitude, busId]
    );

    const location = q.rows[0];

    io.to('bus:' + busId).emit('bus:location', location);
    io.to('role:ADMIN').emit('bus:location', location);

    res.json({ ok: true, location });
  } catch (error) {
    console.error('GPS error:', error);
    res.status(500).json({ error: 'Unable to update GPS location' });
  }
});

// CREATE REPLACEMENT REQUEST
async function sendPushToUsers(userIds, title, body, data = {}) {
  try {
    const ids = [...new Set(userIds.filter(Boolean).map(Number))];
    if (!ids.length) return;
    const q = await pool.query(
      'SELECT expo_push_token FROM push_tokens WHERE user_id=ANY($1::int[])',
      [ids]
    );
    const messages = q.rows.map(row => ({
      to: row.expo_push_token,
      sound: 'default',
      title,
      body,
      data,
      priority: 'high'
    }));
    for (let i = 0; i < messages.length; i += 100) {
      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(messages.slice(i, i + 100))
      });
      if (!response.ok) {
        const detail = await response.text();
        throw new Error('Expo push service returned ' + response.status + ': ' + detail);
      }
    }
  } catch (error) {
    // Push delivery is best-effort; never roll back a valid transport assignment.
    console.error('Push notification delivery failed:', error.message);
  }
}

async function createReplacement(assignment, absentDriverId) {
  const a = await pool.query(
    `SELECT a.backup_driver_id, dp.is_verified, dp.is_available
     FROM assignments a
     LEFT JOIN driver_profiles dp ON dp.user_id=a.backup_driver_id
     WHERE a.id=$1`,
    [assignment.id]
  );

  const backup = a.rows[0]?.backup_driver_id;

  if (!backup) {
    throw new Error('No backup driver configured');
  }
  if (!a.rows[0].is_verified || !a.rows[0].is_available) {
    throw new Error('Configured backup driver must be verified and available by an administrator');
  }

  const q = await pool.query(
    `INSERT INTO replacement_requests
     (assignment_id,absent_driver_id,backup_driver_id)
     VALUES($1,$2,$3)
     RETURNING *`,
    [assignment.id, absentDriverId, backup]
  );

  await pool.query(
    `INSERT INTO notifications(user_id,title,message)
     VALUES($1,'Backup driving request','You have been requested to cover a bus duty. Open CampusTrack to review.')`,
    [backup]
  );
  await pool.query(
    `INSERT INTO notifications(user_id,title,message)
     SELECT sb.student_id,'Bus driver update','Your assigned bus has reported a driver absence. A replacement is being arranged.'
     FROM student_bus sb WHERE sb.bus_id=$1`,
    [assignment.bus_id]
  );

  const replacementEvent = {
    requestId: q.rows[0].id,
    busId: assignment.bus_id,
    backupDriverId: backup
  };
  io.to('user:' + backup).emit('replacement:created', replacementEvent);
  const students = await pool.query('SELECT student_id FROM student_bus WHERE bus_id=$1', [assignment.bus_id]);
  await sendPushToUsers([backup, ...students.rows.map(row => row.student_id)], 'CampusTrack bus duty update', 'A driver replacement is being arranged for your bus.', { busId: assignment.bus_id, type: 'driver-replacement' });
  io.to('bus:' + assignment.bus_id).emit('replacement:created', replacementEvent);
  io.to('role:ADMIN').emit('replacement:created', replacementEvent);

  return q.rows[0];
}

// DRIVER REPORT ABSENCE
app.post('/api/driver/report-absence', auth, allow('DRIVER'), async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT id,bus_id
       FROM assignments
       WHERE primary_driver_id=$1
       AND service_date=CURRENT_DATE`,
      [req.user.id]
    );

    if (!q.rowCount) {
      return res.status(404).json({
        error: 'No primary assignment found'
      });
    }

    await createReplacement(q.rows[0], req.user.id);

    res.json({
      ok: true,
      message: 'Absence reported; backup driver has been notified.'
    });
  } catch (error) {
    console.error('Absence error:', error);
    res.status(409).json({ error: error.message });
  }
});

// ADMIN REPORT ABSENCE
app.post('/api/admin/assignments/:id/report-absence', auth, allow('ADMIN'), async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT id,bus_id,primary_driver_id
       FROM assignments
       WHERE id=$1 AND service_date=CURRENT_DATE`,
      [req.params.id]
    );

    if (!q.rowCount) {
      return res.status(404).json({ error: 'Assignment not found' });
    }

    const request = await createReplacement(
      q.rows[0],
      q.rows[0].primary_driver_id
    );

    res.json({ ok: true, request });
  } catch (error) {
    res.status(409).json({ error: error.message });
  }
});

// ADMIN VIEW REPLACEMENT REQUESTS
app.get('/api/admin/replacement-requests', auth, allow('ADMIN'), async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT
        rr.*,
        b.code AS bus_code,
        u.name AS backup_name
       FROM replacement_requests rr
       JOIN assignments a ON a.id=rr.assignment_id
       JOIN buses b ON b.id=a.bus_id
       JOIN users u ON u.id=rr.backup_driver_id
       WHERE rr.status='PENDING'
       ORDER BY rr.created_at DESC`
    );

    res.json({ requests: q.rows });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load replacement requests' });
  }
});

// DRIVER VIEW REPLACEMENT REQUESTS
app.get('/api/driver/replacement-requests', auth, allow('DRIVER'), async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT
        rr.id,
        rr.status,
        rr.created_at,
        b.code AS bus_code,
        r.name AS route_name
       FROM replacement_requests rr
       JOIN assignments a ON a.id=rr.assignment_id
       JOIN buses b ON b.id=a.bus_id
       LEFT JOIN routes r ON r.id=a.route_id
       WHERE rr.backup_driver_id=$1
       AND rr.status='PENDING'
       ORDER BY rr.created_at DESC`,
      [req.user.id]
    );

    res.json({ requests: q.rows });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load driver requests' });
  }
});

// DRIVER ACCEPT REPLACEMENT
app.post('/api/driver/replacement-requests/:id/accept', auth, allow('DRIVER'), async (req, res) => {
  const c = await pool.connect();

  try {
    await c.query('BEGIN');

    const r = await c.query(
      `SELECT *
       FROM replacement_requests
       WHERE id=$1
       FOR UPDATE`,
      [req.params.id]
    );

    if (!r.rowCount || r.rows[0].status !== 'PENDING') {
      throw new Error('Request is no longer available');
    }

    const rr = r.rows[0];

    if (rr.backup_driver_id !== req.user.id) {
      throw new Error('This request is assigned to another driver');
    }

    const driver = await c.query(
      `SELECT u.id FROM users u JOIN driver_profiles dp ON dp.user_id=u.id
       WHERE u.id=$1 AND u.role='DRIVER' AND dp.is_verified=TRUE AND dp.is_available=TRUE`,
      [req.user.id]
    );
    if (!driver.rowCount) throw new Error('Only a registered driver can accept this duty');

    const assignment = await c.query(
      `SELECT id,bus_id,active_driver_id FROM assignments WHERE id=$1 FOR UPDATE`,
      [rr.assignment_id]
    );
    if (!assignment.rowCount || assignment.rows[0].active_driver_id !== rr.absent_driver_id) {
      throw new Error('This assignment has already been changed');
    }
    await c.query('SELECT pg_advisory_xact_lock($1::bigint)', [req.user.id]);
    const otherDuty = await c.query(
      `SELECT id FROM assignments WHERE active_driver_id=$1 AND service_date=CURRENT_DATE
       AND id<>$2 AND status NOT IN ('COMPLETED','CANCELLED') FOR UPDATE`,
      [req.user.id, rr.assignment_id]
    );
    if (otherDuty.rowCount) throw new Error('You already control another active bus duty today');

    await c.query(
      `UPDATE assignments SET active_driver_id=$1,status='REASSIGNED' WHERE id=$2`,
      [req.user.id, rr.assignment_id]
    );

    await c.query(
      `UPDATE trips SET driver_id=$1 WHERE bus_id=$2 AND ended_at IS NULL`,
      [req.user.id, assignment.rows[0].bus_id]
    );
    await c.query(`UPDATE driver_profiles SET is_available=FALSE WHERE user_id=$1`, [req.user.id]);

    await c.query(
      `INSERT INTO notifications(user_id,title,message)
       SELECT sb.student_id,'Replacement driver confirmed','A verified backup driver has accepted your bus duty.'
       FROM student_bus sb WHERE sb.bus_id=$1`,
      [assignment.rows[0].bus_id]
    );

    await c.query(
      `UPDATE replacement_requests
       SET status='ACCEPTED',accepted_at=now()
       WHERE id=$1`,
      [rr.id]
    );

    await c.query(
      `INSERT INTO audit_logs(actor_id,action,details)
       VALUES($1,'BACKUP_DRIVER_ACCEPTED',$2)`,
      [
        req.user.id,
        JSON.stringify({ assignmentId: rr.assignment_id })
      ]
    );

    await c.query('COMMIT');

    io.in('user:' + rr.absent_driver_id).socketsLeave('bus:' + assignment.rows[0].bus_id);
    io.in('user:' + req.user.id).socketsJoin('bus:' + assignment.rows[0].bus_id);
    const assignmentEvent = { assignmentId: rr.assignment_id, newDriverId: req.user.id, busId: assignment.rows[0].bus_id };
    io.to('bus:' + assignment.rows[0].bus_id).emit('assignment:changed', assignmentEvent);
    io.to('user:' + req.user.id).emit('assignment:changed', assignmentEvent);
    io.to('role:ADMIN').emit('assignment:changed', assignmentEvent);
    const studentRows = await c.query('SELECT student_id FROM student_bus WHERE bus_id=$1', [assignment.rows[0].bus_id]);
    await sendPushToUsers(studentRows.rows.map(row => row.student_id), 'CampusTrack driver confirmed', 'A verified replacement driver has accepted your bus duty.', { busId: assignment.rows[0].bus_id, type: 'driver-confirmed' });

    res.json({
      ok: true,
      message: 'You are now assigned to this bus.'
    });
  } catch (error) {
    await c.query('ROLLBACK');
    res.status(409).json({ error: error.message });
  } finally {
    c.release();
  }
});

// ADMIN CREATE OR UPDATE ASSIGNMENT
app.get('/api/admin/assignments', auth, allow('ADMIN'), async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT a.id,a.bus_id,a.route_id,a.primary_driver_id,a.backup_driver_id,
        a.active_driver_id,a.service_date,a.status,b.code AS bus_code,
        r.name AS route_name,p.name AS primary_driver_name,
        d.name AS backup_driver_name,x.name AS active_driver_name
       FROM assignments a
       JOIN buses b ON b.id=a.bus_id
       LEFT JOIN routes r ON r.id=a.route_id
       LEFT JOIN users p ON p.id=a.primary_driver_id
       LEFT JOIN users d ON d.id=a.backup_driver_id
       LEFT JOIN users x ON x.id=a.active_driver_id
       WHERE a.service_date=CURRENT_DATE
       ORDER BY b.code`
    );
    res.json({ assignments: q.rows });
  } catch (error) {
    console.error('Assignment list error:', error);
    res.status(500).json({ error: 'Unable to load bus assignments' });
  }
});

app.post('/api/admin/assignments', auth, allow('ADMIN'), async (req, res) => {
  try {
    const {
      busId,
      routeId,
      primaryDriverId,
      backupDriverId
    } = req.body;

    if (!busId || !primaryDriverId) {
      return res.status(400).json({
        error: 'busId and primaryDriverId required'
      });
    }

    if (backupDriverId && Number(backupDriverId) === Number(primaryDriverId)) {
      return res.status(400).json({ error: 'Primary and backup drivers must be different people' });
    }
    const driverIds = [primaryDriverId, backupDriverId].filter(Boolean).map(Number);
    const eligible = await pool.query(
      `SELECT u.id FROM users u
       JOIN driver_profiles dp ON dp.user_id=u.id
       WHERE u.id=ANY($1::int[]) AND u.role='DRIVER'
         AND dp.is_verified=TRUE AND dp.is_available=TRUE`,
      [driverIds]
    );
    if (eligible.rowCount !== driverIds.length) {
      return res.status(409).json({ error: 'Every assigned driver must be verified and available in Driver Management' });
    }
    const occupied = await pool.query(
      `SELECT id FROM assignments
       WHERE active_driver_id=ANY($1::int[]) AND service_date=CURRENT_DATE
         AND bus_id<>$2 AND status NOT IN ('COMPLETED','CANCELLED')`,
      [driverIds, busId]
    );
    if (occupied.rowCount) {
      return res.status(409).json({ error: 'A selected driver already controls another active bus duty today' });
    }
    const openTrip = await pool.query(
      'SELECT id FROM trips WHERE bus_id=$1 AND ended_at IS NULL',
      [busId]
    );
    if (openTrip.rowCount) {
      return res.status(409).json({ error: 'Cannot change a bus assignment while its trip is active' });
    }

    const previous = await pool.query('SELECT active_driver_id FROM assignments WHERE bus_id=$1 AND service_date=CURRENT_DATE', [busId]);
    const q = await pool.query(
      `INSERT INTO assignments
       (bus_id,route_id,primary_driver_id,backup_driver_id,active_driver_id)
       VALUES($1,$2,$3,$4,$3)
       ON CONFLICT(bus_id,service_date)
       DO UPDATE SET
         route_id=EXCLUDED.route_id,
         primary_driver_id=EXCLUDED.primary_driver_id,
         backup_driver_id=EXCLUDED.backup_driver_id,
         active_driver_id=EXCLUDED.active_driver_id
       RETURNING *`,
      [
        busId,
        routeId || null,
        primaryDriverId,
        backupDriverId || null
      ]
    );

    if (previous.rows[0]?.active_driver_id && previous.rows[0].active_driver_id !== q.rows[0].active_driver_id) {
      io.in('user:' + previous.rows[0].active_driver_id).socketsLeave('bus:' + busId);
    }
    io.in('user:' + q.rows[0].active_driver_id).socketsJoin('bus:' + busId);
    const assignmentEvent = { assignmentId: q.rows[0].id, busId, newDriverId: q.rows[0].active_driver_id };
    io.to('bus:' + busId).emit('assignment:changed', assignmentEvent);
    io.to('user:' + q.rows[0].active_driver_id).emit('assignment:changed', assignmentEvent);
    io.to('role:ADMIN').emit('assignment:changed', assignmentEvent);
    res.json({ assignment: q.rows[0] });
  } catch (error) {
    console.error('Assignment error:', error);
    res.status(500).json({ error: 'Unable to save assignment' });
  }
});

// Serve the compiled dashboard from the same origin in the production container.
if (process.env.WEB_DIST_DIR) {
  app.use(express.static(process.env.WEB_DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(process.env.WEB_DIST_DIR, 'index.html'));
  });
}

// SOCKET.IO
io.on('connection', async socket => {
  const user = socket.user;
  socket.join('user:' + user.id);
  if (user.role === 'ADMIN') socket.join('role:ADMIN');
  if (user.role === 'STUDENT') {
    const assigned = await pool.query('SELECT bus_id FROM student_bus WHERE student_id=$1', [user.id]);
    for (const row of assigned.rows) socket.join('bus:' + row.bus_id);
  }
  if (user.role === 'DRIVER') {
    const assigned = await pool.query(
      'SELECT bus_id FROM assignments WHERE active_driver_id=$1 AND service_date=CURRENT_DATE',
      [user.id]
    );
    for (const row of assigned.rows) socket.join('bus:' + row.bus_id);
  }
  socket.emit('connected', { ok: true });
});

// START SERVER
const port = process.env.PORT || 4000;

server.listen(port, () => {
  console.log(`CampusTrack API listening on ${port}`);
});
