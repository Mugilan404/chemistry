const express = require("express");
const router = express.Router();
const materialController = require("../controllers/materialcontroller");
const verifyToken = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");
const multer = require("multer");
const path = require("path");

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
  storage: multer.memoryStorage(),
  fileFilter,
  limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 4, fieldSize: 1024, parts: 5 }
});

/* ============================
   ROUTES
============================ */

// 🔐 Upload material (PROTECTED — UNCHANGED)
router.post("/upload", verifyToken, requireRole("admin"), upload.single("file"), materialController.uploadMaterial);

router.get("/batch/:batchId", materialController.getMaterialsByBatch);
router.get("/admin/batch/:batchId", verifyToken, requireRole("admin"), materialController.getMaterialsForAdmin);
router.get("/:materialId/file", verifyToken, materialController.getMaterialFile);
router.put("/:materialId/file", verifyToken, requireRole("admin"), upload.single("file"), materialController.replaceMaterialFile);

// Keep the previous URL available for existing clients.
router.get("/file/:materialId", verifyToken, materialController.getMaterialFile);

router.get("/access/:materialId", verifyToken, materialController.checkMaterialAccess);

module.exports = router;
