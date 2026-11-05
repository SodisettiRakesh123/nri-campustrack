import bcrypt from 'bcryptjs';
import { pool } from './db.js';

const name = String(process.env.BOOTSTRAP_ADMIN_NAME || 'CampusTrack Administrator').trim();
const email = String(process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase();
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || '';

if (!email || !password || password.length < 12) {
  console.error('Set BOOTSTRAP_ADMIN_EMAIL and a BOOTSTRAP_ADMIN_PASSWORD of at least 12 characters.');
  process.exitCode = 1;
} else {
  try {
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      `INSERT INTO users(name,email,password_hash,role)
       VALUES($1,$2,$3,'ADMIN')
       ON CONFLICT(email) DO NOTHING
       RETURNING id,email`,
      [name,email,hash]
    );
    if (!result.rowCount) {
      console.error('An account already exists with that email. No password was changed.');
      process.exitCode = 1;
    } else {
      console.log('Initial CampusTrack administrator created:', result.rows[0].email);
    }
  } catch (error) {
    console.error('Unable to create administrator:', error);
    process.exitCode = 1;
  }
}
await pool.end();
