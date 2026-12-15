CREATE TABLE question_image_objects (
  image_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  test_id INT NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  object_key VARCHAR(512) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_question_image_test_name (test_id, original_name),
  UNIQUE KEY uq_question_image_object_key (object_key),
  KEY ix_question_image_test_id (test_id)
);
