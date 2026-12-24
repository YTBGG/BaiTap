const SETTINGS_KEY = "studyhub_settings";
const STATE_KEY = "studyhub_state";
const DB_NAME = "studyhub-db";

export function getSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return { uiScale: 1 };
    const scale = Number(stored.uiScale);
    return {
      ...stored,
      uiScale: Number.isFinite(scale) ? Math.min(1.25, Math.max(0.75, scale)) : 1
    };
  } catch {
    return { uiScale: 1 };
  }
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function getState() {
  try { return JSON.parse(localStorage.getItem(STATE_KEY)) || {}; }
  catch { return {}; }
}

export function saveState(state) {
  localStorage.setItem(STATE_KEY, JSON.stringify(state));
}

export function openDB() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) return reject(new Error("IndexedDB không được hỗ trợ"));
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("exams")) db.createObjectStore("exams", { keyPath: "id" });
      if (!db.objectStoreNames.contains("wallpapers")) db.createObjectStore("wallpapers");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveImportedExam(exam) {
  const id = exam?.meta?.id;
  if (!id) throw new Error("Đề nhập cần có meta.id để đồng bộ khóa lưu trữ.");
  const synchronizedExam = { ...exam, id };
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("exams", "readwrite");
    tx.objectStore("exams").put(synchronizedExam);
    tx.oncomplete = () => resolve(synchronizedExam);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getImportedExams() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("exams", "readonly");
    const request = tx.objectStore("exams").getAll();
    request.onsuccess = () => resolve((request.result || []).map(exam => ({
      ...exam, id: exam.meta?.id || exam.id
    })));
    request.onerror = () => reject(request.error);
  });
}

export async function saveWallpaperBlob(blob) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("wallpapers", "readwrite");
    tx.objectStore("wallpapers").put(blob, "custom");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getWallpaper() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("wallpapers", "readonly");
    const request = tx.objectStore("wallpapers").get("custom");
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}
