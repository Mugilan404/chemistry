const db = require("../config/db");
const { paymentImageUrl } = require("../helpers/privatefileurls");

/**
 * Grant access & update enrollment status
 */
exports.grantAccess = async (req, res) => {
  try {
    const { enroll_id, payment_status, paid_through } = req.body;

    if (
      !/^\d+$/.test(String(enroll_id || "")) ||
      !["PENDING", "SUCCESS", "FAILED"].includes(payment_status) ||
      !["UPI", "CARD", "NET_BANKING", "CASH", "FREE"].includes(paid_through)
    ) {
      return res.status(400).json({ success: false, message: "Invalid access update" });
    }

    // Fetch enrollment
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const [enrollRows] = await connection.execute(
        `SELECT e.user_id, e.batch_id, b.is_free
         FROM enroll e JOIN batch b ON b.batch_id = e.batch_id
         WHERE e.enroll_id = ? FOR UPDATE`,
        [enroll_id]
      );
      if (!enrollRows.length) {
        await connection.rollback();
        return res.status(404).json({ success: false, message: "Enrollment not found" });
      }

      const { user_id, batch_id } = enrollRows[0];
      if (paid_through === "FREE" && Number(enrollRows[0].is_free) !== 1) {
        await connection.rollback();
        return res.status(400).json({ success: false, message: "FREE payment is valid only for a free batch" });
      }
      await connection.execute(
        `INSERT INTO access (user_id, batch_id, payment_status, paid_through)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           payment_status = VALUES(payment_status),
           paid_through = VALUES(paid_through)`,
        [user_id, batch_id, payment_status, paid_through]
      );
      await connection.execute(
        "UPDATE enroll SET enroll_status = ? WHERE enroll_id = ?",
        [payment_status === "SUCCESS" ? "granted access" : "enrolled", enroll_id]
      );
      await connection.commit();
      return res.json({
        success: true,
        message: payment_status === "SUCCESS" ? "Access granted successfully" : "Payment status updated"
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

  } catch (err) {
    console.error("Grant access error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};


/**
 * Fetch enrollment details
 */
exports.getEnrollDetails = async (req, res) => {
  try {
    const { enrollId } = req.params;

    const [rows] = await db.execute(`
      SELECT 
        e.enroll_id,
        e.email,
        e.batch_id,
        e.payment_image,
        e.enroll_status,
        u.name AS username,
        b.batch_name,
        b.batch_price
      FROM enroll e
      JOIN users u ON u.email = e.email
      JOIN batch b ON b.batch_id = e.batch_id
      WHERE e.enroll_id = ?
    `, [enrollId]);

    if (!rows.length) {
      return res.json({ success: false, message: "Enrollment not found" });
    }

    rows[0].payment_image = paymentImageUrl(enrollId, rows[0].payment_image);
    res.json({ success: true, data: rows[0] });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};
