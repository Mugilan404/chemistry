const db = require("../config/db");
const path = require("path");
const { GetObjectCommand } = require("@aws-sdk/client-s3");
const { deleteFile, getR2Config, isR2Key, uploadFile } = require("../config/r2");
const { paymentImageUrl } = require("../helpers/privatefileurls");

function isValidPaymentImage(buffer, extension) {
  if (extension === ".png") {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (extension === ".jpg" || extension === ".jpeg") {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (extension === ".webp") {
    return buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}

async function removePaymentUpload(file) {
  if (file?.r2Key) await deleteFile(file.r2Key);
}

exports.getBatchById = async (req, res) => {
  const { batchId } = req.params;
  if (!/^\d+$/.test(batchId)) {
    return res.status(400).json({ success: false, message: "Invalid batch ID" });
  }
  try {
    const [[batch]] = await db.execute(
      `SELECT batch_id, batch_name, batch_for, batch_price, course, is_free, status, batch_expiry
       FROM batch
       WHERE batch_id = ? AND status = 'published'
         AND (batch_expiry IS NULL OR batch_expiry >= CURRENT_DATE)`,
      [batchId]
    );
    if (!batch) return res.status(404).json({ success: false, message: "Batch not found or expired" });
    res.json({ success: true, batch });
  } catch (error) {
    console.error("Fetch enrollment batch error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch batch" });
  }
};

exports.getMyEnrollmentStatuses = async (req, res) => {
  try {
    const [enrollments] = await db.execute(
      `SELECT e.batch_id, e.enroll_status, COALESCE(a.payment_status, 'PENDING') AS payment_status
       FROM enroll e
       LEFT JOIN access a ON a.user_id = e.user_id AND a.batch_id = e.batch_id
       WHERE e.user_id = ?
       UNION
       SELECT a.batch_id, NULL AS enroll_status, a.payment_status
       FROM access a
       WHERE a.user_id = ? AND a.payment_status = 'SUCCESS'`,
      [req.user.user_id, req.user.user_id]
    );
    return res.json({ success: true, enrollments });
  } catch (error) {
    console.error("Fetch student enrollment statuses error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch enrollment statuses" });
  }
};

/* 🔹 Enroll + payment upload */
exports.submitEnrollment = async (req, res) => {
  let keepPaymentFile = false;
  try {
    const { batch_id } = req.body || {};
    if (!/^\d+$/.test(String(batch_id || ""))) {
      await removePaymentUpload(req.file);
      return res.status(400).json({ success: false, message: "A valid batch ID is required" });
    }

    const [batches] = await db.execute(
      `SELECT batch_id, is_free
       FROM batch
       WHERE batch_id = ? AND status = 'published'
         AND (batch_expiry IS NULL OR batch_expiry >= CURRENT_DATE)`,
      [batch_id]
    );
    if (!batches.length) {
      await removePaymentUpload(req.file);
      return res.status(404).json({ success: false, message: "Batch not found or expired" });
    }
    const batch = batches[0];
    const [users] = await db.execute(
      "SELECT user_id, email, contact_no FROM users WHERE user_id = ? AND role = 'student'",
      [req.user.user_id]
    );
    if (!users.length) {
      await removePaymentUpload(req.file);
      return res.status(404).json({ success: false, message: "Student account not found" });
    }
    const student = users[0];

    if (Number(batch.is_free) === 1) {
      if (req.file) {
        await removePaymentUpload(req.file);
        return res.status(400).json({ success: false, message: "Payment proof is not required for a free batch" });
      }
      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute(
          `INSERT INTO access (user_id, batch_id, payment_status, paid_through)
           VALUES (?, ?, 'SUCCESS', 'FREE')
           ON DUPLICATE KEY UPDATE payment_status = 'SUCCESS', paid_through = 'FREE'`,
          [student.user_id, batch.batch_id]
        );
        await connection.execute(
          "UPDATE enroll SET enroll_status = 'granted access' WHERE user_id = ? AND batch_id = ?",
          [student.user_id, batch.batch_id]
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
      return res.status(201).json({ success: true, message: "Free batch access activated" });
    }

    if (!req.file) {
      return res.status(400).json({ success: false, message: "Payment proof is required" });
    }
    if (!isValidPaymentImage(req.file.buffer, path.extname(req.file.originalname).toLowerCase())) {
      await removePaymentUpload(req.file);
      return res.status(400).json({ success: false, message: "Uploaded file is not a valid image" });
    }

    const [existingAccess] = await db.execute(
      "SELECT access_id FROM access WHERE user_id = ? AND batch_id = ? AND payment_status = 'SUCCESS'",
      [student.user_id, batch.batch_id]
    );
    if (existingAccess.length) {
      await removePaymentUpload(req.file);
      return res.status(409).json({ success: false, message: "You already have access to this batch" });
    }

    const [existing] = await db.execute(
      "SELECT enroll_id FROM enroll WHERE user_id = ? AND batch_id = ?",
      [student.user_id, batch.batch_id]
    );
    if (existing.length) {
      await removePaymentUpload(req.file);
      return res.status(409).json({ success: false, message: "An enrollment request already exists for this batch" });
    }

    const uploaded = await uploadFile(req.file.buffer, req.file.mimetype, "payments", req.file.originalname);
    req.file.r2Key = uploaded.key;
    await db.execute(
      `
      INSERT INTO enroll
        (user_id, batch_id, email, mobile, payment_image, enroll_status)
      VALUES (?, ?, ?, ?, ?, 'enrolled')
      `,
      [student.user_id, batch.batch_id, student.email, student.contact_no, uploaded.key]
    );
    keepPaymentFile = true;
    return res.status(201).json({
      success: true,
      message: "Enrollment submitted successfully"
    });

  } catch (err) {
    console.error("ENROLL SUBMIT ERROR:", err);
    if (req.file && !keepPaymentFile) {
      await removePaymentUpload(req.file).catch((cleanupError) => {
        console.error("Payment upload cleanup error:", cleanupError);
      });
    }
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, message: "An enrollment request already exists for this batch" });
    }
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
};

