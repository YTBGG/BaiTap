export function validateExam(exam) {
  const errors = [];
  if (!exam || typeof exam !== "object" || !exam.meta || !Array.isArray(exam.questions)) {
    return ["Đề phải có meta và danh sách questions."];
  }
  if (!exam.meta.id) errors.push("Thiếu meta.id.");
  for (const [index, question] of exam.questions.entries()) {
    const label = `Câu ${index + 1}${question?.id ? ` (${question.id})` : ""}`;
    if (!question?.id) errors.push(`${label}: thiếu id.`);
    if (question?.type === "mcq") {
      if (!question.key) errors.push(`${label}: thiếu key.`);
      else if (!["A", "B", "C", "D"].includes(String(question.key).toUpperCase())) {
        errors.push(`${label}: key phải là A, B, C hoặc D.`);
      }
      if (!Array.isArray(question.options) || question.options.length !== 4) {
        errors.push(`${label}: mcq cần đúng 4 options.`);
      }
    } else if (question?.type === "true_false") {
      if (!Array.isArray(question.statements) || question.statements.length !== 4) {
        errors.push(`${label}: true_false cần đúng 4 statements.`);
      }
      if (Array.isArray(question.statements)) {
        question.statements.forEach(statement => {
          if (typeof statement.answer !== "boolean") {
            errors.push(`${label}, ý ${statement.id || "?"}: thiếu answer dạng true/false.`);
          }
        });
      }
    } else if (question?.type === "short_answer") {
      const expected = [
        ...(question.numericValue !== undefined ? [question.numericValue] : []),
        ...(question.answer !== undefined ? [question.answer] : []),
        ...(Array.isArray(question.accept) ? question.accept : []),
        ...(Array.isArray(question.accepted) ? question.accepted : [])
      ];
      if (question.accept !== undefined && !Array.isArray(question.accept)) {
        errors.push(`${label}: accept phải là một mảng.`);
      }
      if (Number(question.maxLength) > 4) {
        errors.push(`${label}: maxLength short_answer là ${question.maxLength}; tối đa cho phép là 4.`);
      }
      if (question.answerMode && !["numeric_value", "ordered_indices"].includes(question.answerMode)) {
        errors.push(`${label}: answerMode chỉ nhận numeric_value hoặc ordered_indices.`);
      }
      if (question.orderMode && !["ascending", "set"].includes(question.orderMode)) {
        errors.push(`${label}: orderMode chỉ nhận ascending hoặc set.`);
      }
      if (question.answer === undefined && question.numericValue === undefined
        && !Array.isArray(question.accept) && !Array.isArray(question.accepted)) {
        errors.push(`${label}: short_answer thiếu answer hoặc accept.`);
      }
      if (!expected.length) errors.push(`${label}: answer/accept không được để trống.`);
      if (expected.some(value => String(value).trim().length > 4)) {
        errors.push(`${label}: đáp án short_answer vượt quá 4 ký tự.`);
      }
      const answerMode = question.answerMode || "numeric_value";
      const answerPattern = answerMode === "ordered_indices" ? /^[1-9]{1,4}$/ : /^-?\d+(?:[.,]\d+)?$/;
      if (expected.some(value => !answerPattern.test(String(value).trim()))) {
        errors.push(`${label}: đáp án không đúng định dạng ${answerMode}.`);
      }
      if (answerMode === "ordered_indices") {
        const limit = Number(question.N || question.statementCount || question.indexCount || question.statements?.length || 9);
        const orderMode = question.orderMode || "ascending";
        const invalidIndices = expected.some(value => {
          const digits = [...String(value).trim()].map(Number);
          return new Set(digits).size !== digits.length || digits.some(digit => digit > limit);
        });
        if (invalidIndices) {
          errors.push(`${label}: ordered_indices phải có chữ số duy nhất trong khoảng 1..${limit}.`);
        }
        if (orderMode === "ascending" && expected.some(value => {
          const digits = [...String(value).trim()].map(Number);
          return digits.some((digit, index) => index > 0 && digits[index - 1] > digit);
        })) {
          errors.push(`${label}: answer/accept ordered_indices phải theo thứ tự tăng dần.`);
        }
      }
    } else {
      errors.push(`${label}: type không hỗ trợ (${question?.type || "trống"}).`);
    }
  }
  return errors;
}
