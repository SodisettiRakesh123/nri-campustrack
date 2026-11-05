
import express from 'express';
import bcrypt from 'bcryptjs';
import { pool } from './db.js';
import { auth, allow } from './auth.js';

const router = express.Router();

router.use(auth, allow('ADMIN'));

// View all drivers
router.get('/', async (req, res) => {
  try {
    const q = await pool.query(
      `SELECT u.id, u.name, u.email, u.phone, u.created_at,
              COALESCE(dp.is_verified,FALSE) AS is_verified,
              COALESCE(dp.is_available,TRUE) AS is_available
       FROM users u LEFT JOIN driver_profiles dp ON dp.user_id=u.id
       WHERE u.role = 'DRIVER'
       ORDER BY u.name`
    );

    res.json({ drivers: q.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Unable to retrieve drivers' });
  }
});

// Add a driver
router.post('/', async (req, res) => {
  const { name, email, phone, password } = req.body;

  if (!name?.trim() || !email?.trim() || !password) {
    return res.status(400).json({
      error: 'Name, email and password are required'
    });
  }

  if (password.length < 8) {
    return res.status(400).json({
      error: 'Password must contain at least 8 characters'
    });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 10);

    const q = await pool.query(
      `INSERT INTO users (name, email, phone, password_hash, role)
       VALUES ($1, $2, $3, $4, 'DRIVER')
       RETURNING id, name, email, phone, created_at`,
      [
        name.trim(),
        email.trim().toLowerCase(),
        phone?.trim() || null,
        passwordHash
      ]
    );

    await pool.query('INSERT INTO driver_profiles(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING', [q.rows[0].id]);

    res.status(201).json({
      message: 'Driver added successfully',
      driver: q.rows[0]
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({
        error: 'This email address is already registered'
      });
    }

    console.error(error);
    res.status(500).json({ error: 'Unable to add driver' });
  }
});

// Verify or suspend a driver's authorization for replacement duty
router.patch('/:id/verification', async (req, res) => {
  const verified = req.body.isVerified;
  const available = req.body.isAvailable;
  if (typeof verified !== 'boolean' && typeof available !== 'boolean') {
    return res.status(400).json({ error: 'Provide isVerified and/or isAvailable as a boolean' });
  }
  try {
    if (available === true) {
      const activeDuty = await pool.query(
        `SELECT id FROM assignments WHERE active_driver_id=$1
         AND service_date=CURRENT_DATE AND status NOT IN ('COMPLETED','CANCELLED')`,
        [req.params.id]
      );
      if (activeDuty.rowCount) return res.status(409).json({ error: 'Driver is still assigned to an active duty. End or reassign the duty first.' });
    }
    const exists = await pool.query("SELECT id FROM users WHERE id=$1 AND role='DRIVER'", [req.params.id]);
    if (!exists.rowCount) return res.status(404).json({ error: 'Driver not found' });
    const q = await pool.query(
      `INSERT INTO driver_profiles(user_id,is_verified,is_available,verified_by,verified_at)
       VALUES($1,COALESCE($2,FALSE),COALESCE($3,TRUE),CASE WHEN $2 THEN $4 ELSE NULL END,CASE WHEN $2 THEN now() ELSE NULL END)
       ON CONFLICT(user_id) DO UPDATE SET
         is_verified=COALESCE($2,driver_profiles.is_verified),
         is_available=COALESCE($3,driver_profiles.is_available),
         verified_by=CASE WHEN $2 THEN $4 ELSE driver_profiles.verified_by END,
         verified_at=CASE WHEN $2 THEN now() ELSE driver_profiles.verified_at END
       RETURNING user_id,is_verified,is_available,verified_at`,
      [req.params.id, typeof verified === 'boolean' ? verified : null, typeof available === 'boolean' ? available : null, req.user.id]
    );
    res.json({ ok: true, profile: q.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Unable to update driver verification' });
  }
});

// Edit driver details
router.put('/:id', async (req, res) => {
  const { name, email, phone, password } = req.body;

  if (!name?.trim() || !email?.trim()) {
    return res.status(400).json({
      error: 'Name and email are required'
    });
  }

  if (password && password.length < 8) {
    return res.status(400).json({
      error: 'New password must contain at least 8 characters'
    });
  }

  try {
    let q;

    if (password) {
      const passwordHash = await bcrypt.hash(password, 10);

      q = await pool.query(
        `UPDATE users
         SET name=$1, email=$2, phone=$3, password_hash=$4
         WHERE id=$5 AND role='DRIVER'
         RETURNING id, name, email, phone, created_at`,
        [
          name.trim(),
          email.trim().toLowerCase(),
          phone?.trim() || null,
          passwordHash,
          req.params.id
        ]
      );
    } else {
      q = await pool.query(
        `UPDATE users
         SET name=$1, email=$2, phone=$3
         WHERE id=$4 AND role='DRIVER'
         RETURNING id, name, email, phone, created_at`,
        [
          name.trim(),
          email.trim().toLowerCase(),
          phone?.trim() || null,
          req.params.id
        ]
      );
    }

    if (!q.rowCount) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    res.json({
      message: 'Driver updated successfully',
      driver: q.rows[0]
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({
        error: 'This email address is already registered'
      });
    }

    console.error(error);
    res.status(500).json({ error: 'Unable to update driver' });
  }
});

// Delete a driver only if no records depend on that account
router.delete('/:id', async (req, res) => {
  try {
    const q = await pool.query(
      `DELETE FROM users
       WHERE id=$1 AND role='DRIVER'
       RETURNING id`,
      [req.params.id]
    );

    if (!q.rowCount) {
      return res.status(404).json({ error: 'Driver not found' });
    }

    res.json({
      ok: true,
      message: 'Driver deleted successfully'
    });
  } catch (error) {
    if (error.code === '23503') {
      return res.status(409).json({
        error: 'This driver has linked assignments, trips or other records. Reassign them before deletion.'
      });
    }

    console.error(error);
    res.status(500).json({ error: 'Unable to delete driver' });
  }
});

export default router;
