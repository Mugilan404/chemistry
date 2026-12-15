require("dotenv").config();

const fs = require("fs");
const path = require("path");
const { DeleteObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const db = require("../backend/config/db");
const { deleteFile, getR2Config, isR2Key, uploadFile } = require("../backend/config/r2");

const applyChanges = process.argv.includes("--apply");
if (applyChanges && process.argv.includes("--dry-run")) {
  throw new Error("Choose either --apply or --dry-run, not both");
}
const repositoryRoot = path.resolve(__dirname, "..");
const uploadRoots = [
  path.join(repositoryRoot, "uploads"),
  path.join(repositoryRoot, "backend", "uploads")
];
const mimeTypes = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp"
};

function log(action, details) {
  console.log(`[${applyChanges ? "apply" : "dry-run"}] ${action}: ${details}`);
}

function safeFolderPart(value) {
  const safe = String(value).replace(/\s+/g, "_").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  return safe === "." || safe === ".." ? `_${safe.replace(/\./g, "")}` : safe;
}

async function findFiles(directory) {
  let entries;
  try {
    entries = await fs.promises.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await findFiles(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

function indexFiles(files) {
  const byName = new Map();
  const byRelativePath = new Map();
  for (const file of files) {
    const basename = path.basename(file).toLowerCase();
    if (!byName.has(basename)) byName.set(basename, []);
    byName.get(basename).push(file);
    for (const root of uploadRoots) {
      if (file.startsWith(`${root}${path.sep}`)) {
        byRelativePath.set(path.relative(root, file).toLowerCase(), file);
      }
    }
  }
  return { byName, byRelativePath };
}

function localFileFor(value, fileIndex) {
  if (typeof value !== "string" || !value.trim()) return null;
  const candidates = fileIndex.byName.get(path.basename(value).toLowerCase()) || [];
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    log("skip ambiguous local file", value);
    return null;
  }
  return null;
}

async function uploadLocalFile(filePath, folder, subfolder = "") {
  const extension = path.extname(filePath).toLowerCase();
  const mimetype = mimeTypes[extension];
  if (!mimetype || (folder === "materials" && mimetype !== "application/pdf") ||
      (folder !== "materials" && mimetype === "application/pdf")) {
    log("skip unsupported file", filePath);
    return null;
  }
  const prefix = [folder, subfolder].filter(Boolean).join("/");
  if (!applyChanges) return `DRY_RUN:${prefix}/${path.basename(filePath)}`;
  const buffer = await fs.promises.readFile(filePath);
  const uploaded = await uploadFile(buffer, mimetype, folder, path.basename(filePath), subfolder);
  return uploaded.key;
}

async function migrateMaterials(fileIndex) {
  const [rows] = await db.execute(
    "SELECT material_id, material_path, material_key FROM Materials WHERE material_key IS NULL"
  );
  for (const row of rows) {
    const localPath = localFileFor(row.material_path, fileIndex);
    if (!localPath) {
      log("missing material", `${row.material_id} (${row.material_path})`);
      continue;
    }
    const key = await uploadLocalFile(localPath, "materials");
    if (!key) continue;
    if (applyChanges) {
      try {
        await db.execute(
          "UPDATE Materials SET material_key = ?, material_path = NULL WHERE material_id = ? AND material_key IS NULL",
          [key, row.material_id]
        );
      } catch (error) {
        await deleteFile(key).catch((cleanupError) => console.error("R2 cleanup failed:", cleanupError));
        throw error;
      }
    }
    log("material migrated", `${row.material_id} -> ${key}`);
  }
}

async function migratePopups(fileIndex) {
  const [rows] = await db.execute("SELECT popup_id, img_path FROM popup");
  for (const row of rows) {
    if (isR2Key(row.img_path) && row.img_path.startsWith("popups/")) {
      if (!applyChanges) {
        log("popup bucket check required", `${row.popup_id} (${row.img_path})`);
        continue;
      }
      const { client, bucket, publicBucket } = getR2Config();
      if (!publicBucket || publicBucket === bucket) {
        throw new Error("Configure a separate R2_PUBLIC_BUCKET for popup images before migrating.");
      }
      try {
        await client.send(new GetObjectCommand({ Bucket: publicBucket, Key: row.img_path }));
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: row.img_path }));
        continue;
      } catch (publicError) {
        if (publicError.name !== "NoSuchKey" && publicError.name !== "NotFound" &&
            publicError.$metadata?.httpStatusCode !== 404) throw publicError;
      }
      let privateObject;
      try {
        privateObject = await client.send(new GetObjectCommand({ Bucket: bucket, Key: row.img_path }));
      } catch (privateError) {
        if (privateError.name === "NoSuchKey" || privateError.name === "NotFound" ||
            privateError.$metadata?.httpStatusCode === 404) {
          log("missing popup object", `${row.popup_id} (${row.img_path})`);
          continue;
        }
        throw privateError;
      }
      const body = Buffer.from(await privateObject.Body.transformToByteArray());
      const uploaded = await uploadFile(
        body,
        privateObject.ContentType || mimeTypes[path.extname(row.img_path).toLowerCase()],
        "popups",
        path.basename(row.img_path)
      );
      try {
        await db.execute("UPDATE popup SET img_path = ? WHERE popup_id = ?", [uploaded.key, row.popup_id]);
      } catch (error) {
        await deleteFile(uploaded.key).catch((cleanupError) => console.error("R2 cleanup failed:", cleanupError));
        throw error;
      }
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: row.img_path }));
      log("popup moved to public bucket", `${row.popup_id} -> ${uploaded.key}`);
      continue;
    }
    const localPath = localFileFor(row.img_path, fileIndex);
    if (!localPath) {
      log("missing popup image", `${row.popup_id} (${row.img_path})`);
      continue;
    }
    const key = await uploadLocalFile(localPath, "popups");
    if (!key) continue;
    if (applyChanges) {
      try {
        await db.execute("UPDATE popup SET img_path = ? WHERE popup_id = ?", [key, row.popup_id]);
      } catch (error) {
        await deleteFile(key).catch((cleanupError) => console.error("R2 cleanup failed:", cleanupError));
        throw error;
      }
    }
    log("popup migrated", `${row.popup_id} -> ${key}`);
  }
}

