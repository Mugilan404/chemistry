const express = require("express");
const router = express.Router();
const upload = require("../middlewares/paymentupload");
const auth = require("../middlewares/authmiddleware");
const controller = require("../controllers/enrollcontroller");
const requireRole = require("../middlewares/rolemiddleware");

router.get("/batch/:batchId", auth, requireRole("student"), controller.getBatchById);
router.get("/my-status", auth, requireRole("student"), controller.getMyEnrollmentStatuses);

router.get(
  "/admin/fetchenroll",
  auth,
  requireRole("admin"),
  controller.getEnroll
);
router.get(
  "/admin/requests",
  auth,
  requireRole("admin"),
  controller.getEnrollRequests
);
// Admin – fetch enroll details
router.get("/:enrollId", auth, requireRole("admin"), controller.getEnrollDetails);
router.get("/payment/:enrollId", auth, requireRole("admin"), controller.getPaymentProof);
/* ===== ADMIN UPDATE STATUS ===== */
router.post(
  "/admin/update-status",
  auth,
  requireRole("admin"),
  controller.updateEnrollStatus
);
router.post(
  "/submit",
  auth,
  requireRole("student"),
  upload.single("payment"),
  controller.submitEnrollment
);
module.exports = router;
