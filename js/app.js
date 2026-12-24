import * as storage from "./storage.js";
import { escapeHTML, renderQuestion, setupLightbox, renderLatex } from "./renderer.js";
import { ExamTimer, gradeExam } from "./examEngine.js";
import { parseDocx, parseExamJSON, downloadExamJSON } from "./docxImporter.js";

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = {
  exams: [], imported: [], activeExam: null, mode: "exam",
  answers: {}, flags: {}, endTime: null, timer: null, practiceResults: {},
  grading: null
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
  let manifest;
  try {
    const response = await fetch(`./exams/index.json?v=${Date.now()}`);
    if (!response.ok) throw new Error(`Không tải được manifest (${response.status})`);
    manifest = await response.json();
  } catch (error) {
    toast(error.message || "Tệp danh sách đề thi không hợp lệ.");
    return [];
  }

  const exams = [];
  let skippedCount = 0;
  for (const entry of Array.isArray(manifest?.exams) ? manifest.exams : []) {
    try {
      const examResponse = await fetch(`./${entry.file}?v=${Date.now()}`);
      if (!examResponse.ok) throw new Error(`HTTP ${examResponse.status}`);
      const exam = JSON.parse(await examResponse.text());
      exams.push(exam);
    } catch (error) {
      skippedCount++;
      console.warn(`Bỏ qua đề "${entry?.file || "(không rõ tên)"}":`, error);
    }
  }
  if (skippedCount) toast(`Đã bỏ qua ${skippedCount} đề chưa có file hoặc lỗi định dạng.`);
  return exams;
}

async function loadExams() {
  const bundled = await fetchManifest();
  let imported = [];
  try { imported = await storage.getImportedExams(); }
  catch (error) { toast(error.message); }
  state.imported = imported;
  state.exams = [...bundled, ...imported];
  renderExamBank();
}

function subjectIcon(subject) {
  return ({ Mixed:"🧩", English:"🇬🇧", Physics:"⚡", Chemistry:"🧪", Mathematics:"📐", Vietnamese:"📖" })[subject] || "📚";
}

function subjectLabel(subject) {
  return ({ Mixed:"Tổng hợp", English:"Tiếng Anh", Physics:"Vật lý", Chemistry:"Hóa học", Mathematics:"Toán học", Vietnamese:"Ngữ văn", Imported:"Đã nhập" })[subject] || subject;
}

function renderExamGrid(container, exams) {
  container.innerHTML = exams.map(exam => {
    const meta = exam.meta || {};
    const subject = meta.subject || "Mixed";
    const count = (exam.questions || []).length;
    return `<article class="exam-card" data-subject="${escapeHTML(subject)}">
      <span class="exam-icon">${subjectIcon(subject)}</span>
      <h3>${escapeHTML(meta.title || "Đề không tên")}</h3>
      <div class="exam-meta">${count} câu · ${meta.durationMinutes || 90} phút · ${escapeHTML(meta.grade || "Lớp 12")}</div>
      <div class="tag-row">${(meta.tags || [subject]).map(tag => `<span class="tag">${escapeHTML(subjectLabel(tag))}</span>`).join("")}</div>
      <button class="button primary" type="button" data-start-exam="${escapeHTML(meta.id)}">Bắt đầu làm</button>
    </article>`;
  }).join("") || `<p class="muted">Chưa có đề thi.</p>`;
}

function renderExamBank(filter = "All") {
  const exams = filter === "All" ? state.exams : state.exams.filter(exam =>
    String(exam.meta?.subject || "Mixed").toLowerCase() === filter.toLowerCase()
  );
  renderExamGrid($("#exam-grid"), exams);
  renderExamGrid($("#practice-grid"), exams);
  renderExamGrid($("#exam-grid-mode"), exams);
  const subjects = ["All", "Mixed", "English", "Physics", "Chemistry", "Mathematics", "Vietnamese"];
  $("#subject-filters").innerHTML = subjects.map(subject => `<button class="filter-chip ${subject === filter ? "active" : ""}" type="button" data-filter="${subject}">${subject === "All" ? "Tất cả" : subjectLabel(subject)}</button>`).join("");
  $("[data-filter]").onclick = null;
  $$("#subject-filters [data-filter]").forEach(button => button.addEventListener("click", () => renderExamBank(button.dataset.filter)));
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
  const percent = Math.round(count / Math.max(1, exam.questions.length) * 100);
  $("#continue-title").textContent = exam.meta.title;
  $("#continue-progress").style.width = `${percent}%`;
  $("#continue-button").disabled = false;
  $("#continue-button").dataset.resumeId = examId;
}