/* ================= UPDATE ENROLL STATUS ================= */
exports.updateEnrollStatus = async (req, res) => {
  try {
    const { enroll_id, enroll_status } = req.body;

    if (!/^\d+$/.test(String(enroll_id || ""))) {
      return res.status(400).json({ success: false, message: "A valid enrollment ID is required" });
    }
    const allowed = ["enrolled", "granted access", "sent material"];
    if (!allowed.includes(enroll_status)) {
      return res.status(400).json({ success: false, message: "Invalid enrollment status" });
    }

    const [existing] = await db.execute(
      "SELECT user_id, batch_id FROM enroll WHERE enroll_id = ?",
      [enroll_id]
    );
    if (!existing.length) {
      return res.status(404).json({ success: false, message: "Enrollment not found" });
    }
    if (enroll_status === "granted access") {
      const [accessRows] = await db.execute(
        "SELECT access_id FROM access WHERE user_id = ? AND batch_id = ? AND payment_status = 'SUCCESS'",
        [existing[0].user_id, existing[0].batch_id]
      );
      if (!accessRows.length) {
        return res.status(409).json({ success: false, message: "Successful payment or free access is required" });
      }
    }
    await db.execute(
      "UPDATE enroll SET enroll_status = ? WHERE enroll_id = ?",
      [enroll_status, enroll_id]
    );
    return res.json({ success: true, message: "Enrollment status updated" });

  } catch (err) {
    console.error("UPDATE ENROLL ERROR:", err);
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
};
exports.getEnrollDetails = async (req, res) => {
  try {
    const { enrollId } = req.params;
    if (!/^\d+$/.test(enrollId)) {
      return res.status(400).json({ success: false, message: "Invalid enrollment ID" });
    }
    const [rows] = await db.execute(`
      SELECT 
        e.enroll_id,
        e.email,
        e.batch_id,
        e.payment_image,
        e.created_at,
        e.enroll_status,
        u.user_id,
        u.name AS username,
        b.batch_name,
        b.batch_price,
        COALESCE(a.payment_status, 'PENDING') AS payment_status,
        a.paid_through
      FROM enroll e
      JOIN users u ON u.user_id = e.user_id
      JOIN batch b ON b.batch_id = e.batch_id
      LEFT JOIN access a ON a.user_id = e.user_id AND a.batch_id = e.batch_id
      WHERE e.enroll_id = ?
    `, [enrollId]);
    if (!rows.length) {
      return res.status(404).json({ success: false, message: "Enrollment not found" });
    }

    rows[0].payment_image = paymentImageUrl(enrollId, rows[0].payment_image);
    res.json({
      success: true,
      data: rows[0]
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

exports.getEnroll = async (req, res) => {
  try {
    const [rows] = await db.execute(`
      SELECT
        e.enroll_id,
        e.user_id,
        u.name,
        u.email AS user_email,
        e.mobile,
        b.batch_id,
        b.batch_name,
        e.payment_image,
        e.enroll_status,
        e.created_at
      FROM enroll e
      JOIN users u ON e.user_id = u.user_id
      JOIN batch b ON e.batch_id = b.batch_id
      ORDER BY e.created_at DESC
    `);

    for (const row of rows) {
      row.payment_image = paymentImageUrl(row.enroll_id, row.payment_image);
    }
    res.json({
      success: true,
      enrollments: rows
    });

  } catch (err) {
    console.error("FETCH ENROLL REQUESTS ERROR:", err);
    res.status(500).json({
      success: false,
      message: "Failed to fetch enrollment requests"
    });
  }
};

exports.getPaymentProof = async (req, res) => {
  try {
    const { enrollId } = req.params;
    if (!/^\d+$/.test(enrollId)) return res.status(400).json({ success: false, message: "Invalid enrollment ID" });
    const [rows] = await db.execute(
      "SELECT payment_image FROM enroll WHERE enroll_id = ?",
      [enrollId]
    );
    if (!rows.length || !isR2Key(rows[0].payment_image) || !rows[0].payment_image.startsWith("payments/")) {
      return res.status(404).json({
        success: false,
        message: "Payment proof not found or file missing, please re-upload"
      });
    }
    const { client, bucket } = getR2Config();
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: rows[0].payment_image }));
    res.set({
      "Content-Type": object.ContentType || "application/octet-stream",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    });
    object.Body.on("error", (error) => {
      console.error("Payment proof stream error:", error);
      if (!res.headersSent) res.status(500).end();
      else res.destroy(error);
    });
    return object.Body.pipe(res);
  } catch (error) {
    console.error("Payment proof error:", error);
    if (error.name === "NoSuchKey" || error.name === "NotFound" || error.$metadata?.httpStatusCode === 404) {
      return res.status(404).json({
        success: false,
        message: "Payment proof missing from storage, please re-upload"
      });
    }
    res.status(500).json({ success: false, message: "Failed to fetch payment proof" });
  }
};
exports.getEnrollRequests = async (req, res) => {
  try {
    const [rows] = await db.execute(`
      SELECT 
        e.enroll_id,
        e.email,
        e.batch_id,
        e.payment_image,
        u.name AS username,
        b.batch_name,
        b.batch_price,
        COALESCE(a.payment_status, 'PENDING') AS payment_status
      FROM enroll e
      JOIN users u 
        ON u.user_id = e.user_id
      JOIN batch b 
        ON b.batch_id = e.batch_id
      LEFT JOIN access a 
        ON a.user_id = u.user_id 
       AND a.batch_id = e.batch_id
      WHERE e.enroll_status = 'enrolled'
      ORDER BY e.enroll_id DESC
    `);

    if (rows.length === 0) {
      return res.json({
        success: true,
        data: []
      });
    }

    for (const row of rows) {
      row.payment_image = paymentImageUrl(row.enroll_id, row.payment_image);
    }
    res.json({
      success: true,
      data: rows
    });

  } catch (error) {
    console.error("Error fetching enroll requests:", error);
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
};
