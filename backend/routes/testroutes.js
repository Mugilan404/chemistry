const express = require("express");
const router = express.Router();

const testController = require("../controllers/testcontroller");
const questionController = require("../controllers/questioncontroller");
const authMiddleware = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");

/* ===== CREATE TEST + QUESTIONS ===== */
router.post("/", authMiddleware, requireRole("admin"), testController.createTest);

router.get("/batch/:batchId", authMiddleware, testController.getTestsByBatch);
router.get("/questions/:testId", authMiddleware, requireRole("admin"), testController.getTestQuestions);
/* ===== SUBMIT TEST ===== */
router.post("/submit", authMiddleware, requireRole("student"), testController.submitTest);
router.put("/edit-question", authMiddleware, requireRole("admin"), questionController.editTestQuestion);
/* ===== GET TEST RESULT ===== */
router.get("/result/:attemptId", authMiddleware, requireRole("student"), testController.getResult);

module.exports = router;
