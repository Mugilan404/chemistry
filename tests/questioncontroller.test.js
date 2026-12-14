const test = require("node:test");
const assert = require("node:assert/strict");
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
