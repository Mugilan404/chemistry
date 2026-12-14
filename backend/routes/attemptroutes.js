const express = require("express");
const router = express.Router();

const attemptcontroller = require("../controllers/attemptcontroller");
const authmiddleware = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");

// Student starts test attempt
router.post(
  "/start",
  authmiddleware,
  requireRole("student"),
  attemptcontroller.startAttempt
);

/* ===== GET MY TEST ATTEMPTS ===== */
router.get(
  "/my-attempts",
  authmiddleware,
  requireRole("student"),
  attemptcontroller.getMyAttempts
);

module.exports = router;
