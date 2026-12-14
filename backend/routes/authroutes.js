const express = require("express");
const router = express.Router();
const authcontroller = require("../controllers/authcontroller");
const { rateLimit } = require("express-rate-limit");

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { success: false, message: "Too many login attempts. Try again later." }
});

router.post("/register", authcontroller.register);
router.post("/student/login", loginLimiter, authcontroller.studentLogin);
router.post("/admin-login", loginLimiter, authcontroller.adminLogin);

module.exports = router;
