const test = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough, Readable } = require("node:stream");
const {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} = require("@aws-sdk/client-s3");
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

test("material details are public and omit R2 keys and local paths", async () => {
  const originalExecute = db.execute;
  const calls = [];
  db.execute = async (sql, values) => {
    calls.push(sql);
    if (sql.includes("FROM Materials m")) {
      return [[{
        material_id: 3,
        material_name: "Open notes",
        material_category: "Notes",
        created_at: "2026-12-15 12:00:00",
        material_key: "materials/private.pdf",
        material_path: "/uploads/private.pdf",
        batch_id: 12
      }]];
    }
    if (sql.includes("INSERT INTO material_logs")) return [{ affectedRows: 1 }];
    throw new Error(`Unexpected query: ${sql}`);
  };

  try {
    const anonymousResponse = createResponse();
    await materialController.checkMaterialAccess(
      { params: { materialId: "3" } },
      anonymousResponse
    );
    assert.equal(anonymousResponse.payload.material.material_name, "Open notes");
    assert.equal("material_key" in anonymousResponse.payload.material, false);
    assert.equal("material_path" in anonymousResponse.payload.material, false);
    assert.equal("pdfUrl" in anonymousResponse.payload, false);
    assert.equal(calls.length, 1);

    calls.length = 0;
    const signedInResponse = createResponse();
    await materialController.checkMaterialAccess(
      { params: { materialId: "3" }, user: { user_id: 7, role: "student" } },
      signedInResponse
    );
    assert.equal(signedInResponse.payload.success, true);
    assert.equal(calls.length, 2);
    assert.match(calls[1], /INSERT INTO material_logs/);
  } finally {
    db.execute = originalExecute;
  }
});

test("legacy local material files return a re-upload message", async () => {
  const originalExecute = db.execute;
  const response = createResponse();
  response.set = () => response;
  db.execute = async (sql, values) => {
    assert.match(sql, /b\.status = 'published'/);
    assert.deepEqual(values, ["3"]);
    return [[{ material_id: 3, material_path: "uploads/materials/demo.pdf", batch_id: 12 }]];
  };

  try {
    await materialController.getMaterialFile(
      { params: { materialId: "3" } },
      response
    );
    assert.equal(response.statusCode, 404);
    assert.equal(response.payload.message, "File missing, please re-upload");
  } finally {
    db.execute = originalExecute;
  }
});

test("material uploads report missing R2 environment variables clearly", async () => {
  const originalExecute = db.execute;
  const originalEnv = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET
  };
  Object.keys(originalEnv).forEach((key) => delete process.env[key]);
  db.execute = async () => [[{ batch_id: 12 }]];

  try {
    const response = createResponse();
    await materialController.uploadMaterial({
      file: {
        buffer: Buffer.from("%PDF-1.7"),
        mimetype: "application/pdf",
        originalname: "Notes.pdf"
      },
      body: { batch_id: "12", material_name: "Notes", material_category: "Organic" },
      user: { user_id: 7 }
    }, response);
    assert.equal(response.statusCode, 503);
    assert.match(response.payload.message, /R2 environment variables/);
  } finally {
    db.execute = originalExecute;
    Object.entries(originalEnv).forEach(([key, value]) => {
      if (value !== undefined) process.env[key] = value;
    });
  }
});

test("material uploads report when the R2 database migration is missing", async () => {
  const originalExecute = db.execute;
  const originalSend = S3Client.prototype.send;
  const originalEnv = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET
  };
  process.env.R2_ACCOUNT_ID = "test-account";
  process.env.R2_ACCESS_KEY_ID = "test-access-key";
  process.env.R2_SECRET_ACCESS_KEY = "test-secret-key";
  process.env.R2_BUCKET = "test-bucket";
  let insertAttempted = false;
  db.execute = async (sql) => {
    if (/SELECT batch_id/.test(sql)) return [[{ batch_id: 12 }]];
    insertAttempted = true;
    const error = new Error("Unknown column material_key");
    error.code = "ER_BAD_FIELD_ERROR";
    throw error;
  };
  S3Client.prototype.send = async () => ({});

  try {
    const response = createResponse();
    await materialController.uploadMaterial({
      file: {
        buffer: Buffer.from("%PDF-1.7"),
        mimetype: "application/pdf",
        originalname: "Notes.pdf"
      },
      body: { batch_id: "12", material_name: "Notes", material_category: "Organic" },
      user: { user_id: 7 }
    }, response);
    assert.equal(insertAttempted, true);
    assert.equal(response.statusCode, 503);
    assert.match(response.payload.message, /database migration is missing/);
  } finally {
    db.execute = originalExecute;
    S3Client.prototype.send = originalSend;
    Object.entries(originalEnv).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
});

test("missing R2 material objects return a clear re-upload response", async () => {
  const originalExecute = db.execute;
  const originalSend = S3Client.prototype.send;
  const originalEnv = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET
  };
  process.env.R2_ACCOUNT_ID = "test-account";
  process.env.R2_ACCESS_KEY_ID = "test-access-key";
  process.env.R2_SECRET_ACCESS_KEY = "test-secret-key";
  process.env.R2_BUCKET = "test-bucket";
  db.execute = async () => [[{ material_id: 3, material_key: "materials/missing.pdf" }]];
  S3Client.prototype.send = async () => {
    const error = new Error("Missing");
    error.name = "NoSuchKey";
    error.$metadata = { httpStatusCode: 404 };
    throw error;
  };

  try {
    const response = createResponse();
    await materialController.getMaterialFile(
      { params: { materialId: "3" }, headers: {} },
      response
    );
    assert.equal(response.statusCode, 404);
    assert.equal(response.payload.message, "File missing, please re-upload");
  } finally {
    db.execute = originalExecute;
    S3Client.prototype.send = originalSend;
    Object.entries(originalEnv).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
});

