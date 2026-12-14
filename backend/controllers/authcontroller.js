const db = require("../config/db");

const {
  hashPassword,
  comparePassword,
  generateToken
} = require("../helpers/authhelper");

exports.register = async (req, res) => {
  const { name, email, password, contact_no, designation } = req.body || {};
  if (
    typeof name !== "string" || name.trim().length < 1 || name.trim().length > 150 ||
    typeof email !== "string" || email.trim().length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
    typeof password !== "string" || password.length < 12 || Buffer.byteLength(password, "utf8") > 72 ||
    typeof contact_no !== "string" || !/^\d{10}$/.test(contact_no) ||
    typeof designation !== "string" || designation.trim().length < 1 || designation.trim().length > 100
  ) {
    return res.status(400).json({ success: false, message: "Invalid registration details" });
  }

  try {
    const password_hash = await hashPassword(password);
    await db.execute(
      `INSERT INTO users
       (name,email,contact_no,designation,password_hash)
       VALUES (?,?,?,?,?)`,
      [name.trim(), email.trim().toLowerCase(), contact_no, designation.trim(), password_hash]
    );

    res.status(201).json({ success: true, message: "Registered successfully" });
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ success: false, message: "Email is already registered" });
    }
    console.error("Registration error:", error);
    res.status(500).json({ success: false, message: "Registration failed" });
  }
};

exports.studentLogin = async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (
      typeof email !== "string" || email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== "string" || password.length < 1 || Buffer.byteLength(password, "utf8") > 72
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid email or password"
      });
    }

    const [rows] = await db.execute(
      "SELECT user_id, name, email, password_hash, role FROM users WHERE email = ? AND role = 'student'",
      [email.trim().toLowerCase()]
    );

    if (rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: "Student account not found"
      });
    }

    const student = rows[0];

    // 3️⃣ Verify password
    const match = await comparePassword(password, student.password_hash);
    if (!match) {
      return res.status(401).json({
        success: false,
        message: "Invalid password"
      });
    }

    // 4️⃣ Generate JWT
    const token = generateToken({ user_id: student.user_id, role: student.role });

    // 5️⃣ Send response
    res.json({
      success: true,
      message: "Login successful",
      token,
      user: {
        user_id: student.user_id,
        name: student.name,
        email: student.email
      }
    });

  } catch (err) {
    console.error("Student Login Error:", err);
    res.status(500).json({
      success: false,
      message: "Server error"
    });
  }
};

exports.adminLogin = async (req, res) => {
  const { email, password } = req.body || {};
  if (
    typeof email !== "string" || email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    typeof password !== "string" || password.length < 1 || Buffer.byteLength(password, "utf8") > 72
  ) {
    return res.status(400).json({ success: false, message: "Invalid email or password" });
  }

  try {
    const [rows] = await db.execute(
      "SELECT user_id, role, password_hash FROM users WHERE email = ? AND role = 'admin'",
      [email.trim().toLowerCase()]
    );

    if (rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: "Admin account not found"
      });
    }

    const admin = rows[0];

    const isMatch = await comparePassword(password, admin.password_hash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid password"
      });
    }

    const token = generateToken({ user_id: admin.user_id, role: admin.role });

    res.json({
      success: true,
      token
    });

  } catch (err) {
    console.error("Admin Login Error:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
};