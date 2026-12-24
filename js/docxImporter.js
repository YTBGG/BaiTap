export async function parseDocx(file) {
  if (!window.mammoth) throw new Error("Mammoth.js chưa sẵn sàng");
  const arrayBuffer = await file.arrayBuffer();
  const result = await window.mammoth.convertToHtml({ arrayBuffer });
  return {
    html: result.value,
    text: result.value.replace(/<[^>]+>/g, "\n").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim()
  };
}

export async function parseExamJSON(file) {
  const text = await file.text();
  try { return JSON.parse(text); }
  catch (_) { throw new Error("Tệp JSON bị lỗi cú pháp. Hãy kiểm tra dấu ngoặc và escaped LaTeX."); }
}

export function downloadExamJSON(exam) {
  const blob = new Blob([JSON.stringify(exam, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${exam.meta?.id || "exam"}-${Date.now()}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
