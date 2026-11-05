import express from 'express';
import { pool } from './db.js';
import { auth, allow } from './auth.js';

const router = express.Router();
router.use(auth, allow('ADMIN'));

function validateStops(stops) {
  if (!Array.isArray(stops)) throw new Error('stops must be an array');
  if (stops.length === 0) throw new Error('Add at least one stop to the route');
  return stops.map((stop, index) => {
    const latitude = Number(stop.latitude), longitude = Number(stop.longitude);
    if (!String(stop.name || '').trim() || !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) || Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180) {
      throw new Error('Stop ' + (index + 1) + ' needs a name and valid coordinates');
    }
    return { name: String(stop.name).trim(), latitude, longitude, stop_order: index + 1 };
  });
}

router.get('/', async (_req, res) => {
  try {
    const q = await pool.query(
      `SELECT r.id,r.name,r.description,
        COALESCE(json_agg(json_build_object(
          'id',s.id,'name',s.name,'latitude',s.latitude,
          'longitude',s.longitude,'stop_order',s.stop_order
        ) ORDER BY s.stop_order) FILTER (WHERE s.id IS NOT NULL),'[]') AS stops
       FROM routes r LEFT JOIN route_stops s ON s.route_id=r.id
       GROUP BY r.id ORDER BY r.name`
    );
    res.json({ routes: q.rows });
  } catch (error) {
    console.error('Route list error:', error);
    res.status(500).json({ error: 'Unable to load routes' });
  }
});

router.post('/', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  let stops;
  try { stops = validateStops(req.body.stops || []); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  if (!name) return res.status(400).json({ error: 'Route name is required' });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const route = await c.query(
      'INSERT INTO routes(name,description) VALUES($1,$2) RETURNING id,name,description',
      [name,description || null]
    );
    for (const stop of stops) {
      await c.query(
        'INSERT INTO route_stops(route_id,name,latitude,longitude,stop_order) VALUES($1,$2,$3,$4,$5)',
        [route.rows[0].id,stop.name,stop.latitude,stop.longitude,stop.stop_order]
      );
    }
    await c.query(
      `INSERT INTO audit_logs(actor_id,action,details) VALUES($1,'ROUTE_CREATED',$2)`,
      [req.user.id,JSON.stringify({ routeId: route.rows[0].id, stopCount: stops.length })]
    );
    await c.query('COMMIT');
    res.status(201).json({ route: { ...route.rows[0], stops } });
  } catch (error) {
    await c.query('ROLLBACK');
    res.status(400).json({ error: error.message || 'Unable to create route' });
  } finally { c.release(); }
});

router.put('/:id', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  let stops;
  try { stops = validateStops(req.body.stops || []); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  if (!name) return res.status(400).json({ error: 'Route name is required' });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const route = await c.query(
      'UPDATE routes SET name=$1,description=$2 WHERE id=$3 RETURNING id,name,description',
      [name,description || null,req.params.id]
    );
    if (!route.rowCount) throw new Error('Route not found');
    await c.query('DELETE FROM route_stops WHERE route_id=$1', [req.params.id]);
    for (const stop of stops) {
      await c.query(
        'INSERT INTO route_stops(route_id,name,latitude,longitude,stop_order) VALUES($1,$2,$3,$4,$5)',
        [req.params.id,stop.name,stop.latitude,stop.longitude,stop.stop_order]
      );
    }
    await c.query('COMMIT');
    res.json({ route: { ...route.rows[0], stops } });
  } catch (error) {
    await c.query('ROLLBACK');
    res.status(400).json({ error: error.message || 'Unable to update route' });
  } finally { c.release(); }
});

router.delete('/:id', async (req, res) => {
  try {
    const q = await pool.query('DELETE FROM routes WHERE id=$1 RETURNING id', [req.params.id]);
    if (!q.rowCount) return res.status(404).json({ error: 'Route not found' });
    res.json({ ok: true });
  } catch (error) {
    if (error.code === '23503') return res.status(409).json({ error: 'Route is assigned to a bus duty. Reassign it before deletion.' });
    res.status(500).json({ error: 'Unable to delete route' });
  }
});

export default router;
