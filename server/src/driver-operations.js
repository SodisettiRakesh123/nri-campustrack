import express from 'express';
import { pool } from './db.js';
import { auth, allow } from './auth.js';

const router = express.Router();

// Start one trip for the driver's currently active assignment.
// The assignment row is locked so two devices cannot start the same duty.
router.post('/driver/trip/start', auth, allow('DRIVER'), async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const a = await c.query(
      `SELECT id,bus_id,route_id,status FROM assignments
       WHERE active_driver_id=$1 AND service_date=CURRENT_DATE
       FOR UPDATE`, [req.user.id]
    );
    if (!a.rowCount) throw Object.assign(new Error('No active assignment for today'), { status: 404 });
    const assignment = a.rows[0];
    if (!['CHECKED_IN','REASSIGNED','IN_PROGRESS'].includes(assignment.status)) {
      throw Object.assign(new Error('Check in before starting the trip'), { status: 409 });
    }
    const existing = await c.query(
      `SELECT id FROM trips WHERE bus_id=$1 AND ended_at IS NULL FOR UPDATE`,
      [assignment.bus_id]
    );
    if (existing.rowCount) throw Object.assign(new Error('A trip is already active for this bus'), { status: 409 });
    const trip = await c.query(
      `INSERT INTO trips(bus_id,driver_id,route_id,started_at)
       VALUES($1,$2,$3,now()) RETURNING *`,
      [assignment.bus_id, req.user.id, assignment.route_id]
    );
    await c.query(`UPDATE assignments SET status='IN_PROGRESS' WHERE id=$1`, [assignment.id]);
    await c.query(`UPDATE buses SET status='ON_ROUTE' WHERE id=$1`, [assignment.bus_id]);
    await c.query(
      `INSERT INTO audit_logs(actor_id,action,details) VALUES($1,'TRIP_STARTED',$2)`,
      [req.user.id, JSON.stringify({ tripId: trip.rows[0].id, assignmentId: assignment.id })]
    );
    await c.query('COMMIT');
    res.status(201).json({ ok: true, trip: trip.rows[0] });
  } catch (error) {
    await c.query('ROLLBACK');
    res.status(error.status || 409).json({ error: error.message || 'Unable to start trip' });
  } finally { c.release(); }
});

router.post('/driver/trip/end', auth, allow('DRIVER'), async (req, res) => {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const a = await c.query(
      `SELECT id,bus_id FROM assignments
       WHERE active_driver_id=$1 AND service_date=CURRENT_DATE FOR UPDATE`,
      [req.user.id]
    );
    if (!a.rowCount) throw Object.assign(new Error('No active assignment found'), { status: 404 });
    const trip = await c.query(
      `UPDATE trips SET ended_at=now()
       WHERE bus_id=$1 AND driver_id=$2 AND ended_at IS NULL RETURNING *`,
      [a.rows[0].bus_id, req.user.id]
    );
    if (!trip.rowCount) throw Object.assign(new Error('No active trip to end'), { status: 409 });
    await c.query(`UPDATE assignments SET status='COMPLETED' WHERE id=$1`, [a.rows[0].id]);
    await c.query(`UPDATE buses SET status='IDLE' WHERE id=$1`, [a.rows[0].bus_id]);
    await c.query(`UPDATE driver_profiles SET is_available=TRUE WHERE user_id=$1`, [req.user.id]);
    await c.query(
      `INSERT INTO audit_logs(actor_id,action,details) VALUES($1,'TRIP_ENDED',$2)`,
      [req.user.id, JSON.stringify({ tripId: trip.rows[0].id, assignmentId: a.rows[0].id })]
    );
    await c.query('COMMIT');
    res.json({ ok: true, trip: trip.rows[0] });
  } catch (error) {
    await c.query('ROLLBACK');
    res.status(error.status || 409).json({ error: error.message || 'Unable to end trip' });
  } finally { c.release(); }
});

