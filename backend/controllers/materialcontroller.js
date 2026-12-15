const crypto = require("crypto");
const db = require("../config/db");
const { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const { getR2Config } = require("../config/r2");

const missingFileMessage = "File missing, please re-upload";

function isR2MaterialKey(key) {
  return typeof key === "string" &&
    key.startsWith("materials/") &&
    !key.includes("..");
}

function isMissingObjectError(error) {
  return error.name === "NoSuchKey" ||
    error.name === "NotFound" ||
    error.$metadata?.httpStatusCode === 404;
}

function createMaterialKey(originalName) {
  const sourceName = originalName.split(/[\\/]/).pop().replace(/\.pdf$/i, "");
  const safeName = sourceName
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100) || "material";
  return `materials/${Date.now()}-${crypto.randomUUID()}-${safeName}.pdf`;
}

async function validatePdf(req, res) {
  if (!req.file || !req.file.buffer) {
    res.status(400).json({ success: false, message: "PDF file is required" });
    return false;
  }
  if (
    req.file.mimetype !== "application/pdf" ||
    !/\.pdf$/i.test(req.file.originalname) ||
    req.file.buffer.subarray(0, 5).toString("ascii") !== "%PDF-"
  ) {
    res.status(400).json({ success: false, message: "Uploaded file is not a valid PDF" });
    return false;
  }
  return true;
}

async function putMaterialObject(file, key) {
  const { client, bucket } = getR2Config();
  await client.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: file.buffer,
    ContentType: "application/pdf"
  }));
}

async function deleteMaterialObject(key) {
  const { client, bucket } = getR2Config();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/* =====================================
   UPLOAD MATERIAL (PROTECTED)
===================================== */
exports.uploadMaterial = async (req, res) => {
  let uploadedKey;
  let stage = "validating upload";
  try {
    if (!(await validatePdf(req, res))) return;

    const { batch_id, material_name, material_category } = req.body;
    if (
      !/^\d+$/.test(String(batch_id || "")) ||
      typeof material_name !== "string" || !material_name.trim() || material_name.length > 150 ||
      typeof material_category !== "string" || !material_category.trim() || material_category.length > 25
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid batch, material name, and category are required"
      });
    }

    stage = "checking batch";
    const [batches] = await db.execute(
      "SELECT batch_id FROM batch WHERE batch_id = ? AND batch_for = 'Materials'",
      [batch_id]
    );
    if (!batches.length) {
      return res.status(404).json({ success: false, message: "Batch not found" });
    }

    stage = "configuring R2";
    const { client, bucket } = getR2Config();
    uploadedKey = createMaterialKey(req.file.originalname);
    stage = "uploading to R2";
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: uploadedKey,
      Body: req.file.buffer,
      ContentType: "application/pdf"
    }));

    stage = "saving material record";
    const [result] = await db.execute(
      `INSERT INTO Materials
       (batch_id, material_name, material_category, material_path, material_key, uploaded_by)
       VALUES (?, ?, ?, NULL, ?, ?)`,
      [
        batch_id,
        material_name.trim(),
        material_category.trim(),
        uploadedKey,
        req.user.user_id
      ]
    );

    return res.status(201).json({
      success: true,
      message: "Material uploaded successfully",
      material_id: result.insertId
    });
  } catch (error) {
    console.error(`Upload Material Error during ${stage}:`, error);
    if (uploadedKey) {
      try {
        await deleteMaterialObject(uploadedKey);
      } catch (cleanupError) {
        console.error("Material upload cleanup error:", cleanupError);
      }
    }
    if (error.code === "R2_CONFIG_MISSING") {
      return res.status(503).json({
        success: false,
        message: "Material storage is not configured. Set the four R2 environment variables in Render."
      });
    }
    if (
      stage === "saving material record" &&
      ["ER_BAD_FIELD_ERROR", "ER_NO_DEFAULT_FOR_FIELD"].includes(error.code)
    ) {
      return res.status(503).json({
        success: false,
        message: "The material storage database migration is missing. Apply 20261215_material_r2.sql."
      });
    }
    if (stage === "uploading to R2") {
      return res.status(502).json({
        success: false,
        message: "Cloudflare R2 upload failed. Check the R2 account ID, credentials, bucket name, and write permissions."
      });
    }
    return res.status(500).json({
      success: false,
      message: "Server error while uploading material"
    });
  }
};

