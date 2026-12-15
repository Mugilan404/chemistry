const express = require("express");
const router = express.Router();
const materialController = require("../controllers/materialcontroller");
const verifyToken = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");
const { verifyToken: decodeToken } = require("../helpers/authhelper");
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

function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return next();

  try {
    const user = decodeToken(authHeader.slice(7).trim());
    if (Number.isInteger(user.user_id) && ["admin", "student"].includes(user.role)) {
      req.user = user;
    }
  } catch {
    // Public material reads remain available when an optional token is invalid.
  }
  return next();
}

/* ============================
   ROUTES
============================ */

// 🔐 Upload material (PROTECTED — UNCHANGED)
router.post("/upload", verifyToken, requireRole("admin"), upload.single("file"), materialController.uploadMaterial);

router.get("/batch/:batchId", optionalAuth, materialController.getMaterialsByBatch);
router.get("/admin/batch/:batchId", verifyToken, requireRole("admin"), materialController.getMaterialsForAdmin);
router.get("/:materialId/file", optionalAuth, materialController.getMaterialFile);
router.put("/:materialId/file", verifyToken, requireRole("admin"), upload.single("file"), materialController.replaceMaterialFile);

// Keep the previous URL available for existing clients.
router.get("/file/:materialId", optionalAuth, materialController.getMaterialFile);

router.get("/access/:materialId", optionalAuth, materialController.checkMaterialAccess);

module.exports = router;
