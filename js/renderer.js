export function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[char]);
}

function normalizeDisplayAnswer(value) {
  return String(value ?? "").trim().replace(/\s+/g, "").replace(",", ".").replace(/\.$/, "");
}

export function renderLatex(container) {
  if (!container) return;
  if (window.renderMathInElement) {
    window.renderMathInElement(container, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "$", right: "$", display: false }
      ],
      throwOnError: false
    });
  } else if (window.katex) {
    const elements = container.querySelectorAll(".latex");
    elements.forEach(element => {
      try { window.katex.render(element.textContent, element, { throwOnError:false, displayMode:element.classList.contains("display") }); }
      catch (_) {}
    });
  }
}

function sanitizeSVG(source) {
  if (typeof source !== "string" || !source.trim()) return "";
  const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
  const root = parsed.documentElement;
  if (parsed.querySelector("parsererror") || root?.localName?.toLowerCase() !== "svg") return "";

  const elements = [root, ...root.querySelectorAll("*")];
  elements.forEach(element => {
    if (["script", "foreignobject"].includes(element.localName.toLowerCase())) {
      element.remove();
      return;
    }
    [...element.attributes].forEach(attribute => {
      if (/^on/i.test(attribute.name) || /(?:javascript|data)\s*:/i.test(attribute.value)) {
        element.removeAttribute(attribute.name);
      }
    });
  });
  return new XMLSerializer().serializeToString(root);
}

export function renderMedia(media) {
  if (!media) return "";
  const ratio = Number(media.aspectRatio) || 16 / 9;
  if (media.kind === "svg") {
    let svg = sanitizeSVG(media.svg || media.content || "");
    if (!svg) return "";
    svg = svg.replace(/<svg\b/i, '<svg preserveAspectRatio="xMidYMid meet"');
    svg = svg.replace(/<svg\b([^>]*)>/i, (match, attrs) => match.includes("viewBox") ? match : `<svg${attrs}>`);
    return `<div class="media-container zoomable" data-kind="svg" style="aspect-ratio:${ratio}" role="img">${svg}</div>`;
  }
  if (media.kind === "image_base64") {
    const src = media.data ? `data:${media.mimeType || "image/png"};base64,${media.data}` : "";
    return src ? `<div class="media-container zoomable" data-kind="image" style="aspect-ratio:${ratio}"><img src="${escapeHTML(src)}" alt="${escapeHTML(media.alt || "Hình minh họa")}"></div>` : "";
  }
  if (media.kind === "image_url" && media.url) {
    return `<div class="media-container zoomable" data-kind="image" style="aspect-ratio:${ratio}"><img src="${escapeHTML(media.url)}" alt="${escapeHTML(media.alt || "Hình minh họa")}"></div>`;
  }
  return "";
}

