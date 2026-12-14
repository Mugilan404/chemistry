const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const configPath = path.resolve(__dirname, "../backend/config/db.js");
const inspectPool = `
  const db = require(${JSON.stringify(configPath)});
  const config = db.pool.config.connectionConfig;
  console.log(JSON.stringify({
    port: config.port,
    ssl: config.ssl ? {
      minVersion: config.ssl.minVersion,
      rejectUnauthorized: config.ssl.rejectUnauthorized
    } : null
  }));
  db.end();
`;

function getPoolConfig(environment) {
  const result = spawnSync(process.execPath, ["-e", inspectPool], {
    encoding: "utf8",
    env: { ...process.env, ...environment }
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim().split(/\r?\n/).pop());
}

test("remote MySQL connections default to verified TLS and the provider port", () => {
  assert.deepEqual(getPoolConfig({
    DB_HOST: "mysql.example.test",
    DB_PORT: "",
    DB_SSL: ""
  }), {
    port: 4000,
    ssl: { minVersion: "TLSv1.2", rejectUnauthorized: true }
  });
});

test("local MySQL connections use the local port without TLS by default", () => {
  assert.deepEqual(getPoolConfig({
    DB_HOST: "localhost",
    DB_PORT: "",
    DB_SSL: ""
  }), { port: 3306, ssl: null });
});
