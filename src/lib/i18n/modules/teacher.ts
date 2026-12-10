/** Module dictionary keys (three languages) — owned by the "teacher" build module.
 *  Only keys MISSING from the base dictionaries (ar/fr/en.ts) live here;
 *  base keys (tdash.*, att.*, gr.*, hw.*, obs.*, tt.*, common.*, nav.*) are
 *  reused as-is and are NOT duplicated. */
export const teacher: { ar: Record<string, string>; fr: Record<string, string>; en: Record<string, string> } = {
  ar: {
    // grade-entry screen
    "gr.enteredCount": "{n} من {total} تم إدخالها",
    "gr.existingAssessments": "التقويمات المسجلة",
    "gr.newAssessment": "تقويم جديد",
    // teacher timetable (module E may not be deployed yet)
    "tt.notAvailable": "الجدول الزمني غير متوفر بعد — أعد المحاولة لاحقًا",
    // observations page
    "obs.selectStudentFirst": "اختر تلميذًا لإضافة ملاحظة",
  },
  fr: {
    // grade-entry screen
    "gr.enteredCount": "{n} sur {total} saisis",
    "gr.existingAssessments": "Évaluations enregistrées",
    "gr.newAssessment": "Nouvelle évaluation",
    // teacher timetable (module E may not be deployed yet)
    "tt.notAvailable": "L’emploi du temps n’est pas encore disponible — réessayez plus tard",
    // observations page
    "obs.selectStudentFirst": "Sélectionnez un élève pour ajouter une observation",
  },
  en: {
    // grade-entry screen
    "gr.enteredCount": "{n} of {total} entered",
    "gr.existingAssessments": "Recorded assessments",
    "gr.newAssessment": "New assessment",
    // teacher timetable (module E may not be deployed yet)
    "tt.notAvailable": "The timetable is not available yet — try again later",
    // observations page
    "obs.selectStudentFirst": "Select a student to add an observation",
  },
};
