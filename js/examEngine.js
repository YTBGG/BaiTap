export function normalizeAnswer(value) {
  return String(value ?? "").trim().replace(/\s+/g, "").replace(",", ".").replace(/\.$/, "");
}

function answerCandidates(question) {
  return [
    ...(Array.isArray(question.accept) ? question.accept : []),
    ...(Array.isArray(question.accepted) ? question.accepted : []),
    ...(question.numericValue !== undefined ? [question.numericValue] : []),
    ...(question.answer !== undefined ? [question.answer] : [])
  ].filter(value => value !== null && value !== undefined).map(normalizeAnswer);
}

export function shortAnswerMatches(question, raw) {
  const normalized = normalizeAnswer(raw);
  if (!normalized || normalized.length > 4) return false;
  if (question.answerMode === "ordered_indices") {
    if (!/^[1-9]{1,4}$/.test(normalized)) return false;
    const digits = [...normalized].map(Number);
    if (new Set(digits).size !== digits.length) return false;
    if (digits.some(digit => digit > Number(question.N || question.statementCount || question.indexCount || question.statements?.length || 9))) return false;
    const candidates = answerCandidates(question).map(value => value.replace(/\s+/g, ""));
    return candidates.some(candidate => {
      if (!/^[1-9]{1,4}$/.test(candidate)) return false;
      const sorted = [...candidate].sort().join("");
      return question.orderMode === "set"
        ? [...normalized].sort().join("") === sorted
        : normalized === [...candidate].sort().join("");
    });
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return false;
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric)) return false;
  const tolerance = Number(question.tolerance ?? 0);
  if (Number.isFinite(tolerance) && tolerance >= 0) {
    const numericAnswers = answerCandidates(question).filter(value => /^-?\d+(?:\.\d+)?$/.test(value));
    if (numericAnswers.some(value => Math.abs(numeric - Number(value)) <= tolerance)) return true;
  }
  return answerCandidates(question).some(value => value.toLowerCase() === normalized.toLowerCase());
}

function trueFalsePoints(question, correctCount, examRules = {}) {
  const scoring = question.scoring || question.pointsByCorrect || {};
  const configured = scoring[correctCount]
    ?? question.rules?.trueFalseScoring?.[correctCount]
    ?? examRules.trueFalseScoring?.[correctCount]
    ?? examRules.true_false?.[correctCount]
    ?? examRules.trueFalse?.[correctCount];
  if (Number.isFinite(Number(configured))) return Number(configured);
  return ({ 0:0, 1:0.1, 2:0.25, 3:0.5, 4:1 })[correctCount] || 0;
}

export function isAnswered(question, answer) {
  if (question.type === "true_false") return Boolean(answer && Object.keys(answer).length);
  return answer !== undefined && answer !== null && String(answer).trim() !== "";
}

export function gradeExam(exam, answers) {
  let total = 0;
  const mistakes = [];
  const results = {};
  for (const question of exam.questions || []) {
    const answer = answers[question.id];
    let correctCount = 0;
    let points = 0;
    let maxPoints = 1;
    let correct = false;
    let status = "incorrect";
    if (question.type === "mcq") {
      correct = String(answer || "").toUpperCase() === String(question.key || "").toUpperCase();
      points = correct ? 1 : 0;
    } else if (question.type === "true_false") {
      const statements = question.statements || [];
      correctCount = statements.reduce((count, statement) =>
        count + (answer?.[statement.id] === statement.answer ? 1 : 0), 0);
      points = trueFalsePoints(question, correctCount, exam.meta?.rules || {});
      maxPoints = 1;
      correct = statements.length > 0 && correctCount === statements.length;
    } else if (question.type === "short_answer") {
      correct = shortAnswerMatches(question, answer);
      points = correct ? 1 : 0;
    }
    const answered = isAnswered(question, answer);
    status = !answered ? "unanswered" : correct ? "correct"
      : question.type === "true_false" && correctCount > 0 ? "partial"
      : points > 0 ? "partial" : "incorrect";
    total += points;
    results[question.id] = {
      correct, correctCount, points, maxPoints, answered, status,
      explanation: question.explanation || ""
    };
    if (status !== "correct") {
      mistakes.push({
        examId: exam.meta.id, questionId: question.id, prompt: question.prompt,
        answer: answer ?? null, key: question.key ?? question.answer ?? question.accept ?? null
      });
    }
  }
  const scoreMax = Number(exam.meta.totalPoints) || (exam.questions || []).length || 1;
  const rawMax = (exam.questions || []).reduce((sum, question) =>
    sum + (question.type === "true_false" ? 1 : 1), 0) || 1;
  const scale = scoreMax / rawMax;
  Object.values(results).forEach(result => {
    result.points = Number((result.points * scale).toFixed(4));
    result.maxPoints = Number((result.maxPoints * scale).toFixed(4));
  });
  return {
    total: Number((total * scale).toFixed(4)), max: scoreMax, results, mistakes
  };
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
