const { test } = require('node:test');
const assert = require('node:assert/strict');

test('parses explicit Hebrew questions, skips ungraded items and Part B practice sections', async () => {
  const { parseExercisesFromPages } = await import('../src/pdf-exercises.mjs');

  // Combinatorics 4 style (Word RTL with ungraded Q0)
  const comb = parseExercisesFromPages([[
    'תרגיל 4 בקומבינטוריקה תשפז',
    'שאלה 0 (לא תיבדק)',
    'שאלה 1',
    'שאלה 2',
    'שאלה 3',
    'שאלה 4',
    'אתגר – לא לבדיקה: כעת יש 200 כדורים'
  ]]);
  assert.deepEqual(comb, ['שאלה 1', 'שאלה 2', 'שאלה 3', 'שאלה 4']);

  // Linear Algebra 6 style (LaTeX visual-LTR + Part B not for submission)
  const lin = parseExercisesFromPages([[
    'אוניברסיטת בר־אילן | אלגברה לינארית להנדסה 83-110',
    'מטלה 6: בסיס, ממד ומרחבי מטריצות',
    'חלק א׳: שאלות להגשה',
    'הוכיחו כי הקבוצה B היא בסיס שאלה 1.',
    'מצאו בסיס ל-U שאלה 2.',
    'מצאו בסיס לתת־המרחב שאלה 3.',
    'מצאו בסיס וממד שאלה 4.',
    'מצאו מטריצה A שאלה 5.',
    'חלק ב׳: תרגילים נוספים לתרגול )לא להגשה(',
    'נתונה הקבוצה שאלה 6.',
    'יהי V שאלה 7.'
  ]]);
  assert.deepEqual(lin, ['שאלה 1', 'שאלה 2', 'שאלה 3', 'שאלה 4', 'שאלה 5']);
});

test('parses numbered top-level physics/algebra questions and ignores programming spec sections', async () => {
  const { parseExercisesFromPages } = await import('../src/pdf-exercises.mjs');

  const phys = parseExercisesFromPages([[
    'פיזיקה 1 2025-2026',
    'תרגיל בית 3:',
    '1 . חרוז קטן בעל מסה m חופשי להחליק על מוט דק.',
    '2 . תפוח בעל מסה m נופל דרך צנצנת דבש.',
    '3 . גוף נקודתי בעל מסה m נמצא במיקום x.',
    '4 . מסה נעה במעגל על גבי שולחן חסר חיכוך.',
    '5 . שתי מסות קשורות בקפיץ.',
    '6 . שתי מסות תלויות על קפיץ.'
  ]]);
  assert.deepEqual(phys, ['תרגיל 1', 'תרגיל 2', 'תרגיל 3', 'תרגיל 4', 'תרגיל 5', 'תרגיל 6']);

  const spec = parseExercisesFromPages([[
    'תרגיל הגשה מספר 3',
    '1 . מטרת התרגיל',
    '2 . תיאור התרגיל',
    '3 . סדר הקלט המדויק',
    '4 . פורמט הפלט המדויק',
    '5 . מגבלות והנחיות כתיבה',
    '6 . דוגמאות הרצה',
    '7 . מקרי קצה',
    '8 . הגשה'
  ]]);
  assert.deepEqual(spec, []);
});

test('parses bullet exercise references and fallback instruction ranges', async () => {
  const { parseExercisesFromPages, extractExercisesFromText } = await import('../src/pdf-exercises.mjs');

  const sw4 = parseExercisesFromPages([[
    'תרגיל הגשה 4',
    '• תרגיל 3 מהתרגיל העצמי:',
    '• תרגיל 4 מהתרגיל העצמי:'
  ]]);
  assert.deepEqual(sw4, ['תרגיל 3', 'תרגיל 4']);

  assert.deepEqual(extractExercisesFromText('חלק א׳, שאלות 1–5, להגשה עם נימוק.'), ['שאלה 1', 'שאלה 2', 'שאלה 3', 'שאלה 4', 'שאלה 5']);
  assert.deepEqual(extractExercisesFromText('פתרונות לתרגילים 3 ו־4 על סדרת קולץ'), ['תרגיל 3', 'תרגיל 4']);
  assert.deepEqual(extractExercisesFromText('שש שאלות על חוקי ניוטון'), ['שאלה 1', 'שאלה 2', 'שאלה 3', 'שאלה 4', 'שאלה 5', 'שאלה 6']);
});
