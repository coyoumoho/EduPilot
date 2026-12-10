/** Module dictionary keys (three languages) — owned by the "parent" build module.
 *  Only keys MISSING from the base dictionaries (ar/fr/en.ts) live here;
 *  base keys (pdash.*, ann.*, search.*, att.*, gr.*, hw.*, tt.*, fin.*, inv.*,
 *  pay.*, obs.*, common.*, nav.*) are reused as-is and are NOT duplicated. */
export const parent: { ar: Record<string, string>; fr: Record<string, string>; en: Record<string, string> } = {
  ar: {
    // parent dashboard extras
    "pdash.noSchedule": "لا توجد حصص اليوم",
    "pdash.noChildren": "لا يوجد أبناء مرتبطون بحسابك بعد",
    // parent grades page
    "pgrades.assessments": "التقييمات",
    "pgrades.bySubject": "حسب المادة",
    // homework due-soon badge
    "hw.dueSoon": "قريب الاستحقاق",
    // announcements management
    "ann.author": "المُعلِن",
    "ann.showExpired": "عرض المنتهية",
    "ann.expired": "منتهي",
    "ann.classRequired": "اختر القسم المستهدف بالإعلان",
  },
  fr: {
    // parent dashboard extras
    "pdash.noSchedule": "Aucun cours aujourd’hui",
    "pdash.noChildren": "Aucun enfant n’est encore associé à votre compte",
    // parent grades page
    "pgrades.assessments": "Évaluations",
    "pgrades.bySubject": "Par matière",
    // homework due-soon badge
    "hw.dueSoon": "À rendre bientôt",
    // announcements management
    "ann.author": "Auteur",
    "ann.showExpired": "Afficher les expirées",
    "ann.expired": "Expirée",
    "ann.classRequired": "Sélectionnez la classe ciblée par l’annonce",
  },
  en: {
    // parent dashboard extras
    "pdash.noSchedule": "No classes today",
    "pdash.noChildren": "No children are linked to your account yet",
    // parent grades page
    "pgrades.assessments": "Assessments",
    "pgrades.bySubject": "By subject",
    // homework due-soon badge
    "hw.dueSoon": "Due soon",
    // announcements management
    "ann.author": "Author",
    "ann.showExpired": "Show expired",
    "ann.expired": "Expired",
    "ann.classRequired": "Select the class targeted by this announcement",
  },
};
