export function normalizeAnswer(value) {
  return String(value ?? "").trim().replace(/\s+/g, "").replace(",", ".").replace(/\.$/, "");
}

export function shortAnswerMatches(question, raw) {
  const normalized = normalizeAnswer(raw);
  if (!normalized) return false;
  if (Array.isArray(question.accepted)) {
    if (question.accepted.some(item => normalizeAnswer(item).toLowerCase() === normalized.toLowerCase())) return true;
  }
  if (Number.isFinite(question.numericValue)) {
    const number = Number(normalized);
    const tolerance = Number(question.tolerance ?? 0);
    return Number.isFinite(number) && Math.abs(number - question.numericValue) <= tolerance;
  }
  return false;
}

export function gradeExam(exam, answers) {
  let total = 0;
  const mistakes = [];
  const results = {};
  (exam.questions || []).forEach(question => {
    let correct = false;
    let points = 0;
    if (question.type === "mcq") {
      correct = String(answers[question.id] || "").toUpperCase() === String(question.key || "").toUpperCase();
      points = correct ? 1 : 0;
    } else if (question.type === "true_false") {
      const answer = answers[question.id] || {};
      let count = 0;
      (question.statements || []).forEach(statement => {
        if (answer[statement.id] === statement.answer) count++;
      });
      points = ({0:0,1:.1,2:.25,3:.5,4:1})[count] || 0;
      correct = count === 4;
    } else {
      correct = shortAnswerMatches(question, answers[question.id]);
      points = correct ? 1 : 0;
    }
    total += points;
    results[question.id] = { correct, points, explanation: question.explanation || "" };
    if (!correct) mistakes.push({ examId: exam.meta.id, questionId: question.id, prompt: question.prompt, answer: answers[question.id] ?? null, key: question.key ?? null });
  });
  return { total, max: exam.meta.totalPoints || exam.questions.length, results, mistakes };
}

export class ExamTimer {
  constructor(endTime, onTick, onEnd) {
    this.endTime = endTime;
    this.onTick = onTick;
    this.onEnd = onEnd;
    this.intervalId = null;
  }
  start() {
    this.tick();
    this.intervalId = setInterval(() => this.tick(), 1000);
  }
  tick() {
    const remaining = Math.max(0, this.endTime - Date.now());
    this.onTick(remaining);
    if (remaining <= 0) {
      clearInterval(this.intervalId);
      this.onEnd();
    }
  }
  stop() { clearInterval(this.intervalId); }
}
