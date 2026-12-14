const db = require("../config/db");

function validDate(value) {
  if (!value) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/* ================= CREATE BATCH ================= */
exports.createBatch = async (req, res) => {
  try {
    const {
      batch_name, batch_for, batch_price, start_date, end_date,
      course, is_free, status, batch_expiry
    } = req.body || {};

    if (
      typeof batch_name !== "string" || !batch_name.trim() || batch_name.length > 150 ||
      !["Materials", "Tests", "Classes"].includes(batch_for) ||
      !["number", "string"].includes(typeof batch_price) || String(batch_price).trim() === "" ||
      !Number.isInteger(Number(batch_price)) || Number(batch_price) < 0 ||
      (course !== undefined && (typeof course !== "string" || course.length > 150)) ||
      (is_free !== undefined && ![true, false, 0, 1, "0", "1"].includes(is_free)) ||
      (status !== undefined && !["draft", "published"].includes(status)) ||
      !validDate(start_date) || !validDate(end_date) || !validDate(batch_expiry)
    ) {
      return res.status(400).json({ success: false, message: "Invalid batch details" });
    }

    const [result] = await db.execute(
      `INSERT INTO batch 
       (batch_name, batch_for, batch_price, start_date, end_date, course, is_free, status, batch_expiry)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        batch_name.trim(), batch_for, Number(batch_price), start_date || null, end_date || null,
        course?.trim() || null, is_free ? 1 : 0, status || "draft", batch_expiry || null
      ]
    );

    res.status(201).json({
      success: true,
      message: "Batch created successfully",
      batch_id: result.insertId
    });

  } catch (error) {
    console.error("Create Batch Error:", error);
    res.status(500).json({ success: false, message: "Batch creation failed" });
  }
};

/* ================= ALL BATCHES ================= */
exports.getBatches = async (req, res) => {
  try {
    const isAdmin = req.user?.role === "admin";
    const [rows] = await db.execute(
      `SELECT batch_id, batch_name, batch_for, start_date, end_date, batch_price,
              course, is_free, status, batch_expiry, created_at
       FROM batch
       ${isAdmin ? "" : "WHERE status = 'published'"}
       ORDER BY created_at DESC`
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ success: false });
  }
};
 
/* ================= MATERIAL BATCHES ================= */
exports.getMaterialBatches = async (req, res) => {
  try {
    const [rows] = await db.execute(`
      SELECT batch_id, batch_name, batch_for, batch_price, course, is_free,
             start_date, end_date, batch_expiry, created_at
      FROM batch
      WHERE batch_for = 'Materials' AND status = 'published'
        AND (batch_expiry IS NULL OR batch_expiry >= CURRENT_DATE)
      ORDER BY created_at DESC
    `);

    res.json({ success: true, batches: rows });
  } catch (err) {
    res.status(500).json({ success: false });
  }
};

/* ================= TEST BATCHES ================= */
exports.getTestBatches = async (req, res) => {
  try {
    const [rows] = await db.execute(`
      SELECT batch_id, batch_name, batch_for, batch_price, course, is_free,
             start_date, end_date, batch_expiry, created_at
      FROM batch
      WHERE batch_for = 'Tests' AND status = 'published'
        AND (batch_expiry IS NULL OR batch_expiry >= CURRENT_DATE)
      ORDER BY created_at DESC
    `);

    res.json({ success: true, batches: rows });
  } catch (err) {
    console.error("Test Batches Error:", err);
    res.status(500).json({ success: false });
  }
};
exports.getClassBatches = async (req, res) => {
  try {
    const [rows] = await db.execute(`
      SELECT batch_id, batch_name, batch_for, batch_price, course, is_free,
             start_date, end_date, batch_expiry, created_at
      FROM batch
      WHERE batch_for = 'Classes' AND status = 'published'
        AND (batch_expiry IS NULL OR batch_expiry >= CURRENT_DATE)
      ORDER BY created_at DESC
    `);

    res.json({ success: true, batches: rows });
  } catch (err) {
    res.status(500).json({ success: false });
  }
};
/* ================= MY BATCHES ================= */
exports.getMyBatches = async (req, res) => {
  try {
    const user_id = req.user.user_id;

    const [rows] = await db.execute(`
      SELECT 
        b.batch_id,
        b.batch_name,
        b.batch_for,
        b.batch_price,
        b.course,
        b.batch_expiry
      FROM access a
      JOIN batch b ON a.batch_id = b.batch_id
      WHERE a.user_id = ?
        AND a.payment_status = 'SUCCESS'
        AND b.status = 'published'
        AND (b.batch_expiry IS NULL OR b.batch_expiry >= CURRENT_DATE)
      ORDER BY a.created_at DESC
    `, [user_id]);

    res.json({ success: true, batches: rows });
  } catch (err) {
    console.log("My Batches Error:", err);
    res.status(500).json({ success: false });
  }
};
exports.getUserAccessibleBatches = async (req, res) => {
  try {
    const { email } = req.params;
    console.log("Fetching batches for email:", email);

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Email is required"
      });
    }
    console.log("Email received:", email);
    /* 1️⃣ Resolve user_id */
    const [users] = await db.execute(
      "SELECT user_id FROM users WHERE email = ?",
      [email]
    );
    console.log("User query result:", users);
    if (!users.length) {
      return res.json({
        success: true,
        batches: []
      });
    }
    console.log("Found user ID:", users[0].user_id);
    const use_id = users[0].user_id;
    console.log("Fetching batches for user ID:", use_id);
    /* 2️⃣ Fetch accessible batches */
    const [batches] = await db.execute(`
      SELECT DISTINCT
        b.batch_id,
        b.batch_name,
        b.batch_for,
        b.batch_price,
        b.start_date,
        b.end_date
      FROM access a
      JOIN batch b 
        ON b.batch_id = a.batch_id
      WHERE a.user_id = ?
      ORDER BY b.start_date DESC
    `, [users[0].user_id]);
console.log("Batches fetched:", batches);
    res.json({
      success: true,
      batches
    });

  } catch (error) {
    console.error("User batches fetch error:", error);
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
};
exports.RevokeAccess = async (req, res) => {
  let connection;
  try {
    const { email, batch_id } = req.body;
    if (
      typeof email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^\d+$/.test(String(batch_id || ""))
    ) {
      return res.status(400).json({ success: false, message: "A valid email and batch ID are required" });
    }

    connection = await db.getConnection();
    await connection.beginTransaction();
    const [users] = await connection.execute(
      "SELECT user_id FROM users WHERE email = ? FOR UPDATE",
      [email]
    );
    if (!users.length) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const user_id = users[0].user_id;
    const [result] = await connection.execute(
      "DELETE FROM access WHERE user_id = ? AND batch_id = ?",
      [user_id, batch_id]
    );
    if (result.affectedRows === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "No access found for this batch" });
    }

    await connection.execute(
      "UPDATE enroll SET enroll_status = 'enrolled' WHERE user_id = ? AND batch_id = ? AND enroll_status = 'granted access'",
      [user_id, batch_id]
    );
    await connection.commit();
    return res.json({ success: true, message: "Batch access revoked successfully" });

  } catch (error) {
    console.error("Revoke access error:", error);
    if (connection) await connection.rollback();
    return res.status(500).json({ success: false, message: "Server error" });
  } finally {
    if (connection) connection.release();
  }
};