async function migratePaymentProofs(fileIndex) {
  const [rows] = await db.execute("SELECT enroll_id, payment_image FROM enroll");
  for (const row of rows) {
    if (isR2Key(row.payment_image) && row.payment_image.startsWith("payments/")) continue;
    const localPath = localFileFor(row.payment_image, fileIndex);
    if (!localPath) {
      if (row.payment_image) log("missing payment proof", `${row.enroll_id} (${row.payment_image})`);
      continue;
    }
    const key = await uploadLocalFile(localPath, "payments");
    if (!key) continue;
    if (applyChanges) {
      try {
        await db.execute("UPDATE enroll SET payment_image = ? WHERE enroll_id = ?", [key, row.enroll_id]);
      } catch (error) {
        await deleteFile(key).catch((cleanupError) => console.error("R2 cleanup failed:", cleanupError));
        throw error;
      }
    }
    log("payment proof migrated", `${row.enroll_id} -> ${key}`);
  }
}

async function migrateQuestionImages(files) {
  const [tests] = await db.execute(
    `SELECT t.test_id, t.test_name, b.batch_name
     FROM tests t JOIN batch b ON b.batch_id = t.batch_id`
  );
  for (const test of tests) {
    const relativeDirectory = path.join(
      "questions",
      safeFolderPart(test.batch_name),
      safeFolderPart(test.test_name)
    ).toLowerCase();
    const testFiles = files.filter((file) => file.toLowerCase().includes(
      `${path.sep}${relativeDirectory}${path.sep}`
    ));
    const [questions] = await db.execute(
      `SELECT q.question_id, q.question_image, o.option_label, o.option_image
       FROM questions q LEFT JOIN options o ON o.question_id = q.question_id
       WHERE q.test_id = ?`,
      [test.test_id]
    );
    const references = new Map();
    const addReference = (value, field) => {
      if (typeof value !== "string" || !value.trim() || isR2Key(value)) return;
      const filename = path.basename(value);
      const matched = testFiles.find((file) => path.basename(file).toLowerCase() === filename.toLowerCase());
      if (!matched) {
        log("missing question image", `test ${test.test_id}: ${value}`);
        return;
      }
      if (!references.has(filename)) {
        references.set(filename, {
          filePath: matched,
          questionValues: new Set(),
          optionValues: new Set()
        });
      }
      references.get(filename)[field].add(value);
    };
    for (const question of questions) {
      addReference(question.question_image, "questionValues");
      addReference(question.option_image, "optionValues");
    }

    for (const [filename, reference] of references) {
      const [existing] = await db.execute(
        "SELECT object_key FROM question_image_objects WHERE test_id = ? AND original_name = ?",
        [test.test_id, filename]
      );
      if (existing.length && isR2Key(existing[0].object_key)) continue;
      const folderPath = `${safeFolderPart(test.batch_name)}/${safeFolderPart(test.test_name)}`;
      const key = await uploadLocalFile(reference.filePath, "questions", folderPath);
      if (!key) continue;
      if (applyChanges) {
        const connection = await db.getConnection();
        try {
          await connection.beginTransaction();
          await connection.execute(
            `INSERT INTO question_image_objects (test_id, original_name, object_key)
             VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE object_key = VALUES(object_key)`,
            [test.test_id, filename, key]
          );
          for (const value of reference.questionValues) {
            await connection.execute(
              "UPDATE questions SET question_image = ? WHERE test_id = ? AND question_image = ?",
              [key, test.test_id, value]
            );
          }
          for (const value of reference.optionValues) {
            await connection.execute(
              `UPDATE options o JOIN questions q ON q.question_id = o.question_id
               SET o.option_image = ? WHERE q.test_id = ? AND o.option_image = ?`,
              [key, test.test_id, value]
            );
          }
          await connection.commit();
        } catch (error) {
          await connection.rollback();
          await deleteFile(key).catch((cleanupError) => console.error("R2 cleanup failed:", cleanupError));
          throw error;
        } finally {
          connection.release();
        }
      }
      log("question image migrated", `test ${test.test_id}, ${filename} -> ${key}`);
    }
  }
}

async function main() {
  const files = (await Promise.all(uploadRoots.map(findFiles))).flat();
  const fileIndex = indexFiles(files);
  console.log(`Found ${files.length} local files across ${uploadRoots.length} upload folders.`);
  console.log(applyChanges
    ? "Apply mode enabled; matching database rows will be updated."
    : "Dry run only. Re-run with --apply to upload files and update rows.");

  await migrateMaterials(fileIndex);
  await migratePopups(fileIndex);
  await migratePaymentProofs(fileIndex);
  await migrateQuestionImages(files);
}

main()
  .catch((error) => {
    console.error("Upload migration failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.end();
  });
