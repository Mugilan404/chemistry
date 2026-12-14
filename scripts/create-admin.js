const readline = require("readline");
const db = require("../backend/config/db");
const { hashPassword } = require("../backend/helpers/authhelper");

const prompt = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const ask = (label) => new Promise((resolve) => prompt.question(label, resolve));

function askHidden(label) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
      reject(new Error("Run this script from an interactive terminal to enter the password safely"));
      return;
    }

    process.stdout.write(label);
    let value = "";
    const onData = (chunk) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003") {
          process.stdin.setRawMode(false);
          process.stdin.removeListener("data", onData);
          reject(new Error("Password entry cancelled"));
          return;
        }
        if (character === "\r" || character === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.removeListener("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
        } else {
          value += character;
        }
      }
    };

    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", onData);
  });
}

async function createAdmin() {
  let connection;
  let transactionStarted = false;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS admin_setup (
        setup_id TINYINT PRIMARY KEY,
        completed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
    connection = await db.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    const [setupRows] = await connection.execute(
      "SELECT setup_id FROM admin_setup WHERE setup_id = 1 FOR UPDATE"
    );
    if (setupRows.length) throw new Error("Admin setup has already been completed");

    const [existingAdmins] = await connection.execute(
      "SELECT user_id, email FROM users WHERE role = 'admin' FOR UPDATE"
    );
    if (existingAdmins.length > 1 ||
        (existingAdmins.length === 1 && existingAdmins[0].email !== "admin@eca.com")) {
      throw new Error("An admin account other than the legacy seed exists; refusing to replace it");
    }

    const name = (await ask("Admin name: ")).trim();
    const email = (await ask("Admin email: ")).trim().toLowerCase();
    const contact = (await ask("Contact number (10 digits): ")).trim();
    const password = await askHidden("Strong password (hidden): ");
    const confirmed = await askHidden("Confirm password (hidden): ");

    if (!name || name.length > 150) throw new Error("Name must contain 1-150 characters");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
      throw new Error("Enter a valid email address");
    }
    if (!/^\d{10}$/.test(contact)) throw new Error("Contact number must contain 10 digits");
    if (
      password.length < 14 || Buffer.byteLength(password, "utf8") > 72 ||
      !/[a-z]/.test(password) || !/[A-Z]/.test(password) ||
      !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)
    ) {
      throw new Error("Password must be 14-72 characters and include lower/uppercase, a number, and a symbol");
    }
    if (password !== confirmed) throw new Error("Passwords do not match");

    const passwordHash = await hashPassword(password);
    if (existingAdmins.length) {
      await connection.execute(
        `UPDATE users
         SET name = ?, email = ?, contact_no = ?, designation = 'Administrator', password_hash = ?
         WHERE user_id = ?`,
        [name, email, contact, passwordHash, existingAdmins[0].user_id]
      );
    } else {
      await connection.execute(
        `INSERT INTO users (name, email, contact_no, designation, password_hash, role)
         VALUES (?, ?, ?, 'Administrator', ?, 'admin')`,
        [name, email, contact, passwordHash]
      );
    }
    await connection.execute("INSERT INTO admin_setup (setup_id) VALUES (1)");
    await connection.commit();
    transactionStarted = false;
    console.log("Admin setup completed; this script will refuse subsequent runs.");
  } catch (error) {
    if (connection && transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("Admin setup rollback failed:", rollbackError.message);
      }
    }
    throw error;
  } finally {
    prompt.close();
    if (connection) connection.release();
    await db.end();
  }
}

createAdmin().catch((error) => {
  console.error("Admin account creation failed:", error.message);
  process.exitCode = 1;
});
