
import express from 'express';
import { pool } from './db.js';
import { auth, allow } from './auth.js';

const router = express.Router();

router.use(auth, allow('ADMIN'));

// View all buses
router.get('/', async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT id, code, registration_no, capacity, status
       FROM buses ORDER BY code`
    );
    res.json({ buses: q.rows });
  } catch (error) {
    res.status(500).json({ error: 'Unable to retrieve buses' });
  }
});

// Add a bus
router.post('/', async (req, res) => {
  const { code, registrationNo, capacity } = req.body;

  if (!code?.trim() || !registrationNo?.trim()) {
    return res.status(400).json({
      error: 'Bus code and registration number are required'
    });
  }

  const seats = Number(capacity);

  if (!Number.isInteger(seats) || seats < 1 || seats > 100) {
    return res.status(400).json({
      error: 'Capacity must be between 1 and 100'
    });
  }

  try {
    const q = await pool.query(
      `INSERT INTO buses (code, registration_no, capacity)
       VALUES ($1, $2, $3)
       RETURNING id, code, registration_no, capacity, status`,
      [code.trim().toUpperCase(), registrationNo.trim().toUpperCase(), seats]
    );

    res.status(201).json({ bus: q.rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({
        error: 'Bus code or registration number already exists'
      });
    }
    res.status(500).json({ error: 'Unable to add bus' });
  }
});

// Edit a bus
router.put('/:id', async (req, res) => {
  const { code, registrationNo, capacity, status } = req.body;
  const seats = Number(capacity);

  if (!code?.trim() || !registrationNo?.trim() ||
      !Number.isInteger(seats) || seats < 1 || seats > 100 ||
      !['IDLE', 'ON_ROUTE', 'OFFLINE'].includes(status)) {
    return res.status(400).json({ error: 'Invalid bus details' });
  }

  try {
    const q = await pool.query(
      `UPDATE buses
       SET code=$1, registration_no=$2, capacity=$3, status=$4
       WHERE id=$5
       RETURNING id, code, registration_no, capacity, status`,
      [code.trim().toUpperCase(), registrationNo.trim().toUpperCase(),
       seats, status, req.params.id]
    );

    if (!q.rowCount) {
      return res.status(404).json({ error: 'Bus not found' });
    }

    res.json({ bus: q.rows[0] });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({
        error: 'Bus code or registration number already exists'
      });
    }
    res.status(500).json({ error: 'Unable to update bus' });
  }
});

// Delete a bus only if it has no dependent records
router.delete('/:id', async (req, res) => {
  try {
    const q = await pool.query(
      'DELETE FROM buses WHERE id=$1 RETURNING id',
      [req.params.id]
    );

    if (!q.rowCount) {
      return res.status(404).json({ error: 'Bus not found' });
    }

    res.json({ ok: true, message: 'Bus deleted' });
  } catch (error) {
    if (error.code === '23503') {
      return res.status(409).json({
        error: 'This bus has linked records. Remove or reassign them first.'
      });
    }
    res.status(500).json({ error: 'Unable to delete bus' });
  }
});

export default router;
