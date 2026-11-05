import bcrypt from 'bcryptjs';
import { pool } from './db.js';
const hash = await bcrypt.hash('ChangeMe123!', 12);
const client = await pool.connect();
try {
  await client.query('BEGIN');
  const users = [
    ['NRI Transport Admin','admin@nri.edu.in','ADMIN'],
    ['Ravi Kumar','driver1@nri.edu.in','DRIVER'],
    ['Kumar Backup','backup@nri.edu.in','DRIVER'],
    ['Demo Student','student1@nri.edu.in','STUDENT']
  ];
  for (const [name,email,role] of users) {
    await client.query(
      `INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4)
       ON CONFLICT(email) DO NOTHING`, [name,email,hash,role]);
  }
  await client.query(`INSERT INTO driver_profiles(user_id)
    SELECT id FROM users WHERE role='DRIVER'
    ON CONFLICT(user_id) DO NOTHING`);
  await client.query(`INSERT INTO routes(name,description)
    SELECT 'Route 01 - College Loop','Sample route; replace with verified stops'
    WHERE NOT EXISTS (SELECT 1 FROM routes WHERE name='Route 01 - College Loop')`);
  const route = (await client.query(`SELECT id FROM routes WHERE name='Route 01 - College Loop'`)).rows[0];
  const coords = [[16.4400,80.5600],[16.4550,80.5750],[16.4650,80.5900]];
  for (let i=0;i<coords.length;i++) await client.query(
    `INSERT INTO route_stops(route_id,name,latitude,longitude,stop_order)
     SELECT $1,$2,$3,$4,$5 WHERE NOT EXISTS
     (SELECT 1 FROM route_stops WHERE route_id=$1 AND stop_order=$5)`,
    [route.id,`Sample Stop ${i+1}`,coords[i][0],coords[i][1],i+1]);
  for (let i=1;i<=100;i++) await client.query(
    `INSERT INTO buses(code,registration_no,capacity,status)
     VALUES($1,$2,50,'IDLE') ON CONFLICT(code) DO NOTHING`,
    [`BUS-${String(i).padStart(3,'0')}`,`AP00XX${String(i).padStart(4,'0')}`]);
  const ids = await client.query(`SELECT id,email FROM users WHERE email IN ('driver1@nri.edu.in','backup@nri.edu.in') ORDER BY CASE email WHEN 'driver1@nri.edu.in' THEN 1 ELSE 2 END`);
  const bus = await client.query(`SELECT id FROM buses WHERE code='BUS-001'`);
  await client.query(`INSERT INTO assignments(bus_id,route_id,primary_driver_id,backup_driver_id,active_driver_id)
    VALUES($1,$2,$3,$4,$3) ON CONFLICT(bus_id,service_date) DO NOTHING`,
    [bus.rows[0].id,route.id,ids.rows[0]?.id,ids.rows[1]?.id]);
  const student = await client.query(`SELECT id FROM users WHERE email='student1@nri.edu.in'`);
  await client.query(`INSERT INTO student_bus(student_id,bus_id) VALUES($1,$2) ON CONFLICT DO NOTHING`,
    [student.rows[0].id,bus.rows[0].id]);
  await client.query('COMMIT');
  console.log('Seed complete: 100 buses and demo accounts created.');
} catch(e) { await client.query('ROLLBACK'); throw e; }
finally { client.release(); await pool.end(); }
