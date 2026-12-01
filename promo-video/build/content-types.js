// "כל סוגי הארונות" — showcase from real saved customer projects (not fresh empty builds).
// Captures: 1926×1276 presentation-mode editor shots; each type shown with doors on (a) and doors off (b).
{
const FEATS = ['ארון רגיל', 'ארון פינתי', 'חדר ארונות', 'ארון כביסה', 'ארון כניסה', 'ארון הזזה', 'מטבח', 'ארון טלוויזיה'];

window.CONTENT = {
  NAME: 'anycloset-cabinet-types',
  REC: 'SHOWCASE',
  VIEW_BG: '#eef1f5',
  RW: 1926,
  RH: 1276,
  FEATS,
  INTRO: {
    l1: 'כל סוגי הארונות', l2: '*בתוכנה אחת.*',
    sub: 'מארון בגדים ועד מטבח — הכל מתוכנן ב-AnyCloset3D',
    subP: 'מארון בגדים ועד מטבח<br>הכל מתוכנן ב-AnyCloset3D',
  },
  STEPS: [],
  REV: [
    { img: 'ty1a', dur: 1.5, n: 1, grp: 'regular', feats: [0] },
    { img: 'ty1b', dur: 1.7, n: 1, grp: 'regular' },
    { img: 'ty2a', dur: 1.5, n: 2, grp: 'corner', feats: [1] },
    { img: 'ty2b', dur: 1.7, n: 2, grp: 'corner' },
    { img: 'ty3a', dur: 1.5, n: 3, k: 0.84, grp: 'walkin', feats: [2] },
    { img: 'ty3b', dur: 1.7, n: 3, k: 0.84, grp: 'walkin' },
    { img: 'ty4a', dur: 1.5, n: 4, grp: 'laundry', feats: [3] },
    { img: 'ty4b', dur: 1.7, n: 4, grp: 'laundry' },
    { img: 'ty5a', dur: 1.5, n: 5, grp: 'entrance', feats: [4] },
    { img: 'ty5b', dur: 1.7, n: 5, grp: 'entrance' },
    { img: 'ty6a', dur: 1.5, n: 6, grp: 'sliding', feats: [5] },
    { img: 'ty6b', dur: 1.7, n: 6, grp: 'sliding' },
    { img: 'ty7a', dur: 1.5, n: 7, k: 0.9, grp: 'kitchen', feats: [6] },
    { img: 'ty7b', dur: 1.7, n: 7, k: 0.9, grp: 'kitchen' },
    { img: 'ty8a', dur: 1.5, n: 8, grp: 'tv', feats: [7] },
    { img: 'ty8b', dur: 2.6, n: 8, grp: 'tv' },
  ],
  PINS: [],
  REV_BLOCKS: [
    { from: [0], to: [2], kick: 'סוג 01', title: 'ארון *רגיל*', sub: 'דלתות ציר, מגירות, תלייה וסלסלי תיל — מפרויקט אמיתי.' },
    { from: [2], to: [4], kick: 'סוג 02', title: 'ארון *פינתי*', sub: 'שתי דפנות בזווית — כל סנטימטר בפינה מנוצל.' },
    { from: [4], to: [6], kick: 'סוג 03', title: 'חדר *ארונות*', sub: 'מערכת פתוחה עם מדפים, מגירות ומוטות תלייה.' },
    { from: [6], to: [8], kick: 'סוג 04', title: 'ארון *כביסה*', sub: 'מכונת כביסה ומייבש משולבים בתוך הארון, עם מגירות מתחתם.' },
    { from: [8], to: [10], kick: 'סוג 05', title: 'ארון *כניסה*', sub: 'כוורת צד פתוחה ואחסון סגור — לתיקים ולמפתחות.' },
    { from: [10], to: [12], kick: 'סוג 06', title: 'ארון *הזזה*', sub: 'דלתות הזזה בפרופיל — חלוקה פנימית מלאה מאחוריהן.' },
    { from: [12], to: [14], kick: 'סוג 07', title: '*מטבח*', sub: 'ארונות תחתונים, עליונים, תנור ומדיח — הכל באותו עורך.' },
    { from: [14], to: [15, 1.0], kick: 'סוג 08', title: 'ארון *טלוויזיה*', sub: 'נישה למסך ואחסון סגור מסביב — מפרויקט לקוח.' },
    { from: [15, 1.0], to: 'out', kick: 'סיכום', title: `${FEATS.length} *סוגי ארונות.* תוכנה אחת.`, sub: 'מתכננים, רואים בתלת-ממד ומתמחרים — הכל ב-AnyCloset3D.', sum: true },
  ],
};
}
