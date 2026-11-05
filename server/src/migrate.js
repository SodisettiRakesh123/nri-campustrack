import { readFile } from 'node:fs/promises';
import { pool } from './db.js';

try {
  const sql = await readFile(new URL('../migrations/001_campustrack_2.sql', import.meta.url), 'utf8');
  await pool.query(sql);
  console.log('CampusTrack 2.0 migration applied.');
} catch (error) {
  console.error('CampusTrack migration failed:', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
