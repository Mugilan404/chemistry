const test = require("node:test");
const assert = require("node:assert/strict");
const { PutObjectCommand, S3Client } = require("@aws-sdk/client-s3");
const db = require("../backend/config/db");
const questionController = require("../backend/controllers/questioncontroller");

test("student question responses omit correct answers and require successful access", async () => {
  const originalExecute = db.execute;
  let successfulAccess = true;
  let questionQueryCount = 0;

  db.execute = async (sql) => {
    if (sql.includes("FROM tests")) {
      return [[{
        test_time: 30,
        test_name: "Practice",
        batch_id: 12,
        batch_name: "Chemistry"
      }]];
    }
    if (sql.includes("FROM access a")) {
      return [successfulAccess ? [{ access_id: 1 }] : []];
    }
    if (sql.includes("FROM questions q")) {
      questionQueryCount += 1;
      return [[{
        question_id: 7,
        question_type: "text",
        question_text: "Question",
        question_image: null,
        reference_text: null,
        reference_video_url: null,
        option_label: "A",
        option_type: "text",
        option_text: "Choice A",
        option_image: null,
        correct_answer: "A"
      }]];
    }
    throw new Error(`Unexpected query: ${sql}`);
  };

  const response = {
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

  try {
    await questionController.getQuestionsByTest(
      { params: { testId: "3" }, user: { user_id: 5, role: "student" } },
      response
    );
    assert.equal(response.statusCode, 200);
    assert.equal(response.payload.questions[0].option_a_text, "Choice A");
    assert.equal(Object.hasOwn(response.payload.questions[0], "correct_answer"), false);

    successfulAccess = false;
    const deniedResponse = {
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
    await questionController.getQuestionsByTest(
      { params: { testId: "3" }, user: { user_id: 5, role: "student" } },
      deniedResponse
    );
    assert.equal(deniedResponse.statusCode, 403);
    assert.equal(questionQueryCount, 1);
  } finally {
    db.execute = originalExecute;
  }
});

test("question images are stored under batch and test folders in R2", async () => {
  const originalExecute = db.execute;
  const originalGetConnection = db.getConnection;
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

  let objectKey;
  db.execute = async (sql) => {
    if (sql.includes("FROM tests t JOIN batch b")) {
      return [[{ test_id: 7, test_name: "Organic Test", batch_name: "Batch One" }]];
    }
    if (sql.includes("FROM question_image_objects")) return [[]];
    throw new Error(`Unexpected query: ${sql}`);
  };
  db.getConnection = async () => ({
    beginTransaction: async () => {},
    execute: async (sql, values) => {
      assert.match(sql, /INSERT INTO question_image_objects/);
      objectKey = values[2];
      return [{ affectedRows: 1 }];
    },
    commit: async () => {},
    rollback: async () => {},
    release: () => {}
  });
  S3Client.prototype.send = async (command) => {
    assert.ok(command instanceof PutObjectCommand);
    objectKey = command.input.Key;
    return {};
  };

  const response = {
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

  try {
    await questionController.uploadQuestionImages({
      body: { batch_id: "3", test_id: "7" },
      files: [{
        originalname: "q1.png",
        mimetype: "image/png",
        buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
      }]
    }, response);
    assert.equal(response.payload.success, true);
    assert.match(objectKey, /^questions\/Batch_One\/Organic_Test\/\d+-[0-9a-f-]+-q1\.png$/);
  } finally {
    db.execute = originalExecute;
    db.getConnection = originalGetConnection;
    S3Client.prototype.send = originalSend;
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("CSV questions accept image filenames alongside question and option text", async () => {
  const originalGetConnection = db.getConnection;
  const insertedQuestion = [];
  db.getConnection = async () => ({
    beginTransaction: async () => {},
    execute: async (sql, values) => {
      if (sql.includes("SELECT test_id FROM tests")) return [[{ test_id: 7 }]];
      if (sql.includes("SELECT original_name, object_key")) {
        return [[{
          original_name: "q1.png",
          object_key: "questions/Batch_One/Organic_Test/q1.png"
        }]];
      }
      if (sql.includes("INSERT INTO questions")) {
        insertedQuestion.push(...values);
        return [{ insertId: 99 }];
      }
      if (sql.includes("INSERT INTO options")) return [{ affectedRows: 1 }];
      if (sql.includes("UPDATE tests")) return [{ affectedRows: 1 }];
      throw new Error(`Unexpected query: ${sql}`);
    },
    commit: async () => {},
    rollback: async () => {},
    release: () => {}
  });

  const response = {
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

  try {
    await questionController.uploadQuestionsCSV({
      params: { test_id: "7" },
      body: {
        questions: [{
          question_type: "image",
          question_text: "Identify the compound",
          question_image: "Q1.PNG",
          correct_answer: "A",
          option_a_type: "text",
          option_a_text: "Option text",
          option_a_image: ""
        }]
      }
    }, response);
    assert.equal(response.statusCode, 201);
    assert.equal(insertedQuestion[2], "Identify the compound");
    assert.equal(insertedQuestion[3], "questions/Batch_One/Organic_Test/q1.png");
  } finally {
    db.getConnection = originalGetConnection;
  }
});
