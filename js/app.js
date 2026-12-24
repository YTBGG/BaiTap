import * as storage from "./storage.js";
import { escapeHTML, renderQuestion, setupLightbox, renderLatex, renderMedia } from "./renderer.js";
import { ExamTimer, gradeExam, isAnswered } from "./examEngine.js";
import { parseDocx, parseExamJSON, downloadExamJSON } from "./docxImporter.js";
import { validateExam } from "./schemaValidator.js";

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = {
  exams: [], imported: [], activeExam: null, mode: "exam",
  answers: {}, flags: {}, eliminated: {}, activeQuestionIds: null,
  endTime: null, timer: null, practiceResults: {}, grading: null,
  subjectFilter: "All", categoryFilter: "All", showOnlyWrong: false
};
let seasonalEffectMotion = null;
let seasonalEffectTheme = null;
let wallpaperObjectUrl = "";
let wallpaperBlobSignature = "";
let appliedWallpaper = null;

function setSidebarOpen(open, restoreFocus = false) {
  const isMobile = window.matchMedia("(max-width: 900px)").matches;
  const sidebar = $("#sidebar");
  sidebar.classList.toggle("open", open);
  sidebar.toggleAttribute("inert", isMobile && !open);
  sidebar.setAttribute("aria-hidden", String(isMobile && !open));
  $("#sidebar-backdrop").classList.toggle("hidden", !open || !isMobile);
  $("#menu-button").setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("sidebar-open", open && isMobile);

  if (open && isMobile) $("#menu-close").focus({ preventScroll:true });
  else if (restoreFocus && isMobile && !$(".app-shell").classList.contains("workspace-active")) $("#menu-button").focus({ preventScroll:true });
}

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.remove("hidden");
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => element.classList.add("hidden"), 3200);
}

function showView(id) {
  $$(".view").forEach(view => view.classList.add("hidden"));
  const view = $(`#${id}-view`);
  if (view) {
    view.classList.remove("hidden", "view-enter");
    void view.offsetWidth;
    view.classList.add("view-enter");
  }
  $$(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.view === id));
  $(".app-shell").classList.toggle("workspace-active", id === "workspace");
  setSidebarOpen(false);
}

async function fetchManifest() {
  try {
    const response = await fetch(`./exams/index.json?v=${Date.now()}`);
    if (!response.ok) throw new Error(`Không tải được manifest (${response.status})`);
    const manifest = await response.json();
    return (Array.isArray(manifest?.exams) ? manifest.exams : []).map(entry => {
      const id = entry.id || entry.meta?.id;
      const meta = { ...(entry.meta || {}), ...entry };
      delete meta.file;
      return {
        id, file: entry.file, meta: { ...meta, id, title: entry.title || meta.title, subject: entry.subject || meta.subject || "Mixed" }
      };
    }).filter(entry => entry.id && entry.file);
  } catch (error) {
    toast(error.message || "Tệp danh sách đề thi không hợp lệ.");
    return [];
  }
}

async function loadExams() {
  const bundled = await fetchManifest();
  let imported = [];
  try { imported = await storage.getImportedExams(); }
  catch (error) { toast(error.message); }
  state.imported = imported;
  const examsById = new Map(bundled.map(entry => [entry.id, entry]));
  // Imported exams take precedence over bundled exams when their IDs collide.
  for (const exam of imported) {
    const id = exam.meta?.id || exam.id;
    if (id) examsById.set(id, { id, meta: exam.meta || {}, exam });
  }
  state.exams = [...examsById.values()];
  renderExamBank();
}

function subjectIcon(subject) {
  return ({ Mixed:"🧩", History:"📜", Math:"📐", Mathematics:"📐", English:"🇬🇧", Physics:"⚡", Chemistry:"🧪", Vietnamese:"📖" })[subject] || "📚";
}

function subjectLabel(subject) {
  return ({ Mixed:"Tổng hợp", History:"Lịch sử", Math:"Toán học", Mathematics:"Toán học", English:"Tiếng Anh", Physics:"Vật lý", Chemistry:"Hóa học", Vietnamese:"Ngữ văn", Imported:"Đã nhập" })[subject] || subject;
}

const subjectCategories = {
  History:["World", "Vietnam", "Special Topics", "Lessons 1-4", "Midterm Review"],
  Math:["Algebra & Calculus", "Geometry & Measurement", "Statistics & Probability"],
  Physics:["Mechanics", "Thermal", "Electromagnetism", "Optics/Modern"]
};

function examCategories(meta = {}) {
  return [meta.subCategory, meta.topic, meta.chapter].filter(Boolean);
}

function renderExamGrid(container, exams) {
  container.innerHTML = exams.map(exam => {
    const meta = exam.meta || {};
    const subject = meta.subject || "Mixed";
    const count = exam.questions?.length ?? meta.questionCount ?? "—";
    const category = meta.subCategory || meta.topic || meta.chapter || "";
    return `<article class="exam-card" data-subject="${escapeHTML(subject)}">
      <span class="exam-icon">${subjectIcon(subject)}</span>
      <h3>${escapeHTML(meta.title || "Đề không tên")}</h3>
      <div class="exam-meta">${count} câu · ${meta.durationMinutes || 90} phút · ${escapeHTML(meta.grade || "Lớp 12")}</div>
      <div class="tag-row">${[subjectLabel(subject), category, meta.track, ...(meta.tags || [])].filter(Boolean).map(tag => `<span class="tag">${escapeHTML(subjectLabel(tag))}</span>`).join("")}</div>
      <button class="button primary" type="button" data-start-exam="${escapeHTML(exam.id)}">Bắt đầu làm</button>
    </article>`;
  }).join("") || `<p class="muted">Chưa có đề thi.</p>`;
}

