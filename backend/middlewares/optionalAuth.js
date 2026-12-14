const { verifyToken } = require("../helpers/authhelper");

module.exports = (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    req.user = null;
    return next();
  }

  try {
    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Invalid authorization header" });
    }
    req.user = verifyToken(authHeader.slice(7).trim());
  } catch (error) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  next();
};