test("material file streaming forwards range requests to R2", async () => {
  const originalExecute = db.execute;
  const originalSend = S3Client.prototype.send;
  const originalEnv = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET
  };
  process.env.R2_ACCOUNT_ID = "test-account";
  process.env.R2_ACCESS_KEY_ID = "test-access-key";
  process.env.R2_SECRET_ACCESS_KEY = "test-secret-key";
  process.env.R2_BUCKET = "test-bucket";

  let receivedRange;
  db.execute = async (sql, values) => {
    assert.match(sql, /material_key/);
    assert.deepEqual(values, ["3"]);
    return [[{ material_id: 3, material_key: "materials/demo.pdf" }]];
  };
  S3Client.prototype.send = async (command) => {
    assert.ok(command instanceof GetObjectCommand);
    receivedRange = command.input.Range;
    return {
      Body: Readable.from(Buffer.from("%PDF-")),
      ContentLength: 5,
      ContentRange: "bytes 0-4/20"
    };
  };

  const response = new PassThrough();
  response.statusCode = 200;
  response.headers = {};
  response.status = function (code) {
    this.statusCode = code;
    return this;
  };
  response.set = function (name, value) {
    if (typeof name === "object") Object.assign(this.headers, name);
    else this.headers[name] = value;
    return this;
  };
  const chunks = [];
  response.on("data", (chunk) => chunks.push(chunk));

  try {
    await materialController.getMaterialFile(
      { params: { materialId: "3" }, headers: { range: "bytes=0-4" } },
      response
    );
    await new Promise((resolve) => response.once("finish", resolve));
    assert.equal(receivedRange, "bytes=0-4");
    assert.equal(response.statusCode, 206);
    assert.equal(response.headers["Accept-Ranges"], "bytes");
    assert.equal(response.headers["Content-Range"], "bytes 0-4/20");
    assert.equal(Buffer.concat(chunks).toString(), "%PDF-");
  } finally {
    db.execute = originalExecute;
    S3Client.prototype.send = originalSend;
    Object.entries(originalEnv).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
});

test("material uploads store an R2 key instead of a local path", async () => {
  const originalExecute = db.execute;
  const originalSend = S3Client.prototype.send;
  const originalEnv = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET
  };
  process.env.R2_ACCOUNT_ID = "test-account";
  process.env.R2_ACCESS_KEY_ID = "test-access-key";
  process.env.R2_SECRET_ACCESS_KEY = "test-secret-key";
  process.env.R2_BUCKET = "test-bucket";

  let storedKey;
  db.execute = async (sql, values) => {
    if (/SELECT batch_id/.test(sql)) return [[{ batch_id: 12 }]];
    assert.match(sql, /material_path, material_key/);
    assert.equal(values[3].startsWith("materials/"), true);
    assert.equal(values[3].includes("Study-Notes"), true);
    assert.equal(values[4], 7);
    storedKey = values[3];
    return [{ insertId: 23 }];
  };
  S3Client.prototype.send = async (command) => {
    assert.ok(command instanceof PutObjectCommand);
    assert.equal(command.input.ContentType, "application/pdf");
    assert.equal(command.input.Key.startsWith("materials/"), true);
    return {};
  };

  try {
    const response = createResponse();
    await materialController.uploadMaterial({
      file: {
        buffer: Buffer.from("%PDF-1.7"),
        mimetype: "application/pdf",
        originalname: "Study Notes.pdf"
      },
      body: { batch_id: "12", material_name: "Notes", material_category: "Organic" },
      user: { user_id: 7 }
    }, response);
    assert.equal(response.statusCode, 201);
    assert.match(storedKey, /^materials\/\d+-[0-9a-f-]+-Study-Notes\.pdf$/);
  } finally {
    db.execute = originalExecute;
    S3Client.prototype.send = originalSend;
    Object.entries(originalEnv).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
});

test("replacing a material file deletes its previous R2 object", async () => {
  const originalExecute = db.execute;
  const originalSend = S3Client.prototype.send;
  const originalEnv = {
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: process.env.R2_BUCKET
  };
  process.env.R2_ACCOUNT_ID = "test-account";
  process.env.R2_ACCESS_KEY_ID = "test-access-key";
  process.env.R2_SECRET_ACCESS_KEY = "test-secret-key";
  process.env.R2_BUCKET = "test-bucket";

  const commands = [];
  db.execute = async (sql, values) => {
    if (/SELECT material_key/.test(sql)) return [[{ material_key: "materials/old.pdf" }]];
    assert.match(sql, /UPDATE Materials SET material_key/);
    assert.equal(values[1], "3");
    return [{ affectedRows: 1 }];
  };
  S3Client.prototype.send = async (command) => {
    commands.push(command);
    return {};
  };

  try {
    const response = createResponse();
    await materialController.replaceMaterialFile({
      params: { materialId: "3" },
      file: {
        buffer: Buffer.from("%PDF-1.7"),
        mimetype: "application/pdf",
        originalname: "Replacement.pdf"
      }
    }, response);
    assert.equal(response.payload.success, true);
    assert.ok(commands[0] instanceof PutObjectCommand);
    assert.ok(commands[1] instanceof DeleteObjectCommand);
    assert.equal(commands[1].input.Key, "materials/old.pdf");
  } finally {
    db.execute = originalExecute;
    S3Client.prototype.send = originalSend;
    Object.entries(originalEnv).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
});