// Student profile and assigned vehicle, using existing student_bus and assignments data.
router.get('/student/overview', auth, allow('STUDENT'), async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT b.id,b.code,b.registration_no,b.status,b.latitude,b.longitude,
        b.location_updated_at,a.route_id,r.name AS route_name,
        u.name AS driver_name,u.phone AS driver_phone
       FROM student_bus sb
       JOIN buses b ON b.id=sb.bus_id
       LEFT JOIN assignments a ON a.bus_id=b.id AND a.service_date=CURRENT_DATE
       LEFT JOIN routes r ON r.id=a.route_id
       LEFT JOIN users u ON u.id=a.active_driver_id
       WHERE sb.student_id=$1 ORDER BY b.code`,
      [req.user.id]
    );
    res.json({ student: req.user, buses: q.rows });
  } catch (error) {
    console.error('Student overview error:', error);
    res.status(500).json({ error: 'Unable to load student transport details' });
  }
});

router.post('/driver/breakdown', auth, allow('DRIVER'), async (req, res) => {
  const description = String(req.body.description || '').trim();
  if (description.length < 5) return res.status(400).json({ error: 'Describe the breakdown (at least 5 characters)' });
  try {
    const a = await pool.query(
      `SELECT id,bus_id FROM assignments WHERE active_driver_id=$1
       AND service_date=CURRENT_DATE`, [req.user.id]
    );
    if (!a.rowCount) return res.status(404).json({ error: 'No active bus assignment' });
    const report = await pool.query(
      `INSERT INTO breakdown_reports(assignment_id,bus_id,driver_id,description)
       VALUES($1,$2,$3,$4) RETURNING id,created_at`,
      [a.rows[0].id,a.rows[0].bus_id,req.user.id,description]
    );
    await pool.query(
      `INSERT INTO audit_logs(actor_id,action,details) VALUES($1,'BREAKDOWN_REPORTED',$2)`,
      [req.user.id, JSON.stringify({ reportId: report.rows[0].id, busId: a.rows[0].bus_id })]
    );
    res.status(201).json({ ok: true, report: report.rows[0] });
  } catch (error) {
    console.error('Breakdown report error:', error);
    res.status(500).json({ error: 'Unable to submit breakdown report. Apply the database migration first.' });
  }
});

router.post('/notifications/register-token', auth, async (req, res) => {
  const token = String(req.body.token || '').trim();
  const platform = String(req.body.platform || '').toLowerCase();
  if (!/^(Expo|Exponent)PushToken\[[^\]]+\]$/.test(token) || !['android','ios'].includes(platform)) {
    return res.status(400).json({ error: 'A valid Expo push token and android/ios platform are required' });
  }
  try {
    await pool.query(
      `INSERT INTO push_tokens(user_id,expo_push_token,platform)
       VALUES($1,$2,$3)
       ON CONFLICT(expo_push_token) DO UPDATE
       SET user_id=EXCLUDED.user_id,platform=EXCLUDED.platform,updated_at=now()`,
      [req.user.id, token, platform]
    );
    res.status(201).json({ ok: true });
  } catch (error) {
    console.error('Push token registration failed:', error);
    res.status(500).json({ error: 'Unable to register this device for notifications' });
  }
});

router.delete('/notifications/register-token', auth, async (req, res) => {
  const token = String(req.body.token || '').trim();
  try {
    await pool.query('DELETE FROM push_tokens WHERE user_id=$1 AND expo_push_token=$2', [req.user.id, token]);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: 'Unable to unregister this device' });
  }
});

router.get('/admin/breakdown-reports', auth, allow('ADMIN'), async (_req, res) => {
  try {
    const q = await pool.query(
      `SELECT br.id,br.description,br.status,br.created_at,b.code AS bus_code,
        u.name AS driver_name,r.name AS route_name
       FROM breakdown_reports br
       JOIN buses b ON b.id=br.bus_id
       JOIN users u ON u.id=br.driver_id
       LEFT JOIN routes r ON r.id=(SELECT route_id FROM assignments WHERE id=br.assignment_id)
       ORDER BY br.created_at DESC LIMIT 200`
    );
    res.json({ reports: q.rows });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load breakdown reports. Apply the database migration first.' });
  }
});

router.patch('/admin/breakdown-reports/:id', auth, allow('ADMIN'), async (req, res) => {
  const status = String(req.body.status || '').toUpperCase();
  if (!['ACKNOWLEDGED','RESOLVED'].includes(status)) {
    return res.status(400).json({ error: 'Status must be ACKNOWLEDGED or RESOLVED' });
  }
  try {
    const q = await pool.query(
      `UPDATE breakdown_reports SET status=$1,
       resolved_at=CASE WHEN $1='RESOLVED' THEN now() ELSE resolved_at END
       WHERE id=$2 RETURNING id,status`,
      [status,req.params.id]
    );
    if (!q.rowCount) return res.status(404).json({ error: 'Breakdown report not found' });
    await pool.query(
      `INSERT INTO audit_logs(actor_id,action,details) VALUES($1,'BREAKDOWN_STATUS_CHANGED',$2)`,
      [req.user.id,JSON.stringify({ reportId: q.rows[0].id, status })]
    );
    res.json({ ok: true, report: q.rows[0] });
  } catch (error) {
    res.status(500).json({ error: 'Unable to update breakdown report' });
  }
});

router.get('/notifications', auth, async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT id,title,message,is_read,created_at FROM notifications
       WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`, [req.user.id]
    );
    res.json({ notifications: q.rows });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load notifications. Apply the database migration first.' });
  }
});

export default router;