/* =====================================
   GET PUBLISHED MATERIALS BY BATCH
===================================== */
exports.getMaterialsByBatch = async (req, res) => {
  try {
    const { batchId } = req.params;
    if (!/^\d+$/.test(batchId)) {
      return res.status(400).json({ success: false, message: "Invalid batch ID" });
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
        AND (b.batch_expiry IS NULL OR b.batch_expiry >= CURRENT_DATE)
      ORDER BY created_at DESC
    `;

    const [materials] = await db.execute(sql, [batchId]);

    return res.json({
      success: true,
      materials
    });
  } catch (error) {
    console.error("Get Materials Error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
};

exports.getMaterialsForAdmin = async (req, res) => {
  try {
    const { batchId } = req.params;
    if (!/^\d+$/.test(batchId)) {
      return res.status(400).json({ success: false, message: "Invalid batch ID" });
    }

    const [materials] = await db.execute(
      `SELECT material_id, material_name, material_category, material_key
       FROM Materials
       WHERE batch_id = ?
       ORDER BY created_at DESC`,
      [batchId]
    );
    return res.json({
      success: true,
      materials: materials.map(({ material_key, ...material }) => ({
        ...material,
        file_available: Boolean(material_key)
      }))
    });
  } catch (error) {
    console.error("Get Admin Materials Error:", error);
    return res.status(500).json({ success: false, message: "Failed to load materials" });
  }
};

/* =====================================
   CHECK MATERIAL ACCESS
===================================== */
exports.checkMaterialAccess = async (req, res) => {
  try {
    const { materialId } = req.params;
    if (!/^\d+$/.test(materialId)) {
      return res.status(400).json({ success: false, message: "Invalid material ID" });
    }

    const [materials] = await db.execute(
      `SELECT material_id, material_key, material_path, batch_id
       FROM Materials m
       JOIN batch b ON b.batch_id = m.batch_id
       WHERE material_id = ? AND b.status = 'published'
         AND (b.batch_expiry IS NULL OR b.batch_expiry >= CURRENT_DATE)`,
      [materialId]
    );

    if (!materials.length) {
      return res.status(404).json({ success: false, message: "Material not found" });
    }

    const material = materials[0];
    if (!isR2MaterialKey(material.material_key)) {
      return res.status(404).json({ success: false, message: missingFileMessage });
    }

    await db.execute(
      `INSERT INTO material_logs (user_id, material_id)
       VALUES (?, ?)`,
      [req.user.user_id, material.material_id]
    );

    return res.json({
      success: true,
      isLoggedIn: true,
      hasAccess: true,
      batch_id: material.batch_id,
      pdfPath: `/api/materials/${material.material_id}/file`
    });
  } catch (error) {
    console.error("Material Access Error:", error);
    return res.status(500).json({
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
      `SELECT m.material_id, m.material_key
       FROM Materials m
       JOIN batch b ON b.batch_id = m.batch_id
       WHERE m.material_id = ? AND b.status = 'published'
         AND (b.batch_expiry IS NULL OR b.batch_expiry >= CURRENT_DATE)`,
      [materialId]
    );
    if (!materials.length) {
      return res.status(404).json({ success: false, message: "Material not found" });
    }
    const key = materials[0].material_key;
    if (!isR2MaterialKey(key)) {
      return res.status(404).json({ success: false, message: missingFileMessage });
    }

    const { client, bucket } = getR2Config();
    const object = await client.send(new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ...(req.headers.range ? { Range: req.headers.range } : {})
    }));

    res.status(object.ContentRange ? 206 : 200);
    res.set({
      "Accept-Ranges": "bytes",
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "Cache-Control": "private"
    });
    if (object.ContentLength !== undefined) res.set("Content-Length", String(object.ContentLength));
    if (object.ContentRange) res.set("Content-Range", object.ContentRange);

    object.Body.on("error", (error) => {
      console.error("Material download stream error:", error);
      if (!res.headersSent) {
        res.status(502).json({ success: false, message: "Failed to stream material" });
      } else {
        res.destroy(error);
      }
    });
    object.Body.pipe(res);
  } catch (error) {
    if (isMissingObjectError(error)) {
      return res.status(404).json({ success: false, message: missingFileMessage });
    }
    if (error.$metadata?.httpStatusCode === 416) {
      return res.status(416).json({ success: false, message: "Invalid PDF byte range" });
    }
    console.error("Material file error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch material" });
  }
};

exports.replaceMaterialFile = async (req, res) => {
  let uploadedKey;
  try {
    if (!(await validatePdf(req, res))) return;
    const { materialId } = req.params;
    if (!/^\d+$/.test(materialId)) {
      return res.status(400).json({ success: false, message: "Invalid material ID" });
    }

    const [materials] = await db.execute(
      "SELECT material_key FROM Materials WHERE material_id = ?",
      [materialId]
    );
    if (!materials.length) {
      return res.status(404).json({ success: false, message: "Material not found" });
    }

    uploadedKey = createMaterialKey(req.file.originalname);
    await putMaterialObject(req.file, uploadedKey);
    await db.execute(
      "UPDATE Materials SET material_key = ?, material_path = NULL WHERE material_id = ?",
      [uploadedKey, materialId]
    );

    const oldKey = materials[0].material_key;
    let warning;
    if (isR2MaterialKey(oldKey)) {
      try {
        await deleteMaterialObject(oldKey);
      } catch (error) {
        console.error("Replaced material cleanup error:", error);
        warning = "The new file was saved, but the previous R2 object could not be removed.";
      }
    }

    return res.json({
      success: true,
      message: "Material file replaced successfully",
      ...(warning ? { warning } : {})
    });
  } catch (error) {
    console.error("Replace Material File Error:", error);
    if (uploadedKey) {
      try {
        await deleteMaterialObject(uploadedKey);
      } catch (cleanupError) {
        console.error("Material replacement cleanup error:", cleanupError);
      }
    }
    return res.status(500).json({ success: false, message: "Server error while replacing material file" });
  }
};
