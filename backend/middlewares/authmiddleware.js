const { verifyToken } = require("../helpers/authhelper");

module.exports = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Bearer token required" });
  }

  try {
    const token = authHeader.slice(7).trim();
    if (!token) return res.status(401).json({ message: "Bearer token required" });
    const user = verifyToken(token);
    if (!Number.isInteger(user.user_id) || !["admin", "student"].includes(user.role)) {
      return res.status(401).json({ message: "Invalid token" });
    }
    req.user = user;
    next();
  } catch (error) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};
