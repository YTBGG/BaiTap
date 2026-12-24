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
    const store = tx.objectStore("exams");
    const request = store.getAll();
    request.onsuccess = () => {
      for (const record of request.result || []) {
        if (record.id !== id && record.meta?.id === id) store.delete(record.id);
      }
      store.put(synchronizedExam);
    };
    request.onerror = () => reject(request.error || new Error("Không đọc được đề đã lưu."));
    tx.oncomplete = () => resolve(synchronizedExam);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Không thể cập nhật đề đã lưu."));
  });
}

export async function getImportedExams() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("exams", "readwrite");
    const store = tx.objectStore("exams");
    const request = store.getAll();
    let imported = [];
    request.onsuccess = () => {
      const records = request.result || [];
      const canonical = new Map(records
        .filter(record => record.meta?.id && record.id === record.meta.id)
        .map(record => [record.meta.id, record]));
      const deduplicated = new Map(canonical);
      for (const record of records) {
        const id = record.meta?.id || record.id;
        if (record.meta?.id && record.id !== id) {
          store.delete(record.id);
          if (!canonical.has(id)) {
            const migrated = { ...record, id };
            store.put(migrated);
            canonical.set(id, migrated);
            deduplicated.set(id, migrated);
          }
        } else if (!deduplicated.has(id)) {
          deduplicated.set(id, record);
        }
      }
      imported = [...deduplicated.values()];
    };
    request.onerror = () => reject(request.error || new Error("Không đọc được đề đã lưu."));
    tx.oncomplete = () => resolve(imported);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Không thể đồng bộ ID đề đã lưu."));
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
