import express from 'express';
import bcrypt from 'bcryptjs';
import { pool } from './db.js';
import { auth, allow } from './auth.js';

const router = express.Router();
router.use(auth, allow('ADMIN'));

function parseCsv(text) {
  const rows = [];
  let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && quoted && text[i + 1] === '"') { value += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === ',' && !quoted) { row.push(value); value = ''; }
    else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(value); value = '';
      if (row.some(cell => cell.trim() !== '')) rows.push(row);
      row = [];
    } else value += ch;
  }
  row.push(value);
  if (row.some(cell => cell.trim() !== '')) rows.push(row);
  if (quoted) throw new Error('CSV contains an unclosed quoted field');
  return rows;
}

router.get('/', async (_req, res) => {
  try {
    const q = await pool.query(
      `SELECT u.id,u.name,u.email,u.phone,b.code AS bus_code
       FROM users u
       LEFT JOIN student_bus sb ON sb.student_id=u.id
       LEFT JOIN buses b ON b.id=sb.bus_id
       WHERE u.role='STUDENT'
       ORDER BY u.name`
    );
    res.json({ students: q.rows });
  } catch (error) {
    console.error('Student list error:', error);
    res.status(500).json({ error: 'Unable to load students' });
  }
});

router.post('/import-csv', async (req, res) => {
  const csv = String(req.body.csv || '');
  if (!csv.trim()) return res.status(400).json({ error: 'Upload a CSV file first' });

  let rows;
  try { rows = parseCsv(csv); }
  catch (error) { return res.status(400).json({ error: error.message }); }

  const headers = rows.shift()?.map(value => value.replace(/^\\uFEFF/, '').trim().toLowerCase()) || [];
  const required = ['name','email','password'];
  const missing = required.filter(name => !headers.includes(name));
  if (missing.length) return res.status(400).json({ error: 'CSV must include columns: name,email,password. Missing: ' + missing.join(', ') });
  if (!rows.length) return res.status(400).json({ error: 'CSV has no student rows' });
  if (rows.length > 1000) return res.status(400).json({ error: 'Import at most 1,000 students per CSV file' });

  const column = name => headers.indexOf(name);
  const cell = (row, name) => column(name) < 0 ? '' : String(row[column(name)] || '').trim();
  const client = await pool.connect();
  let imported = 0;
  try {
    await client.query('BEGIN');
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const line = i + 2;
      const name = cell(row,'name');
      const email = cell(row,'email').toLowerCase();
      const password = cell(row,'password');
      const phone = cell(row,'phone');
      const busCode = cell(row,'buscode') || cell(row,'bus_code');
      if (!name || !email.includes('@') || password.length < 8) {
        throw new Error('CSV row ' + line + ': name, valid email and password (at least 8 characters) are required');
      }

      const existing = await client.query('SELECT id,role FROM users WHERE email=$1 FOR UPDATE', [email]);
      if (existing.rowCount && existing.rows[0].role !== 'STUDENT') {
        throw new Error('CSV row ' + line + ': email ' + email + ' belongs to a non-student account');
      }
      const hash = await bcrypt.hash(password, 10);
      let studentId;
      if (existing.rowCount) {
        studentId = existing.rows[0].id;
        await client.query(
          `UPDATE users SET name=$1,phone=$2,password_hash=$3 WHERE id=$4`,
          [name, phone || null, hash, studentId]
        );
      } else {
        const created = await client.query(
          `INSERT INTO users(name,email,password_hash,role,phone)
           VALUES($1,$2,$3,'STUDENT',$4) RETURNING id`,
          [name,email,hash,phone || null]
        );
        studentId = created.rows[0].id;
      }

      if (busCode) {
        const bus = await client.query('SELECT id FROM buses WHERE code=$1', [busCode.toUpperCase()]);
        if (!bus.rowCount) throw new Error('CSV row ' + line + ': bus ' + busCode + ' does not exist');
        await client.query('DELETE FROM student_bus WHERE student_id=$1', [studentId]);
        await client.query('INSERT INTO student_bus(student_id,bus_id) VALUES($1,$2)', [studentId,bus.rows[0].id]);
      }
      imported++;
    }
    await client.query(
      `INSERT INTO audit_logs(actor_id,action,details)
       VALUES($1,'STUDENT_CSV_IMPORTED',$2)`,
      [req.user.id, JSON.stringify({ imported })]
    );
    await client.query('COMMIT');
    res.json({ ok: true, imported, message: imported + ' student records imported or updated' });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(400).json({ error: error.message || 'Student import failed' });
  } finally { client.release(); }
});

router.post('/:id/assign-bus', async (req, res) => {
  const busCode = String(req.body.busCode || '').trim().toUpperCase();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const student = await client.query(`SELECT id FROM users WHERE id=$1 AND role='STUDENT' FOR UPDATE`, [req.params.id]);
    if (!student.rowCount) throw new Error('Student not found');
    await client.query('DELETE FROM student_bus WHERE student_id=$1', [req.params.id]);
    if (busCode) {
      const bus = await client.query('SELECT id FROM buses WHERE code=$1', [busCode]);
      if (!bus.rowCount) throw new Error('Bus not found');
      await client.query('INSERT INTO student_bus(student_id,bus_id) VALUES($1,$2)', [req.params.id,bus.rows[0].id]);
    }
    await client.query('COMMIT');
    res.json({ ok: true, message: busCode ? 'Student bus assignment updated' : 'Student bus assignment cleared' });
  } catch (error) {
    await client.query('ROLLBACK');
    res.status(400).json({ error: error.message });
  } finally { client.release(); }
});

export default router;