function renderVaultCount() {
  const vault = storage.getState().mistakes || [];
  $("#vault-count").textContent = `${vault.length} lỗi cần ôn`;
}

function startExam(id, mode) {
  const exam = state.exams.find(item => item.meta.id === id);
  if (!exam) return toast("Không tìm thấy đề thi.");
  state.activeExam = exam;
  state.mode = mode;
  const saved = storage.getState();
  if (saved.activeExamId === id) {
    state.answers = saved.answers || {};
    state.flags = saved.flags || {};
    state.endTime = saved.endTime || null;
  } else {
    state.answers = {};
    state.flags = {};
    state.endTime = Date.now() + (exam.meta.durationMinutes || 90) * 60 * 1000;
  }
  state.practiceResults = {};
  state.grading = null;
  $("#question-palette").classList.add("hidden");
  $("#palette-toggle").setAttribute("aria-expanded", "false");
  persistActiveState();
  showView("workspace");
  renderWorkspace();
}

function persistActiveState() {
  if (!state.activeExam) return;
  storage.saveState({
    activeExamId: state.activeExam.meta.id,
    mode: state.mode,
    answers: state.answers,
    flags: state.flags,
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
                ${passage.media ? renderMedia(passage.media) : ""}
              </div>
            </section>`;
          pane.appendChild(currentPassageGroup);
        }
      }
    }
    const result = state.mode === "practice" ? state.practiceResults[question.id] : state.grading?.results?.[question.id];
    const questionCard = renderQuestion(question, index, state.answers, state.flags, state.mode, result);
    (currentPassageGroup || pane).appendChild(questionCard);
    lastPassageId = passageId;
  });
  renderLatex(pane);
  setupLightbox(pane);
  bindPassageActions(pane);
  renderExamSummary();
  renderPalette();
  startTimer();
  bindQuestionActions(pane);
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

  const questionCount = state.activeExam.questions.length;
  const maxPoints = Number(state.activeExam.meta.totalPoints) || questionCount;
  const ratio = questionCount ? Math.max(0, Math.min(1, state.grading.total / questionCount)) : 0;
  const score = Number((ratio * maxPoints).toFixed(1));
  const correctCount = Object.values(state.grading.results).filter(result => result.correct).length;
  const reviewCount = state.grading.mistakes.length;
  summary.innerHTML = `
    <div class="summary-header">
      <div>
        <p class="eyebrow">TỔNG KẾT BÀI THI</p>
        <h2 class="summary-title">Đã hoàn thành ${questionCount} câu hỏi</h2>
        <p class="summary-details">Đúng trọn vẹn ${correctCount} câu · ${reviewCount} câu cần ôn lại</p>
      </div>
      <div class="summary-score">${score} / ${maxPoints} điểm</div>
    </div>
    <div class="summary-progress" role="progressbar" aria-label="Tỷ lệ đạt" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}"><span style="width:${ratio * 100}%"></span></div>`;
  summary.classList.remove("hidden");
}

function renderMedia(media) {
  if (!media) return "";
  if (media.kind === "svg") {
    const svg = String(media.svg || media.content || "").replace(/<svg\b/i, '<svg preserveAspectRatio="xMidYMid meet"');
    return `<div class="media-container zoomable" data-kind="svg" style="aspect-ratio:${media.aspectRatio || "16/9"}">${svg}</div>`;
  }
  if (media.kind === "image_base64") return `<div class="media-container zoomable"><img src="data:${media.mimeType || "image/png"};base64,${media.data}" alt="${escapeHTML(media.alt || "")}"></div>`;
  if (media.kind === "image_url") return `<div class="media-container zoomable"><img src="${escapeHTML(media.url)}" alt="${escapeHTML(media.alt || "")}"></div>`;
  return "";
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
        target.closest(".option-row").querySelector(".option-btn").classList.toggle("struck");
      }
    });
    card.querySelector("[data-action='short']")?.addEventListener("input", event => {
      state.answers[questionId] = event.target.value;
      persistActiveState();
      renderPalette();
      if (state.mode === "practice") gradePracticeQuestion(question);
    });
  });
}

