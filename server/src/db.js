import pg from 'pg';
import dotenv from 'dotenv';
dotenv.config({ path: process.env.ENV_FILE || '../.env' });
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