function renderExamBank(filter = state.subjectFilter) {
  if (state.subjectFilter !== filter) state.categoryFilter = "All";
  state.subjectFilter = filter;
  const exams = state.exams.filter(exam => {
    const meta = exam.meta || {};
    const subject = String(meta.subject || "Mixed");
    const matchesSubject = filter === "All" || subject.toLowerCase() === filter.toLowerCase()
      || (filter === "Math" && subject === "Mathematics");
    return matchesSubject && (state.categoryFilter === "All" || examCategories(meta).includes(state.categoryFilter));
  });
  renderExamGrid($("#exam-grid"), exams);
  renderExamGrid($("#practice-grid"), exams);
  renderExamGrid($("#exam-grid-mode"), exams);
  const subjects = ["All", "Mixed", "History", "Math", "Physics", "English", "Chemistry", "Vietnamese"];
  $("#subject-filters").innerHTML = subjects.map(subject => `<button class="filter-chip ${subject === filter ? "active" : ""}" type="button" data-filter="${subject}">${subject === "All" ? "Tất cả" : subjectLabel(subject)}</button>`).join("");
  $$("#subject-filters [data-filter]").forEach(button => button.addEventListener("click", () => renderExamBank(button.dataset.filter)));
  const selectedSubject = filter === "All" ? null : filter;
  const taxonomy = selectedSubject
    ? (subjectCategories[selectedSubject] || [])
    : Object.values(subjectCategories).flat();
  const categories = [...new Set([
    ...taxonomy,
    ...state.exams.filter(exam => filter === "All" || exam.meta?.subject === filter
      || (filter === "Math" && exam.meta?.subject === "Mathematics"))
      .flatMap(exam => examCategories(exam.meta))
  ])];
  const categoryFilters = $("#subcategory-filters");
  categoryFilters.classList.toggle("hidden", categories.length === 0);
  if (!categories.includes(state.categoryFilter)) state.categoryFilter = "All";
  categoryFilters.innerHTML = ["All", ...categories].map(category => `<button class="filter-chip ${category === state.categoryFilter ? "active" : ""}" type="button" data-category="${escapeHTML(category)}">${category === "All" ? "Tất cả chuyên mục" : escapeHTML(category)}</button>`).join("");
  $$("[data-category]").forEach(button => button.addEventListener("click", () => {
    state.categoryFilter = button.dataset.category;
    renderExamBank();
  }));
  $$("#exam-grid [data-start-exam], #practice-grid [data-start-exam], #exam-grid-mode [data-start-exam]").forEach(button => {
    button.addEventListener("click", () => {
      const mode = button.closest("#practice-grid") ? "practice" : "exam";
      startExam(button.dataset.startExam, mode);
    });
  });
  updateContinueCard();
  renderVaultCount();
}

function updateContinueCard() {
  const saved = storage.getState();
  const examId = saved.activeExamId;
  const exam = state.exams.find(item => item.meta.id === examId);
  if (!exam || !saved.answers) {
    $("#continue-title").textContent = "Chưa có bài thi đang làm";
    $("#continue-progress").style.width = "0%";
    $("#continue-button").disabled = true;
    return;
  }
  const count = Object.keys(saved.answers).length;
  const percent = Math.round(count / Math.max(1, exam.meta.questionCount || exam.exam?.questions?.length || 1) * 100);
  $("#continue-title").textContent = exam.meta.title;
  $("#continue-progress").style.width = `${percent}%`;
  $("#continue-button").disabled = false;
  $("#continue-button").dataset.resumeId = examId;
}

function renderVaultCount() {
  const vault = storage.getState().mistakes || [];
  $("#vault-count").textContent = `${vault.length} lỗi cần ôn`;
}

async function loadExam(entry) {
  let exam = entry.exam;
  if (!exam) {
    const response = await fetch(`./${entry.file}?v=${Date.now()}`);
    if (!response.ok) throw new Error(`Không tải được đề ${entry.meta.title || entry.id} (${response.status}).`);
    exam = await response.json();
  }
  const errors = validateExam(exam);
  if (errors.length) throw new Error(`Đề "${entry.meta.title || entry.id}" không hợp lệ:\n${errors.join("\n")}`);
  if (exam.meta.id !== entry.id) throw new Error(`ID không đồng bộ giữa index và meta.id: ${entry.id}.`);
  if (exam.id && exam.id !== exam.meta.id) throw new Error(`ID gốc không đồng bộ với meta.id trong đề ${entry.id}.`);
  exam.id = exam.meta.id;
  entry.exam = exam;
  return exam;
}

async function startExam(id, mode, retryQuestionIds = null) {
  const entry = state.exams.find(item => item.id === id || item.meta?.id === id);
  if (!entry) return toast("Không tìm thấy đề thi.");
  try {
    const sourceExam = await loadExam(entry);
    const saved = storage.getState();
    const savedIds = saved.activeExamId === id && Array.isArray(saved.activeQuestionIds)
      ? saved.activeQuestionIds : null;
    const questionIds = retryQuestionIds || savedIds;
    const questions = questionIds
      ? sourceExam.questions.filter(question => questionIds.includes(question.id))
      : sourceExam.questions;
    if (!questions.length) throw new Error("Không có câu hỏi phù hợp để làm.");
    state.activeExam = questions === sourceExam.questions ? sourceExam : { ...sourceExam, questions };
    state.mode = mode;
    const resume = !retryQuestionIds && saved.activeExamId === id;
    state.activeQuestionIds = questions.length === sourceExam.questions.length ? null : questions.map(question => question.id);
    if (resume) {
      state.answers = saved.answers || {};
      state.flags = saved.flags || {};
      state.eliminated = saved.eliminated || {};
      state.endTime = saved.endTime || null;
    } else {
      state.answers = {};
      state.flags = {};
      state.eliminated = {};
      state.endTime = Date.now() + (sourceExam.meta.durationMinutes || 90) * 60 * 1000;
    }
    state.practiceResults = {};
    state.grading = null;
    state.showOnlyWrong = false;
    state.currentQuestionIndex = 0;
    state.questionObserver?.disconnect();
    $("#submit-exam").disabled = false;
    $("#submit-exam").textContent = "Nộp bài";
    $("#question-palette").classList.add("hidden");
    $("#palette-toggle").setAttribute("aria-expanded", "false");
    persistActiveState();
    showView("workspace");
    renderWorkspace();
  } catch (error) {
    toast(error.message || "Không thể mở đề thi.");
  }
}

