import bcrypt from 'bcryptjs';
import { pool } from './db.js';

const name = String(process.env.BOOTSTRAP_ADMIN_NAME || 'CampusTrack Administrator').trim();
const email = String(process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase();
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || '';

try {
  if (!email && !password) {
    console.log('Administrator bootstrap skipped: no bootstrap credentials configured.');
  } else if (!email || password.length < 16) {
    throw new Error('Set BOOTSTRAP_ADMIN_EMAIL and a BOOTSTRAP_ADMIN_PASSWORD of at least 16 characters.');
  } else {
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      `INSERT INTO users(name,email,password_hash,role)
       VALUES($1,$2,$3,'ADMIN')
       ON CONFLICT(email) DO UPDATE
         SET name=EXCLUDED.name, password_hash=EXCLUDED.password_hash, role='ADMIN'
       RETURNING email`,
      [name,email,hash]
    );
    console.log('CampusTrack administrator bootstrap completed for:', result.rows[0].email);
  }
} catch (error) {
  console.error('Unable to bootstrap administrator:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
