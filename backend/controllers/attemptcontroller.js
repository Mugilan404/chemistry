const db = require("../config/db");
const { hasBatchAccess } = require("../helpers/batchaccess");

exports.startAttempt = async (req, res) => {
  const { test_id } = req.body || {};
  if (!/^\d+$/.test(String(test_id || ""))) {
    return res.status(400).json({ success: false, message: "Invalid test ID" });
  }

  try {
    const [tests] = await db.execute(
      `SELECT t.test_id, t.batch_id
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

    const [result] = await db.execute(
      "INSERT INTO test_attempts (user_id,test_id,started_at) VALUES (?,?,NOW())",
      [req.user.user_id, test_id]
    );

    res.json({ success: true, attempt_id: result.insertId });
  } catch (error) {
    console.error("Start attempt error:", error);
    res.status(500).json({ success: false, message: "Failed to start test attempt" });
  }
};

/* ===== GET LOGGED-IN USER ATTEMPTS ===== */
exports.getMyAttempts = async (req, res) => {
  try {
    const userId = req.user.user_id;
console.log("Fetching attempts for user ID:", userId);
    const sql = `
      SELECT
        ta.attempt_id,
        ta.test_id,
        t.test_name,
        t.test_category,
        ta.total_questions,
        ta.correct_answers,
        ta.score,
        ta.submitted_at as completed_at
      FROM test_attempts ta
      JOIN tests t ON ta.test_id = t.test_id
      JOIN batch b ON b.batch_id = t.batch_id
      JOIN access a ON a.batch_id = b.batch_id AND a.user_id = ta.user_id
      WHERE ta.user_id = ?
        AND ta.submitted_at IS NOT NULL
        AND a.payment_status = 'SUCCESS'
        AND b.status = 'published'
        AND (b.batch_expiry IS NULL OR b.batch_expiry >= CURRENT_DATE)
      ORDER BY ta.submitted_at DESC
    `;
console.log("Returning attempts for user:", userId);
    const [attempts] = await db.execute(sql, [userId]);

    res.json({
      success: true,
      attempts
    });

  } catch (error) {
    console.error("Get My Attempts Error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch test attempts"
    });
  }
};
