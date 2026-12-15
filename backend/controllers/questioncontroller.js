const path = require("path");
const db = require("../config/db");
const { hasBatchAccess } = require("../helpers/batchaccess");
const { addQuestionImageUrls } = require("../helpers/questionimageurl");
const { GetObjectCommand } = require("@aws-sdk/client-s3");
const { getR2Config, isR2Key, uploadFile, deleteFile } = require("../config/r2");

const optionLabels = ["A", "B", "C", "D"];
const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

function safeFolderPart(value) {
  const safe = String(value)
    .replace(/\s+/g, "_")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  return safe === "." || safe === ".." ? `_${safe.replace(/\./g, "")}` : safe;
}

function isQuestionImageKey(key) {
  return isR2Key(key) && /^(questions|images)\//.test(key);
}

function isQuestionImageMigrationMissing(error) {
  return error.code === "ER_NO_SUCH_TABLE" &&
    (error.message || "").includes("question_image_objects");
}

function validateImageReference(value) {
  if (!value) return null;
  const filename = String(value).trim();
  if (
    !filename || /[\\/]/.test(filename) || path.basename(filename) !== filename || filename.length > 255 ||
    ![".jpg", ".jpeg", ".png", ".webp"].includes(path.extname(filename).toLowerCase())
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

async function resolveImageReferences(connection, testId, questions) {
  const filenames = new Set();
  for (const question of questions) {
    if (question.questionImage) filenames.add(question.questionImage);
    for (const [, , , image] of question.options) {
      if (image) filenames.add(image);
    }
  }
  if (!filenames.size) return;

  const [images] = await connection.execute(
    "SELECT original_name, object_key FROM question_image_objects WHERE test_id = ?",
    [testId]
  );
  const keysByName = new Map(images.map((image) => [image.original_name.toLowerCase(), image.object_key]));
  const resolve = (filename) => {
    const key = keysByName.get(filename.toLowerCase());
    if (!isQuestionImageKey(key)) {
      throw new Error(`Question image ${filename} has not been uploaded for this test`);
    }
    return key;
  };

  for (const question of questions) {
    if (question.questionImage) question.questionImage = resolve(question.questionImage);
    question.options = question.options.map(([label, type, text, image]) => [
      label, type, text, image ? resolve(image) : null
    ]);
  }
}

async function resolveEditedImage(testId, value) {
  if (!value.trim()) return null;
  let objectKey;
  if (value.startsWith("/api/questions/assets/")) {
    const query = value.split("?", 2)[1]?.split("#", 1)[0] || "";
    objectKey = new URLSearchParams(query).get("key");
  } else {
    const filename = validateImageReference(value);
    const [images] = await db.execute(
      "SELECT object_key FROM question_image_objects WHERE test_id = ? AND original_name = ?",
      [testId, filename]
    );
    objectKey = images[0]?.object_key;
  }
  if (!isQuestionImageKey(objectKey)) {
    throw new Error("Question image has not been uploaded for this test");
  }
  const [images] = await db.execute(
    "SELECT image_id FROM question_image_objects WHERE test_id = ? AND object_key = ?",
    [testId, objectKey]
  );
  if (!images.length) throw new Error("Question image does not belong to this test");
  return objectKey;
}

exports.uploadQuestionsCSV = async (req, res) => {
  if (!Array.isArray(req.body?.questions) || !/^\d+$/.test(req.params.test_id)) {
    return res.status(400).json({ success: false, message: "A valid test ID and questions array are required" });
  }

  const connection = await db.getConnection();
  let transactionStarted = false;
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

    await resolveImageReferences(connection, req.params.test_id, prepared);
    await connection.beginTransaction();
    transactionStarted = true;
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
    transactionStarted = false;
    res.status(201).json({ success: true, message: "Questions uploaded successfully" });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    if (isQuestionImageMigrationMissing(error)) {
      return res.status(503).json({
        success: false,
        message: "Question image storage migration is missing. Apply 20261215_r2_question_images.sql."
      });
    }
    if (
      error.message.startsWith("Each row") ||
      error.message.startsWith("Invalid option") ||
      error.message.startsWith("Question image fields") ||
      error.message.startsWith("Question image ")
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

    const questions = addQuestionImageUrls(await loadQuestions(testId), testId);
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
  const uploadedKeys = [];
  try {
    const { batch_id, test_id } = req.body;
    if (!/^\d+$/.test(String(batch_id || "")) || !/^\d+$/.test(String(test_id || ""))) {
      return res.status(400).json({ success: false, message: "Valid batch_id and test_id are required" });
    }
    if (!req.files?.length) {
      return res.status(400).json({ success: false, message: "No images uploaded" });
    }
    if (req.files.some((file) => !isValidImage(file.buffer, file.mimetype))) {
      return res.status(400).json({ success: false, message: "Only valid JPEG, PNG, or WebP images are allowed" });
    }

    const [tests] = await db.execute(
      `SELECT t.test_id, t.test_name, b.batch_name
       FROM tests t JOIN batch b ON b.batch_id = t.batch_id
       WHERE t.test_id = ? AND t.batch_id = ?`,
      [test_id, batch_id]
    );
    if (!tests.length) return res.status(404).json({ success: false, message: "Batch or test not found" });

    const files = req.files.map((file) => {
      const filename = path.basename(file.originalname);
      if (!filename || /[\\/]/.test(filename) || filename !== file.originalname || path.extname(filename).toLowerCase() !== {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp"
      }[file.mimetype]) {
        throw new Error("Image filenames must have a matching safe extension");
      }
      return { file, filename };
    });

    const filenames = files.map(({ filename }) => filename);
    if (new Set(filenames).size !== filenames.length) {
      return res.status(400).json({ success: false, message: "Image filenames must be unique within an upload" });
    }
    const placeholders = filenames.map(() => "?").join(", ");
    const [existingImages] = await db.execute(
      `SELECT original_name, object_key FROM question_image_objects
       WHERE test_id = ? AND original_name IN (${placeholders})`,
      [test_id, ...filenames]
    );
    const existingByName = new Map(existingImages.map((image) => [
      image.original_name.toLowerCase(), image.object_key
    ]));
    const uploadedImages = [];
    const newImages = [];
    const folderPath = `${safeFolderPart(tests[0].batch_name)}/${safeFolderPart(tests[0].test_name)}`;
    for (const { file, filename } of files) {
      const existingKey = existingByName.get(filename.toLowerCase());
      if (existingKey) {
        if (!isQuestionImageKey(existingKey)) {
          throw new Error(`Existing question image mapping is invalid for ${filename}`);
        }
        uploadedImages.push({ original_name: filename, object_key: existingKey });
        continue;
      }
      const uploaded = await uploadFile(file.buffer, file.mimetype, "questions", filename, folderPath);
      uploadedKeys.push(uploaded.key);
      const image = { original_name: filename, object_key: uploaded.key };
      uploadedImages.push(image);
      newImages.push(image);
    }

    if (newImages.length) {
      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();
        for (const image of newImages) {
          await connection.execute(
            "INSERT INTO question_image_objects (test_id, original_name, object_key) VALUES (?, ?, ?)",
            [test_id, image.original_name, image.object_key]
          );
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }

    return res.json({
      success: true,
      message: "Images uploaded successfully",
      images: uploadedImages.map((image) => ({
        original: image.original_name,
        stored_path: image.original_name
      }))
    });
  } catch (error) {
    console.error("Question image upload error:", error);
    for (const key of uploadedKeys) {
      try {
        await deleteFile(key);
      } catch (cleanupError) {
        console.error("Question image cleanup error:", cleanupError);
      }
    }
    if (isQuestionImageMigrationMissing(error)) {
      return res.status(503).json({
        success: false,
        message: "Question image storage migration is missing. Apply 20261215_r2_question_images.sql."
      });
    }
    if (error.message.startsWith("Image filenames")) {
      return res.status(400).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: "Failed to upload images" });
  }
};

async function serveQuestionAsset(req, res, testId, objectKey) {
  const [tests] = await db.execute(
    `SELECT b.batch_id
     FROM question_image_objects qio
     JOIN tests t ON t.test_id = qio.test_id
     JOIN batch b ON b.batch_id = t.batch_id
     WHERE qio.test_id = ? AND qio.object_key = ? AND b.status = 'published'`,
    [testId, objectKey]
  );
  if (!tests.length) return res.status(404).json({ success: false, message: "Question image not found" });
  if (!(await hasBatchAccess(req.user, tests[0].batch_id))) {
    return res.status(403).json({ success: false, message: "Successful batch access is required" });
  }

  try {
    const { client, bucket } = getR2Config();
    const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey }));
    const contentTypes = {
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".png": "image/png",
      ".webp": "image/webp"
    };
    res.set({
      "Content-Type": contentTypes[path.extname(objectKey).toLowerCase()],
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    });
    result.Body.on("error", (error) => {
      console.error("Question image stream error:", error);
      if (!res.headersSent) res.status(500).end();
      else res.destroy(error);
    });
    return result.Body.pipe(res);
  } catch (error) {
    if (error.name === "NoSuchKey" || error.name === "NotFound" || error.$metadata?.httpStatusCode === 404) {
      return res.status(404).json({ success: false, message: "Question image not found" });
    }
    throw error;
  }
}

