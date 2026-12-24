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
let seasonalEffectSignature = null;
let wallpaperObjectUrl = "";
let wallpaperBlobSignature = "";
let appliedWallpaper = null;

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
  if (view) view.classList.remove("hidden");
  $$(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.view === id));
  $("#sidebar").classList.remove("open");
}

async function fetchManifest() {
  try {
    const response = await fetch(`./exams/index.json?v=${Date.now()}`);
    if (!response.ok) throw new Error(`Không tải được manifest (${response.status})`);
    const manifest = await response.json();
    const exams = [];
    for (const entry of manifest.exams || []) {
      const examResponse = await fetch(`./${entry.file}?v=${Date.now()}`);
      if (!examResponse.ok) throw new Error(`Không tải được ${entry.file}`);
      const exam = await examResponse.json();
      exams.push(exam);
    }
    return exams;
  } catch (error) {
    toast(error.message || "Tệp exam JSON không hợp lệ.");
    return [];
  }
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
  const exams = filter === "All" ? state.exams : state.exams.filter(exam => (exam.meta?.subject || "Mixed") === filter);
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
  const workspace = $("#exam-workspace");
  const passageIds = [...new Set((exam.questions || []).map(question => question.passageId).filter(Boolean))];
  const passage = passageIds.length ? (exam.passages || []).find(item => item.id === passageIds[0]) : null;
  $("#passage-pane").classList.toggle("hidden", !passage);
  workspace.classList.toggle("split", Boolean(passage));
  if (passage) {
    $("#passage-pane").innerHTML = `<div class="passage-content"><h2>${escapeHTML(passage.title || "")}</h2><p>${escapeHTML(passage.content || "")}</p>${passage.media ? renderMedia(passage.media) : ""}</div>`;
  }

  const pane = $("#question-pane");
  pane.innerHTML = "";
  (exam.questions || []).forEach((question, index) => {
    const result = state.mode === "practice" ? state.practiceResults[question.id] : state.grading?.results?.[question.id];
    pane.appendChild(renderQuestion(question, index, state.answers, state.flags, state.mode, result));
  });
  renderLatex(pane);
  setupLightbox(pane);
  setupLightbox($("#passage-pane"));
  renderPalette();
  startTimer();
  bindQuestionActions(pane);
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

function bindQuestionActions(pane) {
  pane.querySelectorAll(".question-card").forEach(card => {
    const questionId = card.dataset.questionId;
    const question = state.activeExam.questions.find(item => item.id === questionId);
    card.addEventListener("click", event => {
      const target = event.target.closest("[data-action]");
      if (!target) return;
      const action = target.dataset.action;
      if (action === "mcq") {
        state.answers[questionId] = target.dataset.answer;
        updateOnlyQuestion(card, question);
        persistActiveState();
        if (state.mode === "practice") gradePracticeQuestion(question);
      } else if (action === "tf") {
        const row = target.closest(".tf-actions");
        const values = state.answers[questionId] || {};
        values[row.dataset.statement] = target.dataset.value === "true";
        state.answers[questionId] = values;
        updateOnlyQuestion(card, question);
        persistActiveState();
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
  const index = state.activeExam.questions.findIndex(item => item.id === question.id);
  const replacement = renderQuestion(question, index, state.answers, state.flags, state.mode, state.mode === "practice" ? state.practiceResults[question.id] : state.grading?.results?.[question.id]);
  card.replaceWith(replacement);
  setupLightbox(replacement);
  bindQuestionActions(replacement.parentElement);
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
  palette.innerHTML = (state.activeExam.questions || []).map((question, index) => {
    let status = "";
    if (state.flags[question.id]) status = "flagged";
    else if (state.answers[question.id] && (typeof state.answers[question.id] !== "object" || Object.keys(state.answers[question.id]).length)) status = "answered";
    else if (state.grading?.results?.[question.id]) status = state.grading.results[question.id].correct ? "correct" : "incorrect";
    return `<button class="palette-btn ${status}" type="button" data-palette-index="${index}" title="Câu ${index + 1}">${index + 1}</button>`;
  }).join("");
  palette.querySelectorAll("[data-palette-index]").forEach(button => button.addEventListener("click", () => {
    const card = $$(".question-card")[Number(button.dataset.paletteIndex)];
    card?.scrollIntoView({ behavior:"smooth", block:"start" });
  }));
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
  toast(auto ? "Hết giờ — bài thi đã được nộp." : `Đã nộp bài. Điểm: ${state.grading.total}/${state.grading.max}`);
}

function setupAppearance() {
  const settings = storage.getSettings();
  applyAppearance(settings);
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
}

function applyAppearance(settings) {
  const theme = settings.theme || "spring";
  const mode = settings.mode || "light";
  const motion = settings.motion || (matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : "full");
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

function renderSeasonalEffects(theme, motion) {
  const signature = `${theme}:${motion}`;
  if (signature === seasonalEffectSignature) return;
  seasonalEffectSignature = signature;
  const effects = $("#seasonal-effects");
  effects.replaceChildren();
  if (motion !== "full") return;
  const symbols = { spring:"🌸", summer:"☁️", autumn:"🍂", winter:"❄️" };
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
  $("#menu-button").addEventListener("click", () => $("#sidebar").classList.add("open"));
  $("#menu-close").addEventListener("click", () => $("#sidebar").classList.remove("open"));
  $("#workspace-back").addEventListener("click", () => { state.timer?.stop(); showView("home"); });
  $("#submit-exam").addEventListener("click", () => submitExam(false));
  $("#continue-button").addEventListener("click", () => { if ($("#continue-button").dataset.resumeId) startExam($("#continue-button").dataset.resumeId, storage.getState().mode || "exam"); });
  $("#lightbox-close").addEventListener("click", () => $("#lightbox").classList.add("hidden"));
  $("#lightbox").addEventListener("click", event => { if (event.target === $("#lightbox")) $("#lightbox").classList.add("hidden"); });
  document.addEventListener("keydown", event => {
    if (!$("#workspace-view").classList.contains("hidden")) {
      if (/^[1-4a-dA-D]$/.test(event.key)) {
        const cards = $$(".question-card");
        const card = cards.find(item => item === document.activeElement?.closest(".question-card")) || cards[0];
        if (!card) return;
        const key = /^[a-dA-D]$/.test(event.key) ? event.key.toUpperCase() : String.fromCharCode(64 + Number(event.key));
        card.querySelector(`[data-answer="${key}"]`)?.click();
      }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        const cards = $$(".question-card");
        const current = cards.findIndex(card => { const rect = card.getBoundingElement?.(); return false; });
        const index = Math.max(0, current + (event.key === "ArrowRight" ? 1 : -1));
        cards[index]?.scrollIntoView({ behavior:"smooth", block:"start" });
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
