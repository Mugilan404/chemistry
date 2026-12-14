const test = require("node:test");
const assert = require("node:assert/strict");
const db = require("../backend/config/db");
const materialController = require("../backend/controllers/materialcontroller");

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

test("published batch materials are listed without login or payment access", async () => {
  const originalExecute = db.execute;
  db.execute = async (sql, values) => {
    assert.match(sql, /b\.status = 'published'/);
    assert.match(sql, /batch_expiry/);
    assert.doesNotMatch(sql, /access\s+a|payment_status/);
    assert.deepEqual(values, ["12"]);
    return [[{ material_id: 3, material_name: "Open notes", material_category: "Notes" }]];
  };

  try {
    const response = createResponse();
    await materialController.getMaterialsByBatch(
      { params: { batchId: "12" } },
      response
    );
    assert.equal(response.payload.success, true);
    assert.equal(response.payload.materials.length, 1);
  } finally {
    db.execute = originalExecute;
  }
});

test("published material files are served without login or batch payment access", async () => {
  const originalExecute = db.execute;
  let sentFile = "";
  db.execute = async (sql, values) => {
    assert.match(sql, /b\.status = 'published'/);
    assert.doesNotMatch(sql, /access\s+a|payment_status/);
    assert.deepEqual(values, ["3"]);
    return [[{ material_id: 3, material_path: "uploads/materials/demo.pdf", batch_id: 12 }]];
  };
  const response = {
    set() {},
    type() {},
    sendFile(filePath) {
      sentFile = filePath;
    }
  };

  try {
    await materialController.getMaterialFile(
      { params: { materialId: "3" } },
      response
    );
    assert.match(sentFile, /backend[\\/]uploads[\\/]materials[\\/]demo\.pdf$/);
  } finally {
    db.execute = originalExecute;
  }
});