exports.getQuestionAsset = async (req, res) => {
  try {
    const { testId, filename } = req.params;
    if (!/^\d+$/.test(testId) || /[\\/]/.test(filename) || path.basename(filename) !== filename) {
      return res.status(400).json({ success: false, message: "Invalid asset request" });
    }
    if (![".jpg", ".jpeg", ".png", ".webp"].includes(path.extname(filename).toLowerCase())) {
      return res.status(404).json({ success: false, message: "Question image not found" });
    }
    const [images] = await db.execute(
      "SELECT object_key FROM question_image_objects WHERE test_id = ? AND original_name = ?",
      [testId, filename]
    );
    if (!images.length) return res.status(404).json({ success: false, message: "Question image not found" });
    return await serveQuestionAsset(req, res, testId, images[0].object_key);
  } catch (error) {
    console.error("Question asset error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch question image" });
  }
};

exports.getQuestionAssetByKey = async (req, res) => {
  const { testId } = req.params;
  const objectKey = req.query.key;
  if (!/^\d+$/.test(testId) || typeof objectKey !== "string" ||
      !isQuestionImageKey(objectKey) ||
      ![".jpg", ".jpeg", ".png", ".webp"].includes(path.extname(objectKey).toLowerCase())) {
    return res.status(400).json({ success: false, message: "Invalid asset request" });
  }
  try {
    return await serveQuestionAsset(req, res, testId, objectKey);
  } catch (error) {
    console.error("Question asset error:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch question image" });
  }
};

