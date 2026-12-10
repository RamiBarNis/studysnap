/* Pure PDF text -> exercise checklist parser (Hebrew & English university assignments). */

const BIDI_RE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

const SKIP_SECTION_RE = /(?:חלק\s*ב[׳']?|תרגילים\s*נוספים|תרגול\s*עצמי|לא\s*להגשה|לא\s*יי?בדקו?|רשות\s*בלבד)/;
const NON_GRADED_LINE_RE = /(?:לא\s*ת[יי]?בדק|לא\s*לבדיקה|לא\s*להגשה|חימום|אתגר\s*[–-]\s*לא|תרגיל\s*חימום)/;
const TITLE_EX_RE = /(?:תרגיל\s*(?:בית|הגשה|כיתה)|תרגיל\s*\d+\s*(?:בקורס|ב[א-ת]{3,}|שיעורי\s*בית|–|-|—|:)|שיעורי\s*בית|מטלה\s*\d+|סמסטר\s*[אב]|אוניברסיטת)/;
const SPEC_HEADING_RE = /^(?:מטרת\s*התרגיל|תיאור\s*התרגיל|סדר\s*הקלט|פורמט\s*הפלט|מגבלות\s*והנחיות|דוגמאות\s*הרצה|מקרי\s*קצה|הגשה|הנחיות\s*הגשה|הורידו\s*את|העלו\s*את|הוסיפו\s*בהערות|אין\s*לשנות\s*את|בפונקציה\s+int\b|כללי\s*הגשה)/;

function cleanLine(line) {
  return String(line || '')
    .replace(BIDI_RE, '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactHebrew(line) {
  return line.replace(/\s+/g, '');
}

function isStopSectionHeader(line) {
  const compact = compactHebrew(line);
  if (line.length > 90) return false;
  if (/^חלקב[׳']?:?/.test(compact) && /(?:לאלהגשה|לתרגול|נוספים)/.test(compact)) return true;
  if (/^תרגיליםנוספיםלתרגול/.test(compact) && /לאלהגשה/.test(compact)) return true;
  if (/^שאלותנוספות/.test(compact) && /(?:לאלהגשה|לתרגול)/.test(compact)) return true;
  return false;
}

function isNonGradedLine(line) {
  const compact = compactHebrew(line);
  return NON_GRADED_LINE_RE.test(line) ||
    /(?:לאתיבדק|לאיבדק|לאלבדיקה|לאלהגשה|תרגילחימום|תרגיליחימום)/.test(compact);
}

/**
 * Reconstruct clean visual lines from pdf.js getTextContent() items.
 */
export function itemsToLines(items) {
  if (!Array.isArray(items) || !items.length) return [];
  const rows = [];
  for (const item of items) {
    if (!item || typeof item.str !== 'string') continue;
    const str = item.str.replace(BIDI_RE, '');
    if (!str.trim()) continue;
    const tr = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    const x = Number(tr[4]) || 0;
    const y = Number(tr[5]) || 0;
    const h = Math.abs(Number(tr[3]) || Number(tr[0]) || 10);
    const tol = Math.max(3, h * 0.45);
    let row = rows.find(r => Math.abs(r.y - y) <= tol);
    if (!row) {
      row = { y, items: [] };
      rows.push(row);
    }
    row.items.push({ x, str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map(row => {
    // Keep reading order (pdf.js delivers logical order on RTL pages, or visual X order)
    // Join items while preserving spaces cleanly
    const text = row.items.map(it => it.str).join(' ');
    return cleanLine(text);
  }).filter(Boolean);
}

function extractExplicitQuestions(pagesLines) {
  const shaalaNums = new Set();
  const targilNums = new Set();
  const bulletTargilNums = new Set();
  const engNums = new Set();
  let stopped = false;

  for (let pIdx = 0; pIdx < pagesLines.length && !stopped; pIdx++) {
    const lines = pagesLines[pIdx];
    for (let lIdx = 0; lIdx < lines.length; lIdx++) {
      const line = lines[lIdx];
      const compact = compactHebrew(line);

      // Stop if we hit a "Part B: extra practice (not for submission)" section AFTER finding questions
      if ((shaalaNums.size > 0 || targilNums.size > 0) && isStopSectionHeader(line)) {
        stopped = true;
        break;
      }

      if (isNonGradedLine(line)) continue;

      // Bullet-referenced exercises (e.g. "• תרגיל 3 מהתרגיל העצמי")
      const bulletMatch = line.match(/^[•●▪\-*]\s*תרגיל\s*(\d{1,2})\b/);
      if (bulletMatch) {
        const n = Number(bulletMatch[1]);
        if (n >= 1 && n <= 60) bulletTargilNums.add(n);
        continue;
      }

      // Skip obvious top-of-page document titles / headers
      const isHeaderLine = lIdx <= 2 && (TITLE_EX_RE.test(line) || /שיעוריבית/.test(compact));
      if (isHeaderLine) continue;

      // Explicit Hebrew "שאלה N" at start OR end of visual-LTR line ("שאלה 1.", "... שאלה 1.") OR LaTeX reversed ("1 שאלה", ".1 שאלה")
      let m = line.match(/^(?:שאלה)\s*(\d{1,2})(?:\s*[.):–-]|$)/);
      if (!m) m = line.match(/(?:^|\s)שאלה\s*(\d{1,2})\s*[.):]?\s*$/);
      if (!m) m = line.match(/(?:^|\s)[.)]?\s*(\d{1,2})\s*[.)]?\s*שאלה\s*$/);
      if (!m) m = compact.match(/^(?:שאלה(\d{1,2})[.):]?|\.?(\d{1,2})\.?שאלה)$/);
      if (m) {
        const n = Number(m[1] || m[2]);
        if (n >= 1 && n <= 60) shaalaNums.add(n);
        continue;
      }

      // Explicit Hebrew "תרגיל N" as a standalone heading (or end of visual-LTR line)
      let tm = line.match(/^תרגיל\s*(\d{1,2})\s*[.):]?\s*$/);
      if (!tm) tm = line.match(/^[.)]?\s*(\d{1,2})\s*[.)]?\s*תרגיל\s*$/);
      if (!tm) tm = line.match(/^תרגיל\s*(\d{1,2})\s*[.)]\s+\S/);
      if (!tm) tm = line.match(/(?:^|\s)תרגיל\s*(\d{1,2})\s*[.):]\s*$/);
      if (tm && !TITLE_EX_RE.test(line)) {
        const n = Number(tm[1]);
        if (n >= 1 && n <= 60) targilNums.add(n);
        continue;
      }

      // English "Question N" / "Exercise N" / "Problem N"
      const em = line.match(/^(?:Question|Exercise|Problem|Q)\s*#?\s*(\d{1,2})(?:\s*[.):–-]|$)/i);
      if (em) {
        const n = Number(em[1]);
        if (n >= 1 && n <= 60) engNums.add(n);
      }
    }
  }

  // Pick the strongest explicit group
  if (shaalaNums.size >= 2) {
    return Array.from(shaalaNums).sort((a, b) => a - b).map(n => `שאלה ${n}`);
  }
  if (targilNums.size >= 2) {
    return Array.from(targilNums).sort((a, b) => a - b).map(n => `תרגיל ${n}`);
  }
  if (bulletTargilNums.size >= 2) {
    return Array.from(bulletTargilNums).sort((a, b) => a - b).map(n => `תרגיל ${n}`);
  }
  if (engNums.size >= 2) {
    return Array.from(engNums).sort((a, b) => a - b).map(n => `תרגיל ${n}`);
  }
  return [];
}