function persistActiveState() {
  if (!state.activeExam) return;
  storage.saveState({
    activeExamId: state.activeExam.meta.id,
    activeQuestionIds: state.activeQuestionIds,
    mode: state.mode,
    answers: state.answers,
    flags: state.flags,
    eliminated: state.eliminated,
    endTime: state.endTime,
    mistakes: storage.getState().mistakes || []
  });
  updateContinueCard();
}

function renderWorkspace() {
  const exam = state.activeExam;
  $("#exam-title").textContent = exam.meta.title;
  const pane = $("#question-pane");
  pane.innerHTML = "";
  let lastPassageId = null;
  let currentPassageGroup = null;
  (exam.questions || []).forEach((question, index) => {
    const passageId = question.passageId || null;
    if (passageId !== lastPassageId) {
      currentPassageGroup = null;
      if (passageId) {
        const passage = (exam.passages || []).find(item => item.id === passageId);
        if (passage) {
          currentPassageGroup = document.createElement("section");
          currentPassageGroup.className = "passage-group";
          currentPassageGroup.dataset.passageId = passageId;
          currentPassageGroup.innerHTML = `
            <section class="passage-card">
              <header class="passage-card-header">
                <h2>${escapeHTML(passage.title || "")}</h2>
                <button class="passage-toggle" type="button" data-action="toggle-passage" aria-expanded="true">Thu gọn</button>
              </header>
              <div class="passage-body">
                    <div class="passage-text">${escapeHTML(passage.content || "")}</div>
                    ${renderMedia(passage.media)}
                  </div>
            </section>`;
          pane.appendChild(currentPassageGroup);
        }
      }
    }
    const result = state.grading?.results?.[question.id]
      || (state.mode === "practice" ? state.practiceResults[question.id] : null);
    const questionCard = renderQuestion(question, index, state.answers, state.flags, state.mode, result, state.eliminated, Boolean(state.grading));
    (currentPassageGroup || pane).appendChild(questionCard);
    lastPassageId = passageId;
  });
  if (state.showOnlyWrong && state.grading) {
    $$("#question-pane .question-card").forEach(card => {
      card.classList.toggle("filtered-out", state.grading.results[card.dataset.questionId]?.status === "correct");
    });
  }
  renderLatex(pane);
  setupLightbox(pane);
  bindPassageActions(pane);
  renderExamSummary();
  renderPalette();
  startTimer();
  bindQuestionActions(pane);
  observeQuestionCards();
}

function bindPassageActions(root) {
  root.querySelectorAll(".passage-toggle").forEach(button => {
    button.addEventListener("click", () => {
      const card = button.closest(".passage-card");
      const collapsed = card.classList.toggle("collapsed");
      button.textContent = collapsed ? "Mở rộng" : "Thu gọn";
      button.setAttribute("aria-expanded", String(!collapsed));
    });
  });
}

function renderExamSummary() {
  const summary = $("#exam-summary");
  if (!state.grading) {
    summary.classList.add("hidden");
    summary.replaceChildren();
    return;
  }

  const questions = state.activeExam.questions;
  const questionCount = questions.length;
  const maxPoints = state.grading.max;
  const score = Number(state.grading.total.toFixed(1));
  const statuses = Object.values(state.grading.results);
  const correctCount = statuses.filter(result => result.status === "correct").length;
  const incorrectCount = statuses.filter(result => result.status === "incorrect").length;
  const partialCount = statuses.filter(result => result.status === "partial").length;
  const unansweredCount = statuses.filter(result => result.status === "unanswered").length;
  const ratio = maxPoints ? Math.max(0, Math.min(1, state.grading.total / maxPoints)) : 0;
  const rank = score >= maxPoints * .9 ? "Xuất sắc" : score >= maxPoints * .8 ? "Giỏi"
    : score >= maxPoints * .65 ? "Khá" : score >= maxPoints * .5 ? "Đạt" : "Cần ôn";
  const parts = [
    { type:"mcq", label:"Phần I" }, { type:"true_false", label:"Phần II" }, { type:"short_answer", label:"Phần III" }
  ].map(part => {
    const items = questions.filter(question => question.type === part.type);
    const earned = items.reduce((sum, question) => sum + (state.grading.results[question.id]?.points || 0), 0);
    const max = items.reduce((sum, question) => sum + (state.grading.results[question.id]?.maxPoints || 0), 0);
    return items.length ? `<span>${part.label}: ${earned.toFixed(2)} / ${max.toFixed(2)}</span>` : "";
  }).filter(Boolean).join("");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const effectsOn = Boolean(storage.getSettings().summaryEffects) && !reducedMotion;
  summary.innerHTML = `
    <div class="summary-header">
      <div>
        <p class="eyebrow">TỔNG KẾT BÀI THI</p>
        <h2 class="summary-title">Đã hoàn thành ${questionCount} câu hỏi</h2>
        <p class="summary-details">✓ ${correctCount} đúng · ✕ ${incorrectCount} sai · ◐ ${partialCount} một phần · — ${unansweredCount} chưa làm</p>
        <div class="summary-parts">${parts}</div>
      </div>
      <div><span class="rank-badge">${rank}</span><div class="summary-score">${score} / ${maxPoints} điểm</div></div>
    </div>
    <div class="summary-progress" role="progressbar" aria-label="Tỷ lệ đạt" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}"><span style="width:${ratio * 100}%"></span></div>
    <div class="summary-actions">
      <button class="button secondary" type="button" data-summary-action="filter">${state.showOnlyWrong ? "Hiện tất cả câu" : "Chỉ xem câu sai"}</button>
      <button class="button secondary" type="button" data-summary-action="retry" ${state.grading.mistakes.length ? "" : "disabled"}>Làm lại câu sai</button>
      <button class="effects-toggle" type="button" data-summary-action="effects" aria-pressed="${effectsOn}">${reducedMotion ? "Hiệu ứng tắt (ưu tiên giảm chuyển động)" : `Âm thanh / chuyển động: ${effectsOn ? "Bật" : "Tắt"}`}</button>
    </div>`;
  summary.classList.toggle("subtle-effects", effectsOn);
  summary.classList.remove("hidden");
  summary.querySelector("[data-summary-action='filter']").addEventListener("click", () => {
    state.showOnlyWrong = !state.showOnlyWrong;
    $$("#question-pane .question-card").forEach(card => {
      card.classList.toggle("filtered-out", state.showOnlyWrong && state.grading.results[card.dataset.questionId]?.status === "correct");
    });
    observeQuestionCards();
    renderExamSummary();
  });
  summary.querySelector("[data-summary-action='retry']").addEventListener("click", () => {
    const missed = state.grading.mistakes.map(item => item.questionId);
    if (missed.length) startExam(state.activeExam.meta.id, "exam", missed);
  });
  summary.querySelector("[data-summary-action='effects']").addEventListener("click", () => {
    if (reducedMotion) return;
    const next = !Boolean(storage.getSettings().summaryEffects);
    updateSetting("summaryEffects", next);
    if (next) playSummaryChime();
    renderExamSummary();
  });
}

