const db = require("../config/db");
const { hasBatchAccess } = require("../helpers/batchaccess");
const { addQuestionImageUrls } = require("../helpers/questionimageurl");

const optionLabels = ["A", "B", "C", "D"];

async function fetchQuestions(testId) {
  const [rows] = await db.execute(
    `SELECT q.question_id, q.question_type, q.question_text, q.question_image,
            q.reference_text, q.reference_video_url,
            o.option_label, o.option_type, o.option_text, o.option_image
     FROM questions q
     LEFT JOIN options o ON o.question_id = q.question_id
     WHERE q.test_id = ?
     ORDER BY q.question_id, o.option_label`,
    [testId]
  );
  const questions = new Map();
  for (const row of rows) {
    let question = questions.get(row.question_id);
    if (!question) {
      question = {
        question_id: row.question_id,
        question_type: row.question_type,
        question_text: row.question_text,
        question_image: row.question_image,
        reference_text: row.reference_text,
        reference_video_url: row.reference_video_url
      };
      questions.set(row.question_id, question);
    }
    if (row.option_label) {
      const key = row.option_label.toLowerCase();
      question[`option_${key}_type`] = row.option_type;
      question[`option_${key}_text`] = row.option_text;
      question[`option_${key}_image`] = row.option_image;
    }
  }
  return [...questions.values()];
}

