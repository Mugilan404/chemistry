const express = require("express");
const router = express.Router();

const batchController = require("../controllers/batchcontroller");
const authMiddleware = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");

/* CREATE */
router.post("/create", authMiddleware, requireRole("admin"), batchController.createBatch);

/* ALL */
router.get("/", authMiddleware, batchController.getBatches);

/* MATERIAL BATCHES */
router.get("/materials", batchController.getMaterialBatches);

/* TEST BATCHES */
router.get("/tests", batchController.getTestBatches);

/* CLASS BATCHES */
router.get("/classes", batchController.getClassBatches);

/* USER BATCHES */
router.get("/my-batches", authMiddleware, batchController.getMyBatches);

/* User accessible batches */
router.get(
  "/user-batches/:email", // optional but recommended
  authMiddleware,
  requireRole("admin"),
  batchController.getUserAccessibleBatches
);
router.delete("/revoke", authMiddleware, requireRole("admin"), batchController.RevokeAccess);
module.exports = router;