function playSummaryChime() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  const context = new AudioContext();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.frequency.value = 660;
  gain.gain.setValueAtTime(0.035, context.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.18);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start();
  oscillator.stop(context.currentTime + 0.18);
  oscillator.onended = () => context.close();
}

function bindQuestionActions(root) {
  const cards = root.matches(".question-card") ? [root] : root.querySelectorAll(".question-card");
  cards.forEach(card => {
    const questionId = card.dataset.questionId;
    const question = state.activeExam.questions.find(item => item.id === questionId);
    card.addEventListener("click", event => {
      const target = event.target.closest("[data-action]");
      if (!target) return;
      const action = target.dataset.action;
      if (action === "mcq") {
        state.answers[questionId] = target.dataset.answer;
        if (state.eliminated[questionId]) delete state.eliminated[questionId][target.dataset.answer];
        persistActiveState();
        if (state.mode === "practice") {
          gradePracticeQuestion(question);
        } else {
          updateOnlyQuestion(card, question);
        }
      } else if (action === "tf") {
        const row = target.closest(".tf-actions");
        const values = state.answers[questionId] || {};
        values[row.dataset.statement] = target.dataset.value === "true";
        state.answers[questionId] = values;
        persistActiveState();
        if (state.mode === "practice") {
          gradePracticeQuestion(question);
        } else {
          updateOnlyQuestion(card, question);
        }
      } else if (action === "flag") {
        state.flags[questionId] = !state.flags[questionId];
        card.classList.toggle("flagged", state.flags[questionId]);
        persistActiveState();
        renderPalette();
      } else if (action === "strike") {
        const key = target.dataset.key;
        state.eliminated[questionId] ||= {};
        state.eliminated[questionId][key] = !state.eliminated[questionId][key];
        target.setAttribute("aria-pressed", String(state.eliminated[questionId][key]));
        target.closest(".option-row").classList.toggle("eliminated", state.eliminated[questionId][key]);
        target.closest(".option-row").querySelector(".option-btn").classList.toggle("struck", state.eliminated[questionId][key]);
        persistActiveState();
      }
    });
    card.querySelector("[data-action='short']")?.addEventListener("input", event => {
      const input = event.target;
      const allowed = input.dataset.answerMode === "ordered_indices" ? /[^0-9]/g : /[^0-9.,-]/g;
      let value = input.value.replace(/\s+/g, "").replace(allowed, "").slice(0, 4);
      if (input.dataset.answerMode === "ordered_indices") {
        const limit = Number(question.N || question.statementCount || question.indexCount || question.statements?.length || 9);
        const seen = new Set();
        value = [...value].filter(digit => {
          if (Number(digit) < 1 || Number(digit) > limit || seen.has(digit)) return false;
          seen.add(digit);
          return true;
        }).join("");
      } else {
        value = value.replace(/(?!^)-/g, "").replace(/([.,].*)[.,]/g, "$1");
      }
      if (input.value !== value) {
        const cursor = Math.min(input.selectionStart, value.length);
        input.value = value;
        input.setSelectionRange(cursor, cursor);
      }
      state.answers[questionId] = value;
      persistActiveState();
      renderPalette();
    });
    card.querySelector("[data-action='short']")?.addEventListener("change", () => {
      if (state.mode === "practice") gradePracticeQuestion(question);
    });
    card.querySelector("[data-action='short']")?.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const cards = visibleQuestionCards();
      const index = cards.findIndex(item => item.dataset.questionId === questionId);
      if (index >= 0 && index < cards.length - 1) scrollQuestionIntoView(cards[index + 1]);
      else submitExam(false);
    });
  });
}

