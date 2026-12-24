export function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  })[char]);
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

function renderMedia(media) {
  if (!media) return "";
  const ratio = Number(media.aspectRatio) || 16 / 9;
  if (media.kind === "svg") {
    let svg = media.svg || media.content || "";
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

export function renderQuestion(question, index, answers, flags, mode, result = null) {
  const status = result ? (result.correct ? "correct" : "incorrect") : "";
  const answer = answers[question.id];
  const card = document.createElement("article");
  card.className = `question-card ${flags[question.id] ? "flagged" : ""} ${status}`;
  card.dataset.questionId = question.id;

  let body = "";
  if (question.type === "mcq") {
    body = `<div class="options">${(question.options || []).map((option, i) => {
      const key = String.fromCharCode(65 + i);
      return `<div class="option-row"><button class="option-btn ${answer === key ? "selected" : ""}" type="button" data-answer="${key}" data-action="mcq"><span class="option-key">${key}</span><span>${escapeHTML(option)}</span></button><button class="strike-toggle" type="button" data-action="strike" data-key="${key}" aria-label="Gạch tùy chọn ${key}">×</button></div>`;
    }).join("")}</div>`;
  } else if (question.type === "true_false") {
    body = `<div class="tf-grid">${(question.statements || []).map(statement => {
      const values = answer || {};
      return `<div class="tf-row"><span>${escapeHTML(statement.id || "")}</span><span>${escapeHTML(statement.text || "")}</span><div class="tf-actions" data-statement="${escapeHTML(statement.id || "")}">
        <button type="button" data-action="tf" data-value="true" class="${values[statement.id] === true ? "selected" : ""}">Đ</button>
        <button type="button" data-action="tf" data-value="false" class="${values[statement.id] === false ? "selected" : ""}">S</button>
      </div></div>`;
    }).join("")}</div>`;
  } else {
    body = `<input class="short-answer" type="text" value="${escapeHTML(answer || "")}" placeholder="Nhập đáp án..." data-action="short" autocomplete="off">`;
  }

  const explanation = mode === "practice" && result?.explanation
    ? `<div class="explanation">Giải thích: ${escapeHTML(result.explanation)}</div>` : "";

  card.innerHTML = `
    <div class="question-head"><span class="question-number">Câu ${index + 1}</span><button class="flag-button" type="button" data-action="flag">${flags[question.id] ? "⚑ Đã đánh dấu" : "⚐ Đánh dấu"}</button></div>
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
