const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const { readConfig } = require("./config");
const config = readConfig();
const connectionString = process.env.MIGRATIONS_DATABASE_URL || config.databaseUrl;
if (!connectionString) throw new Error("MIGRATIONS_DATABASE_URL or DATABASE_URL is required.");

const ssl = config.databaseSsl
  ? {
      rejectUnauthorized: true,
      ca: fs.readFileSync(path.join(__dirname, "prod-ca-2021.crt"), "utf8")
    }
  : false;

const pool = new Pool({ connectionString, ssl });

async function transaction(callback) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function migrate() {
  await pool.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const directory = path.join(__dirname, "migrations");
  const files = fs.readdirSync(directory).filter((file) => file.endsWith(".sql")).sort();
  for (const file of files) {
    const { rowCount } = await pool.query("SELECT 1 FROM schema_migrations WHERE name = $1", [file]);
    if (rowCount) continue;
    const sql = fs.readFileSync(path.join(directory, file), "utf8");
    await transaction(async (client) => {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations(name) VALUES ($1)", [file]);
    });
    console.log(`Applied migration ${file}`);
  }
}

migrate().then(() => pool.end()).catch(async (error) => {
  console.error("Database migration failed.", error);
  await pool.end();
  process.exitCode = 1;
});