function updateOnlyQuestion(card, question) {
  const result = state.mode === "practice" ? state.practiceResults[question.id] : state.grading?.results?.[question.id];
  if (result) {
    const index = state.activeExam.questions.indexOf(question);
    const refreshed = renderQuestion(question, index, state.answers, state.flags, state.mode, result, state.eliminated, Boolean(state.grading));
    card.replaceWith(refreshed);
    setupLightbox(refreshed);
    bindQuestionActions(refreshed);
    renderPalette();
    observeQuestionCards();
    return;
  }
  if (question.type === "mcq") {
    const selectedAnswer = state.answers[question.id];
    card.querySelectorAll(".option-btn[data-answer]").forEach(button => {
      button.classList.toggle("selected", button.dataset.answer === selectedAnswer);
    });
    card.querySelectorAll(".option-row").forEach(row => {
      const key = row.querySelector("[data-answer]")?.dataset.answer;
      const eliminated = Boolean(state.eliminated[question.id]?.[key]);
      row.classList.toggle("eliminated", eliminated);
      row.querySelector(".option-btn")?.classList.toggle("struck", eliminated);
      row.querySelector(".strike-toggle")?.setAttribute("aria-pressed", String(eliminated));
    });
  } else if (question.type === "true_false") {
    const answers = state.answers[question.id] || {};
    card.querySelectorAll(".tf-actions").forEach(actions => {
      const statementId = actions.dataset.statement;
      actions.querySelectorAll("button[data-value]").forEach(button => {
        button.classList.toggle("selected", answers[statementId] === (button.dataset.value === "true"));
      });
    });
  }

  card.classList.toggle("flagged", Boolean(state.flags[question.id]));
  card.classList.toggle("correct", Boolean(result?.correct));
  card.classList.toggle("incorrect", Boolean(result && !result.correct));
  card.classList.add("state-updated");
  const flagButton = card.querySelector("[data-action='flag']");
  if (flagButton) flagButton.textContent = state.flags[question.id] ? "⚑ Đã đánh dấu" : "⚐ Đánh dấu";

  renderPalette();
}

function gradePracticeQuestion(question) {
  const exam = { meta: state.activeExam.meta, questions: [question] };
  const grade = gradeExam(exam, state.answers);
  state.practiceResults[question.id] = grade.results[question.id];
  const card = $(`[data-question-id="${CSS.escape(question.id)}"]`);
  if (card) updateOnlyQuestion(card, question);
}

function visibleQuestionCards() {
  return $$("#question-pane .question-card:not(.filtered-out)");
}

function renderPalette() {
  const palette = $("#question-palette");
  const questions = state.activeExam.questions || [];
  const cards = visibleQuestionCards();
  const questionsById = new Map(questions.map((question, index) => [question.id, { question, index }]));
  const visibleQuestions = cards.map(card => questionsById.get(card.dataset.questionId)).filter(Boolean);
  const currentQuestionId = questions[state.currentQuestionIndex]?.id;
  const currentVisibleIndex = cards.findIndex(card => card.dataset.questionId === currentQuestionId);
  $("#palette-count").textContent = `${visibleQuestions.length ? Math.max(0, currentVisibleIndex) + 1 : 0}/${visibleQuestions.length}`;
  palette.innerHTML = visibleQuestions.map(({ question, index }) => {
    let status = "";
    if (state.grading?.results?.[question.id]) status = state.grading.results[question.id].status;
    else if (state.flags[question.id]) status = "flagged";
    else if (isAnswered(question, state.answers[question.id])) status = "answered";
    return `<button class="palette-btn ${status}" type="button" data-palette-id="${escapeHTML(question.id)}" title="Câu ${index + 1}">${index + 1}</button>`;
  }).join("");
  palette.querySelectorAll("[data-palette-id]").forEach(button => button.addEventListener("click", () => {
    const card = cards.find(item => item.dataset.questionId === button.dataset.paletteId);
    if (card) scrollQuestionIntoView(card);
    palette.classList.add("hidden");
    $("#palette-toggle").setAttribute("aria-expanded", "false");
  }));
}

function observeQuestionCards() {
  state.questionObserver?.disconnect();
  const cards = visibleQuestionCards();
  if (!cards.length) {
    state.currentQuestionIndex = 0;
    renderPalette();
    return;
  }
  if (!cards.some(card => card.dataset.questionId === state.activeExam.questions[state.currentQuestionIndex]?.id)) {
    state.currentQuestionIndex = state.activeExam.questions.findIndex(question =>
      question.id === cards[0].dataset.questionId);
    renderPalette();
  }
  const updateCurrent = entries => {
    const visible = entries.filter(entry => entry.isIntersecting)
      .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
    if (!visible) return;
    state.currentQuestionIndex = state.activeExam.questions.findIndex(question =>
      question.id === visible.target.dataset.questionId);
    renderPalette();
  };
  state.questionObserver = new IntersectionObserver(updateCurrent, { threshold:[0.1, 0.35, 0.6] });
  cards.forEach(card => state.questionObserver.observe(card));
}

function scrollQuestionIntoView(card) {
  if (!card || card.classList.contains("filtered-out")) return;
  const headerBottom = $(".exam-header").getBoundingClientRect().bottom;
  const passage = card.closest(".passage-group")?.querySelector(".passage-card");
  const passageHeight = passage?.getBoundingClientRect().height || 0;
  card.style.scrollMarginTop = `${headerBottom + passageHeight + 12}px`;
  card.scrollIntoView({ behavior:"smooth", block:"start" });
}

