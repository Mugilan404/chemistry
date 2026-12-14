const db = require("../config/db");

exports.hasBatchAccess = async (user, batchId) => {
  if (user?.role === "admin") return true;
  if (!user?.user_id || !/^\d+$/.test(String(batchId))) return false;

  const [rows] = await db.execute(
    `SELECT 1
     FROM access a
     JOIN batch b ON b.batch_id = a.batch_id
     WHERE a.user_id = ?
       AND a.batch_id = ?
       AND a.payment_status = 'SUCCESS'
       AND b.status = 'published'
       AND (b.batch_expiry IS NULL OR b.batch_expiry >= CURRENT_DATE)
     LIMIT 1`,
    [user.user_id, batchId]
  );
  return rows.length > 0;
};