export function renderQuestion(question, index, answers, flags, mode, result = null, eliminated = {}, lockedReview = false) {
  const status = result?.status || (result ? (result.correct ? "correct" : "incorrect") : "");
  const reviewLocked = Boolean(lockedReview || (result && mode !== "practice"));
  const answer = answers[question.id];
  const card = document.createElement("article");
  card.className = `question-card ${flags[question.id] ? "flagged" : ""} ${status}`;
  card.dataset.questionId = question.id;

  let body = "";
  if (question.type === "mcq") {
    body = `<div class="options">${(question.options || []).map((option, i) => {
      const key = String.fromCharCode(65 + i);
      const selected = answer === key;
      const isCorrect = key === String(question.key || "").toUpperCase();
      const isEliminated = Boolean(eliminated[question.id]?.[key]);
      const feedback = result ? [
        isCorrect ? `<span class="answer-badge correct-badge">✓ Đáp án đúng</span>` : "",
        selected ? `<span class="answer-badge ${isCorrect ? "correct-badge" : "selected-badge"}">${isCorrect ? "✓" : "✕"} Bạn chọn</span>` : "",
        isEliminated ? `<span class="answer-badge eliminated-badge">Đã loại</span>` : ""
      ].join("") : "";
      return `<div class="option-row ${isEliminated ? "eliminated" : ""}"><button class="option-btn ${selected ? "selected" : ""} ${isEliminated ? "struck" : ""}" type="button" data-answer="${key}" data-action="mcq" ${reviewLocked ? "disabled" : ""}><span class="option-key">${key}</span><span class="option-text">${escapeHTML(option)}</span>${feedback}</button><button class="strike-toggle ${reviewLocked ? "review-hidden" : ""}" type="button" data-action="strike" data-key="${key}" aria-label="Loại tùy chọn ${key}" aria-pressed="${isEliminated}" ${reviewLocked ? "disabled" : ""}>×</button></div>`;
    }).join("")}</div>`;
  } else if (question.type === "true_false") {
    body = `<div class="tf-grid">${(question.statements || []).map(statement => {
      const values = answer || {};
      const selected = values[statement.id];
      const feedback = result ? `<span class="answer-badge correct-badge">✓ Đáp án đúng: ${statement.answer ? "Đúng" : "Sai"}</span>${selected !== undefined ? `<span class="answer-badge ${selected === statement.answer ? "correct-badge" : "selected-badge"}">${selected === statement.answer ? "✓" : "✕"} Bạn chọn: ${selected ? "Đúng" : "Sai"}</span>` : `<span class="answer-badge unanswered-badge">Chưa trả lời</span>`}` : "";
      return `<div class="tf-row"><span>${escapeHTML(statement.id || "")}</span><span>${escapeHTML(statement.text || "")}</span><div class="tf-actions" data-statement="${escapeHTML(statement.id || "")}">
        <button type="button" data-action="tf" data-value="true" class="${selected === true ? "selected" : ""}" ${reviewLocked ? "disabled" : ""}>Đ</button>
        <button type="button" data-action="tf" data-value="false" class="${selected === false ? "selected" : ""}" ${reviewLocked ? "disabled" : ""}>S</button>
      </div><div class="statement-feedback">${feedback}</div></div>`;
    }).join("")}</div>`;
  } else if (question.type === "short_answer") {
    const answerMode = question.answerMode === "ordered_indices" ? "ordered_indices" : "numeric_value";
    const inputmode = answerMode === "ordered_indices" ? "numeric" : "decimal";
    const expected = [...new Set([question.numericValue, question.answer, ...(question.accept || []), ...(question.accepted || [])]
      .filter(value => value !== undefined && value !== null).map(normalizeDisplayAnswer))].join(" / ");
    const review = result
      ? `<div class="short-review"><span>Đáp án của bạn: <strong>${escapeHTML(normalizeDisplayAnswer(answer) || "—")}</strong></span><span>Đáp án đúng: <strong>${escapeHTML(expected || "—")}</strong></span></div>`
      : "";
    body = `<input class="short-answer" type="text" value="${escapeHTML(answer || "")}" placeholder="Nhập đáp án..." data-action="short" data-answer-mode="${answerMode}" inputmode="${inputmode}" maxlength="4" autocomplete="off" ${reviewLocked ? "disabled" : ""}>${review}`;
  }

  const explanation = result?.explanation
    ? `<div class="explanation">Giải thích: ${escapeHTML(result.explanation)}</div>` : "";
  const statusLabel = {
    correct: "✓ Đúng", incorrect: "✕ Sai", partial: "◐ Đúng 1 phần", unanswered: "— Chưa làm"
  }[status] || "";

  card.innerHTML = `
    <div class="question-head"><span class="question-number">Câu ${index + 1}</span><div class="question-head-actions">${statusLabel ? `<span class="question-status ${status}">${statusLabel}</span>` : ""}<button class="flag-button" type="button" data-action="flag">${flags[question.id] ? "⚑ Đã đánh dấu" : "⚐ Đánh dấu"}</button></div></div>
    <div class="question-body"><p>${escapeHTML(question.prompt || "")}</p>${renderMedia(question.media)}${body}${explanation}</div>`;
  renderLatex(card);
  return card;
}

export function setupLightbox(root) {
  root.querySelectorAll(".zoomable").forEach(media => {
    media.addEventListener("click", () => {
      const lightbox = document.getElementById("lightbox");
      const content = document.getElementById("lightbox-content");
      content.replaceChildren(media.cloneNode(true));
      lightbox.classList.remove("hidden");
    });
  });
}
