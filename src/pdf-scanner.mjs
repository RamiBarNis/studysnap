/* Client-side PDF exercise scanner using bundled Mozilla PDF.js (runs 100% in browser). */
import * as pdfjsLib from 'pdfjs-dist';
import { itemsToLines, parseExercisesFromPages, extractExercisesFromText } from './pdf-exercises.mjs';

try {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', import.meta.url).toString();
} catch (_) {
  /* Fallback if import.meta.url is unavailable. */
}

const MAX_PAGES = 30;

async function extractPagesFromBuffer(buffer) {
  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0
  });
  let doc = null;
  try {
    doc = await loadingTask.promise;
    const count = Math.min(doc.numPages || 0, MAX_PAGES);
    const pages = [];
    for (let p = 1; p <= count; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      pages.push(itemsToLines(content.items));
      if (typeof page.cleanup === 'function') page.cleanup();
    }
    return pages;
  } finally {
    if (doc && typeof doc.destroy === 'function') {
      try { await doc.destroy(); } catch (_) { /* ignore cleanup error */ }
    }
  }
}

export async function scanBlob(blob, fallbackText = '') {
  if (!blob || typeof blob.arrayBuffer !== 'function') {
    return extractExercisesFromText(fallbackText);
  }
  const buffer = await blob.arrayBuffer();
  const pages = await extractPagesFromBuffer(buffer);
  return parseExercisesFromPages(pages, fallbackText);
}

export async function scanTask(task, attachmentsApi) {
  if (!task || !attachmentsApi || typeof attachmentsApi.list !== 'function') {
    return { exercises: [], sourceFileName: '' };
  }
  const files = await attachmentsApi.list(task.id);
  const pdfs = (Array.isArray(files) ? files : []).filter(file => {
    if (!file || !file.blob) return false;
    const type = String(file.blob.type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    return type === 'application/pdf' || name.endsWith('.pdf');
  });

  for (const file of pdfs) {
    try {
      const exercises = await scanBlob(file.blob, task.description || '');
      if (exercises.length > 0) {
        return { exercises, sourceFileName: file.name || '' };
      }
    } catch (_) {
      /* Continue to next PDF if one is unreadable/encrypted. */
    }
  }

  const fallback = extractExercisesFromText(task.description || '');
  return { exercises: fallback, sourceFileName: '' };
}

const api = {
  scanBlob,
  scanTask,
  extractExercisesFromText,
  parseExercisesFromPages
};

if (typeof window !== 'undefined') {
  window.StudyBrainPdfScanner = api;
}

export default api;
