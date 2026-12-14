ALTER TABLE batch
  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  MODIFY COLUMN batch_for ENUM('Materials', 'Tests', 'Classes') DEFAULT 'Tests',
  ADD COLUMN course VARCHAR(150) NULL,
  ADD COLUMN is_free TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN status ENUM('draft', 'published') NOT NULL DEFAULT 'published',
  ADD COLUMN batch_expiry DATE NULL;

ALTER TABLE tests
  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE questions
  CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE options (
  option_id INT AUTO_INCREMENT PRIMARY KEY,
  question_id INT NOT NULL,
  option_label ENUM('A', 'B', 'C', 'D') NOT NULL,
  option_type ENUM('text', 'image') NOT NULL DEFAULT 'text',
  option_text TEXT,
  option_image VARCHAR(255),
  UNIQUE KEY unique_question_option (question_id, option_label),
  CONSTRAINT fk_options_question
    FOREIGN KEY (question_id) REFERENCES questions(question_id) ON DELETE CASCADE
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO options (question_id, option_label, option_type, option_text, option_image)
SELECT question_id, 'A', option_a_type, option_a_text, option_a_image FROM questions
UNION ALL
SELECT question_id, 'B', option_b_type, option_b_text, option_b_image FROM questions
UNION ALL
SELECT question_id, 'C', option_c_type, option_c_text, option_c_image FROM questions
UNION ALL
SELECT question_id, 'D', option_d_type, option_d_text, option_d_image FROM questions;

ALTER TABLE questions
  DROP COLUMN option_a_type,
  DROP COLUMN option_a_text,
  DROP COLUMN option_a_image,
  DROP COLUMN option_b_type,
  DROP COLUMN option_b_text,
  DROP COLUMN option_b_image,
  DROP COLUMN option_c_type,
  DROP COLUMN option_c_text,
  DROP COLUMN option_c_image,
  DROP COLUMN option_d_type,
  DROP COLUMN option_d_text,
  DROP COLUMN option_d_image;

ALTER TABLE users CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE materials CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE classes CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE access CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE test_attempts CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE student_answers CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE material_logs CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE enroll CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE notifications CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS popup (
  popup_id INT AUTO_INCREMENT PRIMARY KEY,
  img_path VARCHAR(255) NOT NULL,
  redirect_url VARCHAR(255),
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE popup CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER DATABASE ECA CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
