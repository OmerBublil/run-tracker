# סרטון הדמו

הסרטון נוצר מתוך האפליקציה האמיתית, על נתוני הדגמה (לא הנתונים שלך):

```bash
npx tsx video/narrate.ts   # קריינות: כל משפט בקובץ, בקול Ava של macOS
npx tsx video/record.ts    # צילום: שרתי הדגמה + Chrome, כ-3.5 דקות בזמן אמת
npx tsx video/build.ts     # הרכבה: ffmpeg, וידאו + קריינות + מוזיקה
```

- התסריט, הכותרות והטקסטים: `video/scenes.ts` (וגרסה קריאה ב-`script.md`).
- התוצאה: `video/out/Run Tracker demo.mp4`, וגם גרסה בלי מוזיקה.
- קול טוב יותר: הגדרות מערכת ← נגישות ← תוכן מדובר ← קול המערכת ← ניהול קולות ← להוריד את **Ava (Premium)**, ואז להריץ שוב את שלושת השלבים. הסקריפט בוחר אותו לבד.
- דרוש: ffmpeg (`brew install ffmpeg`) ו-Google Chrome.