exports.createTest = async (req, res) => {
  try {
    const { batch_id, test_name, test_category, test_time, total_questions } = req.body || {};
    if (
      !/^\d+$/.test(String(batch_id || "")) ||
      typeof test_name !== "string" || !test_name.trim() || test_name.length > 30 ||
      typeof test_category !== "string" || !test_category.trim() || test_category.length > 30 ||
      !Number.isInteger(Number(test_time)) || Number(test_time) < 1 || Number(test_time) > 600 ||
      !Number.isInteger(Number(total_questions)) || Number(total_questions) < 1 || Number(total_questions) > 1000
    ) {
      return res.status(400).json({ success: false, message: "Invalid test details" });
    }
    const [batches] = await db.execute(
      "SELECT batch_id FROM batch WHERE batch_id = ? AND batch_for = 'Tests'",
      [batch_id]
    );
    if (!batches.length) return res.status(404).json({ success: false, message: "Batch not found" });

    const [result] = await db.execute(
      `INSERT INTO tests (batch_id, test_name, test_category, test_time, total_questions, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [batch_id, test_name.trim(), test_category.trim(), Number(test_time), Number(total_questions), req.user.user_id]
    );
    res.status(201).json({ success: true, test_id: result.insertId });
  } catch (error) {
    console.error("Test creation error:", error);
    res.status(500).json({ success: false, message: "Test creation failed" });
  }
};

exports.getTestsByBatch = async (req, res) => {
  try {
    const { batchId } = req.params;
    if (!/^\d+$/.test(batchId)) return res.status(400).json({ success: false, message: "Invalid batch ID" });

    const allowed = await hasBatchAccess(req.user, batchId);
    const [tests] = await db.execute(
      `SELECT t.test_id, t.test_name, t.test_category, t.test_time, t.total_questions, t.created_at
       FROM tests t JOIN batch b ON b.batch_id = t.batch_id
       WHERE t.batch_id = ?
         AND b.batch_for = 'Tests'
         AND (
           ? = 1 OR (
             b.status = 'published'
             AND (b.batch_expiry IS NULL OR b.batch_expiry >= CURRENT_DATE)
           )
         )
       ORDER BY t.created_at DESC`,
      [batchId, req.user.role === "admin" ? 1 : 0]
    );
    res.json({
      success: true,
      has_access: allowed,
      tests: tests.map((test) => ({ ...test, has_access: allowed }))
    });
  } catch (error) {
    console.error("Fetch tests error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch tests" });
  }
};

exports.submitTest = async (req, res) => {
  const { test_id, attempt_id, answers } = req.body || {};
  if (
    !/^\d+$/.test(String(test_id || "")) ||
    (attempt_id !== undefined && !/^\d+$/.test(String(attempt_id))) ||
    !answers || typeof answers !== "object" || Array.isArray(answers) ||
    Object.keys(answers).length > 1000
  ) {
    return res.status(400).json({ success: false, message: "Invalid submission data" });
  }

  let connection;
  let transactionStarted = false;
  try {
    connection = await db.getConnection();
    const [tests] = await connection.execute(
      `SELECT t.test_id, t.batch_id, t.test_time
       FROM tests t JOIN batch b ON b.batch_id = t.batch_id
       WHERE t.test_id = ? AND b.status = 'published'
         AND b.batch_for = 'Tests'
         AND (b.batch_expiry IS NULL OR b.batch_expiry >= CURRENT_DATE)`,
      [test_id]
    );
    if (!tests.length) return res.status(404).json({ success: false, message: "Test not found or expired" });
    if (!(await hasBatchAccess(req.user, tests[0].batch_id))) {
      return res.status(403).json({ success: false, message: "Successful batch access is required" });
    }

    const [questions] = await connection.execute(
      "SELECT question_id, correct_answer FROM questions WHERE test_id = ?",
      [test_id]
    );
    const knownIds = new Set(questions.map((question) => String(question.question_id)));
    if (Object.keys(answers).some((id) => !knownIds.has(id)) ||
        Object.values(answers).some((answer) => !optionLabels.includes(answer))) {
      return res.status(400).json({ success: false, message: "Submission contains an invalid question or answer" });
    }

    await connection.beginTransaction();
    transactionStarted = true;
    let activeAttemptId = attempt_id;
    let startedAt;
    if (activeAttemptId) {
      const [attempts] = await connection.execute(
        `SELECT attempt_id, started_at, submitted_at
         FROM test_attempts
         WHERE attempt_id = ? AND test_id = ? AND user_id = ?
         FOR UPDATE`,
        [activeAttemptId, test_id, req.user.user_id]
      );
      if (!attempts.length) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(404).json({ success: false, message: "Test attempt not found" });
      }
      if (attempts[0].submitted_at) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(409).json({ success: false, message: "This test attempt has already been submitted" });
      }
      startedAt = attempts[0].started_at;
    } else {
      const [attemptResult] = await connection.execute(
        `INSERT INTO test_attempts (user_id, test_id, score, total_questions, started_at)
         VALUES (?, ?, 0, ?, NOW())`,
        [req.user.user_id, test_id, questions.length]
      );
      activeAttemptId = attemptResult.insertId;
      startedAt = new Date();
    }

    let score = 0;
    for (const question of questions) {
      const selected = answers[question.question_id] || null;
      const isCorrect = selected === question.correct_answer;
      if (isCorrect) score += 1;
      await connection.execute(
        `INSERT INTO student_answers (attempt_id, question_id, selected_option, is_correct)
         VALUES (?, ?, ?, ?)`,
        [activeAttemptId, question.question_id, selected, isCorrect]
      );
    }
    const [updatedAttempt] = await connection.execute(
      `UPDATE test_attempts
       SET score = ?, correct_answers = ?, total_questions = ?,
           time_taken = TIMESTAMPDIFF(SECOND, ?, NOW()), submitted_at = NOW()
       WHERE attempt_id = ? AND submitted_at IS NULL`,
      [score, score, questions.length, startedAt, activeAttemptId]
    );
    if (!updatedAttempt.affectedRows) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({ success: false, message: "This test attempt has already been submitted" });
    }
    await connection.commit();
    transactionStarted = false;
    res.json({ success: true, attempt_id: activeAttemptId });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    console.error("Test submission error:", error);
    res.status(500).json({ success: false, message: "Failed to submit test" });
  } finally {
    if (connection) connection.release();
  }
};

exports.getResult = async (req, res) => {
  try {
    const { attemptId } = req.params;
    if (!/^\d+$/.test(attemptId)) return res.status(400).json({ success: false, message: "Invalid attempt ID" });
    const [attempts] = await db.execute(
      `SELECT ta.attempt_id, ta.test_id, ta.score, ta.total_questions, ta.started_at,
              ta.submitted_at AS completed_at, t.test_name,
              b.batch_name, b.batch_id
       FROM test_attempts ta
       JOIN tests t ON t.test_id = ta.test_id
       JOIN batch b ON b.batch_id = t.batch_id
       WHERE ta.attempt_id = ? AND ta.user_id = ? AND ta.submitted_at IS NOT NULL`,
      [attemptId, req.user.user_id]
    );
    if (!attempts.length) return res.status(404).json({ success: false, message: "Attempt not found" });
    const attempt = attempts[0];
    if (!(await hasBatchAccess(req.user, attempt.batch_id))) {
      return res.status(403).json({ success: false, message: "Successful batch access is required" });
    }

    const [rows] = await db.execute(
      `SELECT q.question_id, q.question_type, q.question_text, q.question_image,
              q.correct_answer, q.reference_text, q.reference_video_url,
              o.option_label, o.option_type, o.option_text, o.option_image,
              sa.selected_option
       FROM questions q
       LEFT JOIN options o ON o.question_id = q.question_id
       LEFT JOIN student_answers sa ON sa.question_id = q.question_id AND sa.attempt_id = ?
       WHERE q.test_id = ?
       ORDER BY q.question_id, o.option_label`,
      [attemptId, attempt.test_id]
    );
    const questions = new Map();
    for (const row of rows) {
      let question = questions.get(row.question_id);
      if (!question) {
        question = {
          question_id: row.question_id,
          question_type: row.question_type,
          question_text: row.question_text,
          question_image: row.question_image,
          correct_answer: row.correct_answer,
          reference_text: row.reference_text,
          reference_video_url: row.reference_video_url,
          selected_option: row.selected_option
        };
        questions.set(row.question_id, question);
      }
      if (row.option_label) {
        const key = row.option_label.toLowerCase();
        question[`option_${key}_type`] = row.option_type;
        question[`option_${key}_text`] = row.option_text;
        question[`option_${key}_image`] = row.option_image;
      }
    }

    res.json({
      success: true,
      result: {
        attempt_id: attempt.attempt_id,
        test_id: attempt.test_id,
        test_name: attempt.test_name,
        batch_name: attempt.batch_name,
        total_questions: questions.size,
        correct_answers: attempt.score,
        score: attempt.score,
        started_at: attempt.started_at,
        completed_at: attempt.completed_at,
        questions: addQuestionImageUrls([...questions.values()], attempt.test_id)
      }
    });
  } catch (error) {
    console.error("Get test result error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch test result" });
  }
};

exports.getTestQuestions = async (req, res) => {
  try {
    const { testId } = req.params;
    if (!/^\d+$/.test(testId)) return res.status(400).json({ success: false, message: "Invalid test ID" });
    const [tests] = await db.execute("SELECT test_id FROM tests WHERE test_id = ?", [testId]);
    if (!tests.length) return res.status(404).json({ success: false, message: "Test not found" });
    res.json({
      success: true,
      questions: addQuestionImageUrls(await fetchQuestions(testId), testId)
    });
  } catch (error) {
    console.error("Admin test question fetch error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch test questions" });
  }
};