function moveQuestion(step) {
  const cards = visibleQuestionCards();
  if (!cards.length) return;
  const headerBottom = $(".exam-header").getBoundingClientRect().bottom;
  const anchor = Math.max(headerBottom + 24, window.innerHeight * 0.35);
  let current = 0;
  let nearestDistance = Infinity;
  cards.forEach((card, index) => {
    const rect = card.getBoundingClientRect();
    const distance = rect.top <= anchor && rect.bottom >= anchor
      ? 0
      : Math.min(Math.abs(rect.top - anchor), Math.abs(rect.bottom - anchor));
    if (distance < nearestDistance) {
      nearestDistance = distance;
      current = index;
    }
  });
  const next = Math.max(0, Math.min(cards.length - 1, current + step));
  scrollQuestionIntoView(cards[next]);
}

function startTimer() {
  if (!state.endTime) {
    $("#exam-timer").textContent = "Đã nộp";
    state.timer?.stop();
    return;
  }
  state.timer?.stop();
  state.timer = new ExamTimer(state.endTime, remaining => {
    $("#exam-timer").textContent = formatTime(remaining);
  }, () => submitExam(true));
  state.timer.start();
}

function formatTime(ms) {
  const seconds = Math.ceil(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return hours ? `${String(hours).padStart(2,"0")}:${String(minutes).padStart(2,"0")}:${String(secs).padStart(2,"0")}` : `${String(minutes).padStart(2,"0")}:${String(secs).padStart(2,"0")}`;
}

function submitExam(auto = false) {
  if (!state.activeExam || state.grading) return;
  state.timer?.stop();
  state.endTime = null;
  state.grading = gradeExam(state.activeExam, state.answers);
  $("#submit-exam").disabled = true;
  $("#submit-exam").textContent = "Đã nộp";
  const saved = storage.getState();
  saved.mistakes = [...(saved.mistakes || []), ...state.grading.mistakes];
  saved.activeExamId = null;
  saved.activeQuestionIds = null;
  storage.saveState(saved);
  renderWorkspace();
  if (storage.getSettings().summaryEffects) playSummaryChime();
  toast(auto ? "Hết giờ — bài thi đã được nộp." : "Đã nộp bài. Xem tổng kết bên dưới.");
}

function setupAppearance() {
  const settings = storage.getSettings();
  storage.saveSettings(settings);
  applyAppearance(settings);
  syncUiScaleControls(settings.uiScale);
  const themeNames = { spring:"🌸 Xuân", summer:"☁️ Hạ", autumn:"🍂 Thu", winter:"❄️ Đông" };
  $("#theme-options").innerHTML = Object.entries(themeNames).map(([key,label]) => `<button class="theme-option" type="button" data-theme="${key}">${label}</button>`).join("");
  $("#mode-options").innerHTML = `<button type="button" data-mode="light">☀️ Sáng</button><button type="button" data-mode="dark">🌙 Tối</button>`;
  $("#motion-options").innerHTML = `<button type="button" data-motion="full">Đầy đủ</button><button type="button" data-motion="minimal">Tối giản</button><button type="button" data-motion="off">Tắt</button>`;
  syncAppearanceButtons();

  $("#appearance-button").addEventListener("click", event => {
    event.stopPropagation();
    $("#appearance-popover").classList.toggle("hidden");
  });
  document.addEventListener("click", event => {
    if (!event.target.closest("#appearance-popover") && !event.target.closest("#appearance-button")) $("#appearance-popover").classList.add("hidden");
  });
  $$("[data-theme]").forEach(button => button.addEventListener("click", () => updateSetting("theme", button.dataset.theme)));
  $$("[data-mode]").forEach(button => button.addEventListener("click", () => updateSetting("mode", button.dataset.mode)));
  $$("[data-motion]").forEach(button => button.addEventListener("click", () => updateSetting("motion", button.dataset.motion)));
  $("#wallpaper-url").addEventListener("change", event => updateSetting("wallpaper", event.target.value));
  $("#ui-scale").addEventListener("input", event => updateSetting("uiScale", Number(event.target.value)));
  $$("[data-ui-scale]").forEach(button => button.addEventListener("click", () => updateSetting("uiScale", Number(button.dataset.uiScale))));
  $("#ui-scale-reset").addEventListener("click", () => updateSetting("uiScale", 1));
  $("#wallpaper-file").addEventListener("change", async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      await storage.saveWallpaperBlob(file);
      updateSetting("wallpaper", "indexeddb");
    } catch (error) { toast(error.message); }
  });
  $("#wallpaper-reset").addEventListener("click", () => updateSetting("wallpaper", ""));
}

function updateSetting(key, value) {
  const settings = storage.getSettings();
  settings[key] = value;
  storage.saveSettings(settings);
  applyAppearance(settings);
  syncAppearanceButtons();
  syncUiScaleControls(settings.uiScale);
}

function applyAppearance(settings) {
  const theme = settings.theme || "spring";
  const mode = settings.mode || "light";
  const motion = settings.motion || "full";
  applyUiScale(settings.uiScale);
  document.body.dataset.theme = theme;
  document.body.dataset.mode = mode;
  document.body.dataset.motion = motion;
  const wallpaper = settings.wallpaper || "";
  if (wallpaper) {
    document.body.dataset.wallpaper = "custom";
    if (wallpaper !== "indexeddb" && wallpaper !== appliedWallpaper) {
      if (wallpaperObjectUrl) URL.revokeObjectURL(wallpaperObjectUrl);
      wallpaperObjectUrl = "";
      wallpaperBlobSignature = "";
      document.body.style.setProperty("--wallpaper-image", `url(${JSON.stringify(wallpaper)})`);
      appliedWallpaper = wallpaper;
    }
  } else {
    delete document.body.dataset.wallpaper;
    document.body.style.removeProperty("--wallpaper-image");
    if (wallpaperObjectUrl) URL.revokeObjectURL(wallpaperObjectUrl);
    wallpaperObjectUrl = "";
    wallpaperBlobSignature = "";
    appliedWallpaper = null;
  }
  renderSeasonalEffects(theme, motion);
  storage.getWallpaper().then(blob => {
    if (blob instanceof Blob && storage.getSettings().wallpaper === "indexeddb") {
      const signature = `${blob.name || ""}:${blob.size}:${blob.type}:${blob.lastModified || ""}`;
      if (signature !== wallpaperBlobSignature) {
        if (wallpaperObjectUrl) URL.revokeObjectURL(wallpaperObjectUrl);
        wallpaperObjectUrl = URL.createObjectURL(blob);
        wallpaperBlobSignature = signature;
        document.body.style.setProperty("--wallpaper-image", `url("${wallpaperObjectUrl}")`);
      }
    }
  }).catch(() => {});
}

