const express = require("express");
const router = express.Router();
const materialController = require("../controllers/materialcontroller");
const verifyToken = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

/* ============================
   MULTER STORAGE CONFIG
============================ */
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, "../uploads/materials");

    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    cb(null, uploadDir);
  },

  filename: (req, file, cb) => {
    cb(null, `${crypto.randomBytes(16).toString("hex")}.pdf`);
  }
});

/* ============================
   FILE FILTER
============================ */
const fileFilter = (req, file, cb) => {
  if (file.mimetype === "application/pdf" &&
      path.extname(file.originalname).toLowerCase() === ".pdf") {
    cb(null, true);
  } else {
    cb(new Error("Only PDF files allowed"), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 3, fieldSize: 1024, parts: 4 }
});

/* ============================
   ROUTES
============================ */

// 🔐 Upload material (PROTECTED — UNCHANGED)
router.post("/upload", verifyToken, requireRole("admin"), upload.single("file"), materialController.uploadMaterial);

router.get("/batch/:batchId", verifyToken, materialController.getMaterialsByBatch);
router.get("/file/:materialId", verifyToken, materialController.getMaterialFile);

router.get("/access/:materialId", verifyToken, materialController.checkMaterialAccess);

module.exports = router;
