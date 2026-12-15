const { isR2Key } = require("../config/r2");

function paymentImageUrl(enrollId, objectKey) {
  return isR2Key(objectKey) ? `/api/enroll/payment/${encodeURIComponent(enrollId)}` : null;
}

module.exports = { paymentImageUrl };
