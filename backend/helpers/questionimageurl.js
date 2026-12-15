const { isR2Key } = require("../config/r2");

function questionImageUrl(testId, key) {
  if (!isR2Key(key) || !(key.startsWith("questions/") || key.startsWith("images/"))) return null;
  return `/api/questions/assets/${encodeURIComponent(testId)}?key=${encodeURIComponent(key)}`;
}

function addQuestionImageUrls(questions, testId) {
  return questions.map((question) => {
    const formatted = {
      ...question,
      question_image: questionImageUrl(testId, question.question_image)
    };
    for (const label of ["a", "b", "c", "d"]) {
      formatted[`option_${label}_image`] = questionImageUrl(
        testId,
        question[`option_${label}_image`]
      );
    }
    return formatted;
  });
}

module.exports = { addQuestionImageUrls, questionImageUrl };