function applyUiScale(value) {
  const scale = Number(value);
  const normalized = Number.isFinite(scale) ? Math.min(1.25, Math.max(0.75, scale)) : 1;
  document.documentElement.style.setProperty("--ui-scale", String(normalized));
  const appShell = $(".app-shell");
  appShell.style.zoom = String(normalized);
  appShell.style.width = `${100 / normalized}%`;
  appShell.style.minHeight = `${100 / normalized}vh`;
}

function syncUiScaleControls(value) {
  const scale = Number(value) || 1;
  $("#ui-scale").value = String(scale);
  $("#ui-scale-value").textContent = `${Math.round(scale * 100)}%`;
  $$("[data-ui-scale]").forEach(button => {
    button.classList.toggle("active", Number(button.dataset.uiScale) === scale);
  });
}

function renderSeasonalEffects(theme, motion) {
  const effects = $("#seasonal-effects");
  const symbols = { spring:"🌸", summer:"☁️", autumn:"🍂", winter:"❄️" };

  if (motion === "full" && seasonalEffectMotion === "full") {
    if (theme !== seasonalEffectTheme) {
      effects.querySelectorAll(".seasonal-symbol").forEach(symbol => {
        symbol.textContent = symbols[theme] || "🌸";
      });
      seasonalEffectTheme = theme;
    }
    return;
  }
  if (motion === seasonalEffectMotion && motion !== "full") return;

  effects.replaceChildren();
  seasonalEffectMotion = motion;
  seasonalEffectTheme = theme;
  if (motion !== "full") return;

  for (let i = 0; i < 18; i++) {
    const symbol = document.createElement("span");
    symbol.className = "seasonal-symbol";
    symbol.textContent = symbols[theme] || "🌸";
    symbol.style.left = `${(i * 37) % 100}%`;
    symbol.style.setProperty("--duration", `${8 + (i % 7)}s`);
    symbol.style.setProperty("--drift", `${-40 + (i % 9) * 12}px`);
    symbol.style.animationDelay = `${-(i * 1.3)}s`;
    effects.appendChild(symbol);
  }
}

function syncAppearanceButtons() {
  const settings = storage.getSettings();
  $$("[data-theme]").forEach(button => button.classList.toggle("active", button.dataset.theme === (settings.theme || "spring")));
  $$("[data-mode]").forEach(button => button.classList.toggle("active", button.dataset.mode === (settings.mode || "light")));
  $$("[data-motion]").forEach(button => button.classList.toggle("active", button.dataset.motion === (settings.motion || "full")));
}

function setupImporter() {
  const input = $("#import-file");
  $("#pick-file-button").addEventListener("click", () => input.click());
  input.addEventListener("change", () => handleImportFiles(input.files));
  const zone = $("#drop-zone");
  ["dragenter","dragover"].forEach(name => zone.addEventListener(name, event => { event.preventDefault(); zone.classList.add("dragging"); }));
  ["dragleave","drop"].forEach(name => zone.addEventListener(name, event => { event.preventDefault(); zone.classList.remove("dragging"); }));
  zone.addEventListener("drop", event => handleImportFiles(event.dataTransfer.files));
}

let importedDraft = null;
async function handleImportFiles(files) {
  const file = files[0];
  if (!file) return;
  try {
    if (file.name.toLowerCase().endsWith(".json")) {
      importedDraft = await parseExamJSON(file);
    } else if (file.name.toLowerCase().endsWith(".docx")) {
      const parsed = await parseDocx(file);
      importedDraft = {
        schemaVersion:"1.0",
        meta:{ id:`docx-${Date.now()}`, title:file.name.replace(/\.docx$/i,""), subject:"Mixed", grade:"Lớp 12", durationMinutes:90, totalPoints:10, tags:["Imported","DOCX"] },
        passages:[], questions:[{ id:"q1", type:"mcq", prompt:"Câu hỏi được nhập tự động. Hãy chỉnh sửa text trước khi lưu.", options:["A","B","C","D"], key:"A", explanation:"" }]
      };
      $("#preview-text").value = parsed.text;
    } else {
      throw new Error("Chỉ hỗ trợ tệp .docx hoặc .json.");
    }
    if (!importedDraft?.meta || !Array.isArray(importedDraft.questions)) throw new Error("JSON không đúng schemaStudyHub.");
    const errors = validateExam(importedDraft);
    if (errors.length) throw new Error(`Đề nhập không hợp lệ:\n${errors.join("\n")}`);
    importedDraft.id = importedDraft.meta.id;
    $("#preview-panel").classList.remove("hidden");
    $("#preview-title").value = importedDraft.meta.title || "";
    $("#preview-subject").value = importedDraft.meta.subject || "Mixed";
  } catch (error) {
    $("#preview-panel").classList.add("hidden");
    toast(error.message);
  }
}

