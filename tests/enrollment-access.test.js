const test = require("node:test");
const assert = require("node:assert/strict");
const db = require("../backend/config/db");
const accessController = require("../backend/controllers/accesscontroller");
const enrollmentController = require("../backend/controllers/enrollcontroller");

function createResponse() {
  return {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    }
  };
}

test("free enrollment activates SUCCESS access without creating a payment request", async () => {
  const originalExecute = db.execute;
  const originalGetConnection = db.getConnection;
  const transactionQueries = [];
  let committed = false;
  db.execute = async (sql) => {
    if (sql.includes("FROM batch")) return [[{ batch_id: 8, is_free: 1 }]];
    if (sql.includes("FROM users")) return [[{ user_id: 5, email: "student@example.com", contact_no: "1234567890" }]];
    throw new Error(`Unexpected query: ${sql}`);
  };
  db.getConnection = async () => ({
    beginTransaction: async () => {},
    execute: async (sql, values) => {
      transactionQueries.push({ sql, values });
      return [{}];
    },
    commit: async () => { committed = true; },
    rollback: async () => {},
    release: () => {}
  });

  try {
    const response = createResponse();
    await enrollmentController.submitEnrollment(
      { body: { batch_id: "8" }, user: { user_id: 5, role: "student" } },
      response
    );
    assert.equal(response.statusCode, 201);
    assert.equal(response.payload.success, true);
    assert.equal(committed, true);
    assert.match(transactionQueries[0].sql, /INSERT INTO access/);
    assert.deepEqual(transactionQueries[0].values, [5, 8]);
    assert.match(transactionQueries[1].sql, /UPDATE enroll/);
  } finally {
    db.execute = originalExecute;
    db.getConnection = originalGetConnection;
  }
});

test("student enrollment status includes submitted and successful batch enrollments", async () => {
  const originalExecute = db.execute;
  db.execute = async (sql, values) => {
    assert.match(sql, /FROM enroll e/);
    assert.match(sql, /FROM access a/);
    assert.deepEqual(values, [5, 5]);
    return [[
      { batch_id: 8, enroll_status: "enrolled", payment_status: "PENDING" },
      { batch_id: 9, enroll_status: null, payment_status: "SUCCESS" }
    ]];
  };

  try {
    const response = createResponse();
    await enrollmentController.getMyEnrollmentStatuses({ user: { user_id: 5 } }, response);
    assert.equal(response.payload.success, true);
    assert.deepEqual(response.payload.enrollments.map(({ batch_id }) => batch_id), [8, 9]);
  } finally {
    db.execute = originalExecute;
  }
});

test("admin payment review grants enrollment status only for SUCCESS payments", async () => {
  const originalGetConnection = db.getConnection;
  const enrollmentStatuses = [];
  db.getConnection = async () => ({
    beginTransaction: async () => {},
    execute: async (sql, values) => {
      if (sql.includes("FROM enroll e JOIN batch")) {
        return [[{ user_id: 5, batch_id: 8, is_free: 0 }]];
      }
      if (sql.includes("UPDATE enroll SET enroll_status")) enrollmentStatuses.push(values[0]);
      return [{}];
    },
    commit: async () => {},
    rollback: async () => {},
    release: () => {}
  });

  try {
    for (const paymentStatus of ["PENDING", "SUCCESS"]) {
      const response = createResponse();
      await accessController.grantAccess({
        body: { enroll_id: "12", payment_status: paymentStatus, paid_through: "UPI" }
      }, response);
      assert.equal(response.payload.success, true);
    }
    assert.deepEqual(enrollmentStatuses, ["enrolled", "granted access"]);
  } finally {
    db.getConnection = originalGetConnection;
  }
});
