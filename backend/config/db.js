const mysql = require("mysql2");
require("dotenv").config();

const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
const isLocalDatabase = localHosts.has(process.env.DB_HOST);
const tlsEnabled = process.env.DB_SSL === "true" ||
  (process.env.DB_SSL !== "false" && !isLocalDatabase);

const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || (tlsEnabled ? 4000 : 3306)),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: tlsEnabled
    ? {
        minVersion: "TLSv1.2",
        rejectUnauthorized: true
      }
    : undefined,
  charset: "utf8mb4",
  waitForConnections: true,
  connectionLimit: 10
});

module.exports = db.promise();
