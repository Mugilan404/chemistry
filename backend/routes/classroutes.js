const express = require("express");
const router = express.Router();
const classController = require("../controllers/classController");
const auth = require("../middlewares/authmiddleware");
const requireRole = require("../middlewares/rolemiddleware");

router.post("/create", auth, requireRole("admin"), classController.createClass);
router.delete("/:id", auth, requireRole("admin"), classController.deleteClass);
//router.get("/", classController.getAllClasses);
router.get("/batch/:batchId", auth, classController.getClassById);
module.exports = router;