exports.getAdminQuestions = async (req, res) => {
  try {
    const { testId } = req.params;
    if (!/^\d+$/.test(testId)) return res.status(400).json({ success: false, message: "Invalid test ID" });
    const [tests] = await db.execute("SELECT test_id FROM tests WHERE test_id = ?", [testId]);
    if (!tests.length) return res.status(404).json({ success: false, message: "Test not found" });
    res.json({
      success: true,
      questions: addQuestionImageUrls(await loadQuestions(testId), testId)
    });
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
      const value = field === "correct_answer"
        ? new_value.toUpperCase()
        : field === "question_image"
          ? await resolveEditedImage(test_id, new_value)
          : new_value;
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
      const value = optionMatch[2] === "image"
        ? await resolveEditedImage(test_id, new_value)
        : new_value;
      await db.execute(
        `INSERT INTO options (question_id, option_label, ${column})
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE ${column} = VALUES(${column})`,
        [question_id, label, value]
      );
    } else {
      return res.status(400).json({ success: false, message: "Invalid field selected" });
    }

    res.json({ success: true, message: "Question updated successfully" });
  } catch (error) {
    console.error("Question update error:", error);
    if (error.message.startsWith("Question image ")) {
      return res.status(400).json({ success: false, message: error.message });
    }
    res.status(500).json({ success: false, message: "Failed to update question" });
  }
};
