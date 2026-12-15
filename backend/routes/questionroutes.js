const express = require("express");
const multer = require("multer");
const path = require("path");
const router = express.Router();
const questionController = require("../controllers/questioncontroller");
const auth = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 5, fields: 2, fieldSize: 1024, parts: 7 },
  fileFilter(req, file, callback) {
    const extensions = {
      "image/jpeg": [".jpg", ".jpeg"],
      "image/png": [".png"],
      "image/webp": [".webp"]
    };
    const allowed = extensions[file.mimetype];
    if (!allowed || !allowed.includes(path.extname(file.originalname).toLowerCase())) {
      return callback(new Error("Only JPEG, PNG, or WebP images are allowed"));
    }
    callback(null, true);
  }
});

router.post(
  "/upload-images",
  auth,
  requireRole("admin"),
  imageUpload.array("images", 5),
  questionController.uploadQuestionImages
);
router.post(
  "/upload/:test_id",
  auth,
  requireRole("admin"),
  questionController.uploadQuestionsCSV
);
router.get("/assets/:testId/:filename", auth, questionController.getQuestionAsset);
router.get("/assets/:testId", auth, questionController.getQuestionAssetByKey);
router.get("/test/:testId", auth, questionController.getQuestionsByTest);

module.exports = router;
