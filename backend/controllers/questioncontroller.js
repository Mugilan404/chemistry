const fs = require("fs");
const path = require("path");
const db = require("../config/db");
const { hasBatchAccess } = require("../helpers/batchaccess");

const optionLabels = ["A", "B", "C", "D"];
const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function safeFolderPart(value) {
  const safe = value
    .replace(/\s+/g, "_")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  return safe === "." || safe === ".." ? `_${safe.replace(/\./g, "")}` : safe;
}

function validateImageReference(value) {
  if (!value) return null;
  const filename = String(value).trim();
  if (
    !filename || /[\\/]/.test(filename) || path.basename(filename) !== filename || filename.length > 255 ||
    ![".jpg", ".jpeg", ".png", ".gif", ".webp"].includes(path.extname(filename).toLowerCase())
  ) {
    throw new Error("Question image fields must contain filenames only");
  }
  return filename;
}

function isValidImage(buffer, mimeType) {
  if (!allowedImageTypes.has(mimeType)) return false;
  if (mimeType === "image/png") {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (mimeType === "image/jpeg") {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === "image/gif") {
    const signature = buffer.subarray(0, 6).toString("ascii");
    return signature === "GIF87a" || signature === "GIF89a";
  }
  return buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP";
}

function flattenQuestionRows(rows) {
  const questions = new Map();
  for (const row of rows) {
    let question = questions.get(row.question_id);
    if (!question) {
      question = {
        question_id: row.question_id,
        question_type: row.question_type,
        question_text: row.question_text,
        question_image: row.question_image,
        reference_text: row.reference_text,
        reference_video_url: row.reference_video_url
      };
      questions.set(row.question_id, question);
    }

    if (row.option_label) {
      const key = row.option_label.toLowerCase();
      question[`option_${key}_type`] = row.option_type;
      question[`option_${key}_text`] = row.option_text;
      question[`option_${key}_image`] = row.option_image;
    }
  }
  return [...questions.values()];
}

async function loadQuestions(testId) {
  const [rows] = await db.execute(
    `SELECT q.question_id, q.question_type, q.question_text, q.question_image,
            q.reference_text, q.reference_video_url,
            o.option_label, o.option_type, o.option_text, o.option_image
     FROM questions q
     LEFT JOIN options o ON o.question_id = q.question_id
     WHERE q.test_id = ?
     ORDER BY q.question_id, o.option_label`,
    [testId]
  );
  return flattenQuestionRows(rows);
}

exports.uploadQuestionsCSV = async (req, res) => {
  if (!Array.isArray(req.body?.questions) || !/^\d+$/.test(req.params.test_id)) {
    return res.status(400).json({ success: false, message: "A valid test ID and questions array are required" });
  }

  const connection = await db.getConnection();
  try {
    const [tests] = await connection.execute(
      "SELECT test_id FROM tests WHERE test_id = ?",
      [req.params.test_id]
    );
    if (!tests.length) {
      return res.status(404).json({ success: false, message: "Test not found" });
    }

    const rows = req.body.questions;

    if (!rows.length || rows.length > 1000) {
      return res.status(400).json({ success: false, message: "Questions array must contain between 1 and 1000 questions" });
    }

    const prepared = rows.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        throw new Error("Each row needs a valid question_type and correct_answer");
      }
      const answer = String(row.correct_answer || "").trim().toUpperCase();
      const questionType = String(row.question_type || "text").trim().toLowerCase();
      if (
        !optionLabels.includes(answer) || !["text", "image"].includes(questionType) ||
        (row.question_text != null && typeof row.question_text !== "string") ||
        (row.question_text && row.question_text.length > 10000) ||
        (row.reference_text != null && typeof row.reference_text !== "string") ||
        (row.reference_video_url != null && typeof row.reference_video_url !== "string") ||
        (row.reference_video_url && row.reference_video_url.length > 255)
      ) {
        throw new Error("Each row needs a valid question_type and correct_answer");
      }

      const options = optionLabels.map((label) => {
        const key = label.toLowerCase();
        const type = String(row[`option_${key}_type`] || "text").trim().toLowerCase();
        const text = row[`option_${key}_text`];
        if (
          !["text", "image"].includes(type) ||
          (text != null && typeof text !== "string") ||
          (text && text.length > 10000)
        ) throw new Error(`Invalid option ${label} type or text`);
        return [
          label,
          type,
          text || null,
          validateImageReference(row[`option_${key}_image`])
        ];
      });

      return {
        questionType,
        questionText: row.question_text || null,
        questionImage: validateImageReference(row.question_image),
        answer,
        referenceText: row.reference_text || null,
        referenceVideoUrl: row.reference_video_url || null,
        options
      };
    });

    await connection.beginTransaction();
    for (const question of prepared) {
      const [result] = await connection.execute(
        `INSERT INTO questions
         (test_id, question_type, question_text, question_image, correct_answer, reference_text, reference_video_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          req.params.test_id, question.questionType, question.questionText, question.questionImage,
          question.answer, question.referenceText, question.referenceVideoUrl
        ]
      );
      for (const option of question.options) {
        await connection.execute(
          `INSERT INTO options (question_id, option_label, option_type, option_text, option_image)
           VALUES (?, ?, ?, ?, ?)`,
          [result.insertId, ...option]
        );
      }
    }
    await connection.execute(
      "UPDATE tests SET total_questions = ? WHERE test_id = ?",
      [prepared.length, req.params.test_id]
    );
    await connection.commit();
    res.status(201).json({ success: true, message: "Questions uploaded successfully" });
  } catch (error) {
    await connection.rollback();
    if (
      error.message.startsWith("Each row") ||
      error.message.startsWith("Invalid option") ||
      error.message.startsWith("Question image fields")
    ) {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error("Question CSV upload error:", error);
    res.status(500).json({ success: false, message: "Failed to upload questions" });
  } finally {
    connection.release();
  }
};

exports.getQuestionsByTest = async (req, res) => {
  try {
    const { testId } = req.params;
    if (!/^\d+$/.test(testId)) {
      return res.status(400).json({ success: false, message: "Invalid test ID" });
    }
    const [tests] = await db.execute(
      `SELECT t.test_time, t.test_name, b.batch_id, b.batch_name
       FROM tests t JOIN batch b ON b.batch_id = t.batch_id
       WHERE t.test_id = ? AND b.status = 'published'`,
      [testId]
    );
    if (!tests.length) return res.status(404).json({ success: false, message: "Test not found" });
    if (!(await hasBatchAccess(req.user, tests[0].batch_id))) {
      return res.status(403).json({ success: false, message: "Successful batch access is required" });
    }

    const questions = await loadQuestions(testId);
    res.json({
      success: true,
      test_time: tests[0].test_time,
      test_name: tests[0].test_name,
      batch_name: tests[0].batch_name,
      total_questions: questions.length,
      questions
    });
  } catch (error) {
    console.error("Fetch questions error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch questions" });
  }
};

exports.uploadQuestionImages = async (req, res) => {
  try {
    const { batch_id, test_id } = req.body;
    if (!/^\d+$/.test(String(batch_id || "")) || !/^\d+$/.test(String(test_id || ""))) {
      return res.status(400).json({ success: false, message: "Valid batch_id and test_id are required" });
    }
    if (!req.files?.length) {
      return res.status(400).json({ success: false, message: "No images uploaded" });
    }
    if (req.files.some((file) => !isValidImage(file.buffer, file.mimetype))) {
      return res.status(400).json({ success: false, message: "Only valid JPEG, PNG, GIF, or WebP images are allowed" });
    }

    const [tests] = await db.execute(
      `SELECT t.test_name, b.batch_name
       FROM tests t JOIN batch b ON b.batch_id = t.batch_id
       WHERE t.test_id = ? AND b.batch_id = ?`,
      [test_id, batch_id]
    );
    if (!tests.length) return res.status(404).json({ success: false, message: "Batch or test not found" });

    const directory = path.join(
      __dirname, "../uploads/questions",
      safeFolderPart(tests[0].batch_name), safeFolderPart(tests[0].test_name)
    );
    fs.mkdirSync(directory, { recursive: true });

    const images = [];
    for (const file of req.files) {
      const filename = path.basename(file.originalname);
      if (!filename || /[\\/]/.test(filename) || filename !== file.originalname || path.extname(filename).toLowerCase() !== {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/gif": ".gif",
        "image/webp": ".webp"
      }[file.mimetype]) {
        return res.status(400).json({ success: false, message: "Image filenames must have a matching safe extension" });
      }
      try {
        fs.writeFileSync(path.join(directory, filename), file.buffer, { flag: "wx" });
      } catch (error) {
        if (error.code === "EEXIST") {
          return res.status(409).json({ success: false, message: `Image ${filename} already exists` });
        }
        throw error;
      }
      images.push({ original: filename, stored_path: filename });
    }
    res.json({ success: true, message: "Images uploaded successfully", images });
  } catch (error) {
    console.error("Question image upload error:", error);
    res.status(500).json({ success: false, message: "Failed to upload images" });
  }
};

exports.getQuestionAsset = async (req, res) => {
  try {
    const { testId, filename } = req.params;
    if (!/^\d+$/.test(testId) || /[\\/]/.test(filename) || path.basename(filename) !== filename) {
      return res.status(400).json({ success: false, message: "Invalid asset request" });
    }
    if (![".jpg", ".jpeg", ".png", ".gif", ".webp"].includes(path.extname(filename).toLowerCase())) {
      return res.status(404).json({ success: false, message: "Question image not found" });
    }
    const [tests] = await db.execute(
      `SELECT t.test_name, b.batch_name, b.batch_id
       FROM tests t JOIN batch b ON b.batch_id = t.batch_id
       WHERE t.test_id = ? AND b.status = 'published'`,
      [testId]
    );
    if (!tests.length) return res.status(404).json({ success: false, message: "Test not found" });
    if (!(await hasBatchAccess(req.user, tests[0].batch_id))) {
      return res.status(403).json({ success: false, message: "Successful batch access is required" });
    }
    const assetPath = path.join(
      __dirname, "../uploads/questions",
      safeFolderPart(tests[0].batch_name), safeFolderPart(tests[0].test_name), filename
    );
    res.set("Cache-Control", "private, no-store");
    res.sendFile(assetPath, (error) => {
      if (error && !res.headersSent) res.status(error.statusCode || 404).end();
    });
  } catch (error) {
    console.error("Question asset error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch question image" });
  }
};

exports.getAdminQuestions = async (req, res) => {
  try {
    const { testId } = req.params;
    if (!/^\d+$/.test(testId)) return res.status(400).json({ success: false, message: "Invalid test ID" });
    const [tests] = await db.execute("SELECT test_id FROM tests WHERE test_id = ?", [testId]);
    if (!tests.length) return res.status(404).json({ success: false, message: "Test not found" });
    res.json({ success: true, questions: await loadQuestions(testId) });
  } catch (error) {
    console.error("Admin question fetch error:", error);
    res.status(500).json({ success: false, message: "Failed to fetch questions" });
  }
};

exports.editTestQuestion = async (req, res) => {
  try {
    const { test_id, question_id, field, new_value } = req.body || {};
    if (
      !/^\d+$/.test(String(test_id || "")) ||
      !/^\d+$/.test(String(question_id || "")) ||
      typeof field !== "string" ||
      typeof new_value !== "string" || new_value.length > 10000
    ) {
      return res.status(400).json({ success: false, message: "Invalid question update" });
    }

    const questionFields = new Set(["question_type", "question_text", "question_image", "correct_answer", "reference_text"]);
    const optionMatch = /^option_([a-d])_(type|text|image)$/.exec(field);
    if (questionFields.has(field)) {
      if (field === "question_type" && !["text", "image"].includes(new_value)) {
        return res.status(400).json({ success: false, message: "Invalid question type" });
      }
      if (field === "correct_answer" && !optionLabels.includes(new_value.toUpperCase())) {
        return res.status(400).json({ success: false, message: "Invalid correct answer" });
      }
      const value = field === "correct_answer" ? new_value.toUpperCase() : new_value;
      const [result] = await db.execute(
        `UPDATE questions SET ${field} = ? WHERE question_id = ? AND test_id = ?`,
        [value, question_id, test_id]
      );
      if (!result.affectedRows) return res.status(404).json({ success: false, message: "Question not found" });
    } else if (optionMatch) {
      const label = optionMatch[1].toUpperCase();
      const column = { type: "option_type", text: "option_text", image: "option_image" }[optionMatch[2]];
      if (column === "option_type" && !["text", "image"].includes(new_value)) {
        return res.status(400).json({ success: false, message: "Invalid option type" });
      }
      const [questions] = await db.execute(
        "SELECT question_id FROM questions WHERE question_id = ? AND test_id = ?",
        [question_id, test_id]
      );
      if (!questions.length) return res.status(404).json({ success: false, message: "Question not found" });
      await db.execute(
        `INSERT INTO options (question_id, option_label, ${column})
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE ${column} = VALUES(${column})`,
        [question_id, label, new_value]
      );
    } else {
      return res.status(400).json({ success: false, message: "Invalid field selected" });
    }

    res.json({ success: true, message: "Question updated successfully" });
  } catch (error) {
    console.error("Question update error:", error);
    res.status(500).json({ success: false, message: "Failed to update question" });
  }
};
