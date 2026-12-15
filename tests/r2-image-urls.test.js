const test = require("node:test");
const assert = require("node:assert/strict");
const { getPublicUrl } = require("../backend/config/r2");
const { addQuestionImageUrls } = require("../backend/helpers/questionimageurl");

test("only popup objects receive public R2 URLs", () => {
  const previous = {
    publicUrl: process.env.R2_PUBLIC_URL,
    publicBucket: process.env.R2_PUBLIC_BUCKET,
    privateBucket: process.env.R2_BUCKET
  };
  process.env.R2_PUBLIC_URL = "https://cdn.example.test/";
  process.env.R2_BUCKET = "private-files";
  process.env.R2_PUBLIC_BUCKET = "public-popups";
  try {
    assert.equal(getPublicUrl("popups/announcement.webp"), "https://cdn.example.test/popups/announcement.webp");
    assert.equal(getPublicUrl("payments/proof.webp"), null);
    assert.equal(getPublicUrl("materials/lesson.pdf"), null);
    assert.equal(getPublicUrl("/uploads/popups/legacy.webp"), null);
  } finally {
    for (const [key, value] of Object.entries({
      R2_PUBLIC_URL: previous.publicUrl,
      R2_PUBLIC_BUCKET: previous.publicBucket,
      R2_BUCKET: previous.privateBucket
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("question image responses expose protected API paths instead of R2 keys", () => {
  const [question] = addQuestionImageUrls([{
    question_image: "questions/Chemistry_1/Test_1/question-1.png",
    option_a_image: "/uploads/questions/option-a.png",
    option_b_image: null
  }], 12);

  assert.equal(
    question.question_image,
    "/api/questions/assets/12?key=questions%2FChemistry_1%2FTest_1%2Fquestion-1.png"
  );
  assert.equal(question.option_a_image, null);
  assert.equal(question.option_b_image, null);
});