function setupImportActions() {
  $("#preview-title").addEventListener("input", event => { if (importedDraft) importedDraft.meta.title = event.target.value; });
  $("#preview-subject").addEventListener("change", event => { if (importedDraft) importedDraft.meta.subject = event.target.value; });
  $("#preview-save").addEventListener("click", async () => {
    if (!importedDraft) return toast("Chưa có dữ liệu để lưu.");
    try {
      const errors = validateExam(importedDraft);
      if (errors.length) throw new Error(`Đề nhập không hợp lệ:\n${errors.join("\n")}`);
      await storage.saveImportedExam(importedDraft);
      state.imported = await storage.getImportedExams();
      state.exams = [
        ...state.exams.filter(entry => !state.imported.some(item => item.meta.id === entry.id)),
        ...state.imported.map(exam => ({ id:exam.meta.id, meta:exam.meta, exam }))
      ];
      renderExamBank();
      toast("Đã lưu đề vào IndexedDB.");
    } catch (error) { toast(error.message); }
  });
  $("#preview-download").addEventListener("click", () => {
    if (!importedDraft) return toast("Chưa có dữ liệu để tải.");
    downloadExamJSON(importedDraft);
  });
}

function setupVault() {
  $("#vault-button").addEventListener("click", () => {
    showView("vault");
    const mistakes = storage.getState().mistakes || [];
    $("#vault-list").innerHTML = mistakes.length ? mistakes.map((mistake,index) => `<article class="vault-item"><strong>Lỗi ${index + 1}</strong><p>${escapeHTML(mistake.prompt || "")}</p><small>Đề: ${escapeHTML(mistake.examId)}</small></article>`).join("") : `<p>Chưa có câu sai.</p>`;
  });
  $("#vault-back").addEventListener("click", () => showView("home"));
}

function bindNavigation() {
  $$(".nav-item").forEach(button => button.addEventListener("click", () => showView(button.dataset.view)));
  $("#home-import-button").addEventListener("click", () => showView("import"));
  $("#menu-button").addEventListener("click", () => setSidebarOpen(true));
  $("#menu-close").addEventListener("click", () => setSidebarOpen(false, true));
  $("#sidebar-backdrop").addEventListener("click", () => setSidebarOpen(false, true));
  $("#workspace-back").addEventListener("click", () => { state.timer?.stop(); showView("home"); });
  $("#submit-exam").addEventListener("click", () => submitExam(false));
  $("#palette-toggle").addEventListener("click", () => {
    const palette = $("#question-palette");
    const isOpen = palette.classList.toggle("hidden") === false;
    $("#palette-toggle").setAttribute("aria-expanded", String(isOpen));
  });
  $("#continue-button").addEventListener("click", () => { if ($("#continue-button").dataset.resumeId) startExam($("#continue-button").dataset.resumeId, storage.getState().mode || "exam"); });
  $("#lightbox-close").addEventListener("click", () => $("#lightbox").classList.add("hidden"));
  $("#lightbox").addEventListener("click", event => { if (event.target === $("#lightbox")) $("#lightbox").classList.add("hidden"); });
  const mobileNavigation = window.matchMedia("(max-width: 900px)");
  const closeOnViewportChange = () => setSidebarOpen(false);
  if (mobileNavigation.addEventListener) mobileNavigation.addEventListener("change", closeOnViewportChange);
  else mobileNavigation.addListener(closeOnViewportChange);
  setSidebarOpen(false);
  let touchStart = null;
  document.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch") return;
    touchStart = { x:event.clientX, y:event.clientY, target:event.target };
  });
  document.addEventListener("pointerup", event => {
    const start = touchStart;
    touchStart = null;
    if (!start || !mobileNavigation.matches) return;
    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    if (Math.abs(deltaX) < 72 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return;

    const sidebar = $("#sidebar");
    if (sidebar.classList.contains("open")) {
      if (deltaX < 0 && start.x <= sidebar.getBoundingClientRect().right) setSidebarOpen(false, true);
      return;
    }
    if (start.x <= 24 && deltaX > 0) {
      setSidebarOpen(true);
      return;
    }
    const target = start.target instanceof Element ? start.target : null;
    if (!target?.closest("#workspace-view:not(.hidden) .question-card")) return;
    if (target.closest("button,input,select,textarea,a,[contenteditable='true'],.media-container,.passage-card,.question-palette")) return;
    moveQuestion(deltaX < 0 ? 1 : -1);
  });
  document.addEventListener("pointercancel", () => { touchStart = null; });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      if ($("#sidebar").classList.contains("open")) setSidebarOpen(false, true);
      else if (!$("#question-palette").classList.contains("hidden")) {
        $("#question-palette").classList.add("hidden");
        $("#palette-toggle").setAttribute("aria-expanded", "false");
      } else if (!$("#lightbox").classList.contains("hidden")) $("#lightbox").classList.add("hidden");
      else $("#appearance-popover").classList.add("hidden");
      return;
    }
    if (!$("#workspace-view").classList.contains("hidden")) {
      if (event.target instanceof Element && event.target.matches("input,textarea,select,[contenteditable='true']")) return;
      if (/^[1-4a-dA-D]$/.test(event.key)) {
        const cards = visibleQuestionCards();
        const card = cards.find(item => item === document.activeElement?.closest(".question-card")) || cards[0];
        if (!card) return;
        const key = /^[a-dA-D]$/.test(event.key) ? event.key.toUpperCase() : String.fromCharCode(64 + Number(event.key));
        card.querySelector(`[data-answer="${key}"]`)?.click();
      }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        moveQuestion(event.key === "ArrowRight" ? 1 : -1);
      }
    }
  });
  window.addEventListener("beforeunload", event => {
    if (state.activeExam && state.endTime && state.endTime > Date.now()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
}

async function init() {
  setupAppearance();
  setupImporter();
  setupImportActions();
  setupVault();
  bindNavigation();
  await loadExams();
  showView("home");
  renderVaultCount();
  $$(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.view === "home"));
}

init();