function extractNumberedTopLevel(pagesLines) {
  const candidates = [];
  let specMatches = 0;
  let stopped = false;

  for (let pIdx = 0; pIdx < pagesLines.length && !stopped; pIdx++) {
    const lines = pagesLines[pIdx];
    for (let lIdx = 0; lIdx < lines.length; lIdx++) {
      const line = lines[lIdx];
      if (candidates.length > 0 && isStopSectionHeader(line)) {
        stopped = true;
        break;
      }
      if (isNonGradedLine(line)) continue;

      // Match "1 . Text" or "1. Text" or "1) Text", but NOT "1.1 ." or pure numbers like "19 ."
      const m = line.match(/^(\d{1,2})\s*[.)]\s+(.+)$/);
      if (!m) continue;
      // Exclude decimal subsections like "1.1" where the original line started with \d+\.\d+
      if (/^\d+\.\d+/.test(line)) continue;

      const n = Number(m[1]);
      const rest = m[2].trim();
      if (n < 1 || n > 40) continue;
      if (rest.length < 4) continue;
      if (SPEC_HEADING_RE.test(rest)) {
        specMatches++;
        continue;
      }
      // Exclude lines that are obviously math formulas or page numbers
      if (/^[\d\s.,+\-*/=<>()]+$/.test(rest)) continue;
      candidates.push({ n, rest });
    }
  }

  // If this looks like a programming specification document (e.g. "1. מטרת התרגיל", "2. תיאור התרגיל"...), don't fake numbered exercises
  if (specMatches >= 2) return [];

  // Build clean strictly increasing sequence starting from 1
  const seq = [];
  let expected = 1;
  for (const c of candidates) {
    if (c.n === expected) {
      seq.push(c.n);
      expected++;
    } else if (c.n === expected + 1 && seq.length >= 2) {
      // Allow a single skipped number if OCR/layout dropped one, fill or keep
      seq.push(c.n);
      expected = c.n + 1;
    }
  }

  if (seq.length >= 2) {
    return seq.map(n => `תרגיל ${n}`);
  }
  return [];
}

