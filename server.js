/**
 * ==========================================
 *  Elumalai's Chemistry Academy - Server
 * ==========================================
 */

const express = require("express");
const path = require("path");
const cors = require("cors");
const helmet = require("helmet");
const multer = require("multer");
require("dotenv").config();

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error("JWT_SECRET must be configured with at least 32 characters");
}

const app = express();
const connectSources = new Set(["'self'"]);
if (process.env.R2_ACCOUNT_ID) {
  connectSources.add(`https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`);
}
if (process.env.R2_PUBLIC_URL) {
  try {
    connectSources.add(new URL(process.env.R2_PUBLIC_URL).origin);
  } catch {
    throw new Error("R2_PUBLIC_URL must be a valid absolute URL");
  }
}
const allowedOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

/* =====================================================
   GLOBAL MIDDLEWARES
===================================================== */
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      "default-src": ["'self'"],
      "script-src": ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net"],
      "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      "img-src": ["'self'", "data:", "blob:", "https:"],
      "font-src": ["'self'", "https://fonts.gstatic.com", "data:"],
      "frame-src": ["'self'", "blob:"],
      "connect-src": [...connectSources],
      "worker-src": ["'self'", "blob:", "https://cdnjs.cloudflare.com"],
      "frame-ancestors": ["'none'"]
    }
  }
}));
app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || allowedOrigins.includes(origin));
  },
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: false
}));
app.use(express.json({ limit: "6mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

/* =====================================================
   STATIC FILE SERVING
===================================================== */

/* ---- React application assets and legacy public images ---- */
const FRONTEND_PATH = path.join(__dirname, "front");
const REACT_BUILD_PATH = path.join(FRONTEND_PATH, "dist");
app.use("/img", express.static(path.join(FRONTEND_PATH, "img"), { index: false }));
app.use(express.static(REACT_BUILD_PATH, { index: false }));

/* =====================================================
   API ROUTES
===================================================== */
app.use("/api/auth", require("./backend/routes/authroutes"));
app.use("/api/users", require("./backend/routes/userroutes"));
app.use("/api/batch", require("./backend/routes/batchroutes"));
app.use("/api/access", require("./backend/routes/accessroutes"));
console.log("✅ batch routes loaded");
app.use("/api/materials", require("./backend/routes/materialroutes"));
app.use("/api/tests", require("./backend/routes/testroutes"));
app.use("/api/questions", require("./backend/routes/questionroutes"));
app.use("/api/attempts", require("./backend/routes/attemptroutes"));
app.use("/api/enroll", require("./backend/routes/enrollroutes"));
console.log("✅ enroll routes loaded");
const notificationRoutes = require("./backend/routes/notificationroutes");
app.use("/api/notifications", notificationRoutes);
console.log("✅ notification routes loaded");
app.use("/api/classes", require("./backend/routes/classroutes"));
console.log("✅ class routes loaded");

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof SyntaxError && Object.prototype.hasOwnProperty.call(error, "body")) {
    return res.status(400).json({ success: false, message: "Invalid request body" });
  }
  if (error instanceof multer.MulterError) {
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "The uploaded file exceeds this upload's size limit"
      : "Upload rejected because the multipart form exceeded its field, part, or file-count limits";
    return res.status(status).json({ success: false, message });
  }
  if (error.message?.includes("allowed")) {
    return res.status(400).json({ success: false, message: error.message });
  }
  console.error("Request error:", error);
  return res.status(500).json({ success: false, message: "Request failed" });
});

/* =====================================================
   SPA / 404 FALLBACK
===================================================== */
app.use((req, res) => {
  const indexPath = path.join(REACT_BUILD_PATH, "index.html");
  const legacyRoutes = new Set([
    "/", "/index.html", "/home.html", "/student-login.html", "/login.html",
    "/admin-login.html", "/register.html", "/user_dashboard.html", "/admin_dashboard.html",
    "/study_materials.html", "/online_test.html", "/online_class.html", "/materials.html",
    "/study_materials_view.html", "/materials_view.html", "/testlist.html", "/test_ui.html",
    "/results.html", "/classdetails.html", "/enroll.html", "/create-batch.html",
    "/create_class.html", "/upload_material.html", "/create_test.html",
    "/create_notification.html", "/create_popup.html", "/image_upload.html",
    "/view_requests.html", "/status_updation.html", "/delete_notification.html",
    "/grant_access.html", "/revoke_access.html", "/delete_class.html", "/edit_test.html",
    "/notifications.html"
  ]);
  const route = req.path.toLowerCase();
  const isAppRoute = (req.method === "GET" || req.method === "HEAD") && legacyRoutes.has(route);
  res.status(isAppRoute ? 200 : 404).sendFile(indexPath, (error) => {
    if (error && !res.headersSent) {
      res.status(503).send("React frontend is not built. Run npm run build.");
    }
  });
});

/* =====================================================
   SERVER START
===================================================== */
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`✅ Server running at http://localhost:${PORT}`);
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ message: err.message });
});