const { Pool } = require("pg");
const fs = require("node:fs");
const path = require("node:path");
const { readConfig } = require("./config");

const config = readConfig();
if (!config.databaseUrl) throw new Error("DATABASE_URL is required before starting the API.");

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? {
    rejectUnauthorized: true,
    ca: fs.readFileSync(path.join(__dirname, "prod-ca-2021.crt"), "utf8")
  } : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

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

module.exports = { pool, transaction };