/**
 * Fallback parser from assignment description/instructions text (e.g. "שאלות 1–5", "תרגילים 3 ו־4", "שש שאלות").
 */
export function extractExercisesFromText(text) {
  if (!text || typeof text !== 'string') return [];
  const clean = cleanLine(text);

  // Range: "שאלות 1–5" / "תרגילים 1-6"
  const rangeMatch = clean.match(/(שאלות|תרגילים)\s*(\d{1,2})\s*[–\-־עד]+\s*(\d{1,2})/);
  if (rangeMatch) {
    const label = rangeMatch[1] === 'שאלות' ? 'שאלה' : 'תרגיל';
    const start = Number(rangeMatch[2]);
    const end = Number(rangeMatch[3]);
    if (start >= 1 && end > start && end - start <= 50) {
      const out = [];
      for (let i = start; i <= end; i++) out.push(`${label} ${i}`);
      return out;
    }
  }

  // Pair: "תרגילים 3 ו־4" / "שאלות 1 ו-2"
  const pairMatch = clean.match(/(שאלות|תרגילים)\s*(\d{1,2})\s*ו[־\-]?\s*(\d{1,2})/);
  if (pairMatch) {
    const label = pairMatch[1] === 'שאלות' ? 'שאלה' : 'תרגיל';
    const a = Number(pairMatch[2]);
    const b = Number(pairMatch[3]);
    if (a >= 1 && b >= 1 && a !== b && a <= 50 && b <= 50) {
      return [a, b].sort((x, y) => x - y).map(n => `${label} ${n}`);
    }
  }

  // Hebrew word count: "שש שאלות", "חמש שאלות", "ארבע שאלות", ...
  const words = {
    'שתי': 2, 'שני': 2, 'שלוש': 3, 'שלושה': 3, 'ארבע': 4, 'ארבעה': 4,
    'חמש': 5, 'חמישה': 5, 'שש': 6, 'שישה': 6, 'שבע': 7, 'שבעה': 7,
    'שמונה': 8, 'תשע': 9, 'תשעה': 9, 'עשר': 10, 'עשרה': 10
  };
  const wordMatch = clean.match(/(שתי|שני|שלוש|שלושה|ארבע|ארבעה|חמש|חמישה|שש|שישה|שבע|שבעה|שמונה|תשע|תשעה|עשר|עשרה)\s+(שאלות|תרגילים)/);
  if (wordMatch) {
    const count = words[wordMatch[1]];
    const label = wordMatch[2] === 'שאלות' ? 'שאלה' : 'תרגיל';
    return Array.from({ length: count }, (_, i) => `${label} ${i + 1}`);
  }

  return [];
}

/**
 * Main entry point: given an array of pages (each page is an array of text lines),
 * plus optional fallback instruction text, returns an array of exercise labels.
 */
export function parseExercisesFromPages(pagesLines, fallbackText = '') {
  const normalized = (Array.isArray(pagesLines) ? pagesLines : []).map(page =>
    (Array.isArray(page) ? page : String(page || '').split(/\r?\n/)).map(cleanLine).filter(Boolean)
  );

  const explicit = extractExplicitQuestions(normalized);
  if (explicit.length >= 2) return explicit;

  const numbered = extractNumberedTopLevel(normalized);
  if (numbered.length >= 2) return numbered;

  const fromText = extractExercisesFromText(fallbackText);
  if (fromText.length >= 2) return fromText;

  return [];
}
