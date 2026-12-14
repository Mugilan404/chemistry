const db = require("../config/db");
const fs = require("fs");
const path = require("path");
const { hasBatchAccess } = require("../helpers/batchaccess");

/* =====================================
   UPLOAD MATERIAL (PROTECTED)
===================================== */
exports.uploadMaterial = async (req, res) => {
  let keepUploadedFile = false;
  try {
    // Validate file
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "PDF file is required"
      });
    }

    const { batch_id, material_name, material_category } = req.body;

    if (
      !/^\d+$/.test(String(batch_id || "")) ||
      typeof material_name !== "string" || !material_name.trim() || material_name.length > 150 ||
      typeof material_category !== "string" || !material_category.trim() || material_category.length > 25
    ) {
      await fs.promises.unlink(req.file.path);
      return res.status(400).json({
        success: false,
        message: "Valid batch, material name, and category are required"
      });
    }

    const signature = Buffer.alloc(5);
    const file = await fs.promises.open(req.file.path, "r");
    try {
      await file.read(signature, 0, signature.length, 0);
    } finally {
      await file.close();
    }
    if (signature.toString("ascii") !== "%PDF-") {
      await fs.promises.unlink(req.file.path);
      return res.status(400).json({ success: false, message: "Uploaded file is not a valid PDF" });
    }

    const [batches] = await db.execute(
      "SELECT batch_id FROM batch WHERE batch_id = ? AND batch_for = 'Materials'",
      [batch_id]
    );
    if (!batches.length) {
      await fs.promises.unlink(req.file.path);
      return res.status(404).json({ success: false, message: "Batch not found" });
    }
    const material_path = `uploads/materials/${req.file.filename}`;
    const uploaded_by = req.user.user_id;

    const sql = `
      INSERT INTO Materials
      (batch_id, material_name, material_category, material_path, uploaded_by)
      VALUES (?, ?, ?, ?, ?)
    `;

    const [result] = await db.execute(sql, [
      batch_id,
      material_name.trim(),
      material_category.trim(),
      material_path,
      uploaded_by
    ]);
    keepUploadedFile = true;

    res.status(201).json({
      success: true,
      message: "Material uploaded successfully",
      material_id: result.insertId
    });

  } catch (error) {
    console.error("Upload Material Error:", error);
    if (req.file && !keepUploadedFile) {
      await fs.promises.unlink(req.file.path).catch((cleanupError) => {
        if (cleanupError.code !== "ENOENT") {
          console.error("Material upload cleanup error:", cleanupError);
        }
      });
    }
    res.status(500).json({
      success: false,
      message: "Server error while uploading material"
    });
  }
};


/* =====================================
   GET MATERIALS BY BATCH (PUBLIC)
===================================== */
exports.getMaterialsByBatch = async (req, res) => {
  try {
    const { batchId } = req.params;
    if (!/^\d+$/.test(batchId)) {
      return res.status(400).json({ success: false, message: "Invalid batch ID" });
    }
    if (!(await hasBatchAccess(req.user, batchId))) {
      return res.status(403).json({ success: false, message: "Successful batch access is required" });
    }

    const sql = `
      SELECT
        material_id,
        material_name,
        material_category,
        m.created_at
      FROM Materials m
      JOIN batch b ON b.batch_id = m.batch_id
      WHERE m.batch_id = ? AND b.status = 'published'
      ORDER BY created_at DESC
    `;

    const [materials] = await db.execute(sql, [batchId]);

    res.json({
      success: true,
      materials
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
};


/* =====================================
   CHECK MATERIAL ACCESS
===================================== */
exports.checkMaterialAccess = async (req, res) => {
  try {
    const { materialId } = req.params;

    /* 1️⃣ Fetch material */
    const [materials] = await db.execute(
      `SELECT material_id, material_path, batch_id
       FROM Materials
       WHERE material_id = ?`,
      [materialId]
    );

    if (materials.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Material not found"
      });
    }

    const material = materials[0];

    const hasAccess = await hasBatchAccess(req.user, material.batch_id);
    if (!hasAccess) {
      return res.status(403).json({
        success: false,
        hasAccess: false,
        batch_id: material.batch_id,
        message: "Successful batch access is required"
      });
    }

    /* 4️⃣ Log material view */
    await db.execute(
      `INSERT INTO material_logs (user_id, material_id)
       VALUES (?, ?)`,
      [req.user.user_id, material.material_id]
    );

    /* 5️⃣ Final response */
    res.json({
      success: true,
      isLoggedIn: true,
      hasAccess: true,
      batch_id: material.batch_id,
      pdfPath: `/api/materials/file/${material.material_id}`
    });

  } catch (error) {
    console.error("Material Access Error:", error);
    res.status(500).json({
      success: false,
      message: "Server error while checking material access"
    });
  }
};

exports.getMaterialFile = async (req, res) => {
  try {
    const { materialId } = req.params;
    if (!/^\d+$/.test(materialId)) {
      return res.status(400).json({ success: false, message: "Invalid material ID" });
    }
    const [materials] = await db.execute(
      `SELECT m.material_id, m.material_path, m.batch_id
       FROM Materials m JOIN batch b ON b.batch_id = m.batch_id
       WHERE m.material_id = ? AND b.status = 'published'
         AND (b.batch_expiry IS NULL OR b.batch_expiry >= CURRENT_DATE)`,
      [materialId]
    );
    if (!materials.length) return res.status(404).json({ success: false, message: "Material not found" });
    if (!(await hasBatchAccess(req.user, materials[0].batch_id))) {
      return res.status(403).json({ success: false, message: "Successful batch access is required" });
    }

    const filename = path.basename(materials[0].material_path);
    if (!filename.toLowerCase().endsWith(".pdf")) {
      return res.status(404).json({ success: false, message: "Material not found" });
    }
    res.type("application/pdf");
    res.set("Content-Disposition", "inline");
    res.set("Cache-Control", "private, no-store");
    res.sendFile(path.join(__dirname, "../uploads/materials", filename), (error) => {
      if (error && !res.headersSent) res.status(error.statusCode || 404).end();
    });
  } catch (error) {
    console.error("Material file error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch material" });
  }
};