function updateOnlyQuestion(card, question) {
  const result = state.mode === "practice" ? state.practiceResults[question.id] : state.grading?.results?.[question.id];
  if (question.type === "mcq") {
    const selectedAnswer = state.answers[question.id];
    card.querySelectorAll(".option-btn[data-answer]").forEach(button => {
      button.classList.toggle("selected", button.dataset.answer === selectedAnswer);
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

  const questionBody = card.querySelector(".question-body");
  let explanation = questionBody.querySelector(".explanation");
  if (result?.explanation) {
    if (!explanation) {
      explanation = document.createElement("div");
      explanation.className = "explanation";
      questionBody.appendChild(explanation);
    }
    explanation.textContent = `Giải thích: ${result.explanation}`;
    renderLatex(explanation);
  } else {
    explanation?.remove();
  }
  renderPalette();
}

function gradePracticeQuestion(question) {
  const exam = { meta: state.activeExam.meta, questions: [question] };
  const grade = gradeExam(exam, state.answers);
  state.practiceResults[question.id] = grade.results[question.id];
  const card = $(`[data-question-id="${CSS.escape(question.id)}"]`);
  if (card) updateOnlyQuestion(card, question);
}

function renderPalette() {
  const palette = $("#question-palette");
  const questions = state.activeExam.questions || [];
  const answeredCount = questions.filter(question => {
    const answer = state.answers[question.id];
    return answer !== undefined && answer !== "" && (typeof answer !== "object" || Object.keys(answer).length > 0);
  }).length;
  $("#palette-count").textContent = `${answeredCount}/${questions.length}`;
  palette.innerHTML = questions.map((question, index) => {
    let status = "";
    if (state.flags[question.id]) status = "flagged";
    else if (state.answers[question.id] && (typeof state.answers[question.id] !== "object" || Object.keys(state.answers[question.id]).length)) status = "answered";
    else if (state.grading?.results?.[question.id]) status = state.grading.results[question.id].correct ? "correct" : "incorrect";
    return `<button class="palette-btn ${status}" type="button" data-palette-index="${index}" title="Câu ${index + 1}">${index + 1}</button>`;
  }).join("");
  palette.querySelectorAll("[data-palette-index]").forEach(button => button.addEventListener("click", () => {
    const card = $$(".question-card")[Number(button.dataset.paletteIndex)];
    if (card) scrollQuestionIntoView(card);
    palette.classList.add("hidden");
    $("#palette-toggle").setAttribute("aria-expanded", "false");
  }));
}

function scrollQuestionIntoView(card) {
  const headerBottom = $(".exam-header").getBoundingClientRect().bottom;
  const passage = card.closest(".passage-group")?.querySelector(".passage-card");
  const passageHeight = passage?.getBoundingClientRect().height || 0;
  card.style.scrollMarginTop = `${headerBottom + passageHeight + 12}px`;
  card.scrollIntoView({ behavior:"smooth", block:"start" });
}

function moveQuestion(step) {
  const cards = $$("#question-pane .question-card");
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
  if (!state.activeExam) return;
  state.timer?.stop();
  state.endTime = null;
  state.grading = gradeExam(state.activeExam, state.answers);
  const saved = storage.getState();
  saved.mistakes = [...(saved.mistakes || []), ...state.grading.mistakes];
  saved.activeExamId = null;
  storage.saveState(saved);
  renderWorkspace();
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
      await storage.saveImportedExam(importedDraft);
      state.imported = await storage.getImportedExams();
      state.exams = [...state.exams.filter(exam => !state.imported.some(item => item.meta.id === exam.meta.id)), ...state.imported];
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
        const cards = $$(".question-card");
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
