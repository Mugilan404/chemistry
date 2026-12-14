const express = require("express");
const router = express.Router();
const notificationController = require("../controllers/notificationcontroller");
const uploadPopup = require("../middlewares/uploadPopup");
const auth = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");
// Admin can post notification
router.post("/", auth, requireRole("admin"), notificationController.createNotification);
// Admin can create popup
router.post("/create-popup", auth, requireRole("admin"), uploadPopup.single("image"), notificationController.createPopup);
// Public fetch notifications
router.get("/", notificationController.getNotifications);
router.get("/top3", notificationController.getTop3Notifications);
router.get("/top10", notificationController.getTop10Notifications);
router.get("/get-popup", notificationController.getPopup);
router.get("/:id", notificationController.getAllNotifications);
router.delete("/:id", auth, requireRole("admin"), notificationController.deleteNotification);
module.exports = router;
