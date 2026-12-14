const express = require("express");
const router = express.Router();
const auth = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");

const {
  grantAccess,
  getEnrollDetails,
} = require("../controllers/accesscontroller");
router.post("/grant", auth, requireRole("admin"), grantAccess);
router.get("/enroll/:enrollId", auth, requireRole("admin"), getEnrollDetails);
 // to be implemented
module.exports = router;
