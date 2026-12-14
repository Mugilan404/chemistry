const db = require("../config/db");
const { hasBatchAccess } = require("../helpers/batchaccess");

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

exports.createClass = async (req, res) => {
  try {
    const { batch_id, topic, class_date, class_time, joinclass } = req.body || {};

    // Validate required fields
    if (
      !/^\d+$/.test(String(batch_id || "")) ||
      typeof topic !== "string" || !topic.trim() || topic.length > 255 ||
      typeof class_date !== "string" || !validDate(class_date) ||
      typeof class_time !== "string" || !class_time.trim() || class_time.length > 50 ||
      typeof joinclass !== "string" || !/^https:\/\/\S+$/i.test(joinclass) || joinclass.length > 500
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid class details"
      });
    }

    const [batches] = await db.execute(
      "SELECT batch_id FROM batch WHERE batch_id = ? AND batch_for = 'Classes'",
      [batch_id]
    );
    if (!batches.length) return res.status(404).json({ success: false, message: "Class batch not found" });

    // Execute the INSERT query
    const [result] = await db.execute(
      `INSERT INTO classes 
        (batch_id, topic, class_date, class_time, joinclass)
       VALUES (?, ?, ?, ?, ?)`,
      [batch_id, topic.trim(), class_date, class_time.trim(), joinclass.trim()]
    );

    res.status(201).json({
      success: true,
      message: "Class created successfully",
      class_id: result.insertId
    });

  } catch (error) {
    console.error("Create Class Error:", error);
    res.status(500).json({ 
      success: false, 
      message: "Server error while creating class" 
    });
  }
};
// Get class by ID
exports.getClassById = async (req, res) => {
  try {
    const { batchId } = req.params;
    if (!/^\d+$/.test(batchId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid batch ID"
      });
    }
    if (!(await hasBatchAccess(req.user, batchId))) {
      return res.status(403).json({ success: false, message: "Successful batch access is required" });
    }

    // Fetch class from DB
    const [rows] = await db.execute(
      `SELECT class_id, batch_id, topic, class_date, class_time, joinclass 
       FROM classes 
       WHERE batch_id = ?`,
      [batchId]
    );
    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Class not found"
      });
    }

    res.status(200).json({
      success: true,
      class: rows[0],
      classes: rows
    });

  } catch (error) {
    console.error("Get Class by ID Error:", error);
    res.status(500).json({
      success: false,
      message: "Server error while fetching class"
    });
  }
};
exports.deleteClass = async (req, res) => {
  try {
    const classId = req.params.id;
    if (!/^\d+$/.test(classId)) {
      return res.status(400).json({ success: false, message: "Invalid class ID" });
    }
    const [result] = await db.execute(
      "DELETE FROM classes WHERE class_id = ?",
      [classId]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Class not found"
      });
    }
    res.json({
      success: true,
      message: "✅ Class deleted successfully"
    });
  } catch (error) {
    console.error("Delete class error:", error);
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
};