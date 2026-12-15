const multer = require("multer");
const path = require("path");

const imageExtensions = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"]
};

const fileFilter = (req, file, callback) => {
  const allowed = imageExtensions[file.mimetype];
  if (allowed && allowed.includes(path.extname(file.originalname).toLowerCase())) {
    return callback(null, true);
  }
  return callback(new Error("Only JPEG, PNG, or WebP images are allowed"), false);
};

module.exports = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 4, fieldSize: 1024, parts: 5 }
});
