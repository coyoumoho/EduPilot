/**
 * Module dictionary keys (three languages) — owned by the "people" build module.
 * Only NEW keys missing from the base dictionaries (src/lib/i18n/dictionaries/*.ts)
 * live here; the base already provides parents.*, teachers.*, users.*, set.*,
 * audit.*, backup.* core labels.
 */
export const people: { ar: Record<string, string>; fr: Record<string, string>; en: Record<string, string> } = {
  ar: {
    // parents — additions
    "parents.noParents": "لا يوجد أولياء أمر",
    "parents.export": "تصدير CSV",
    "parents.detail": "ملف ولي الأمر",
    "parents.account": "الحساب",
    "parents.noAccount": "لا يوجد حساب بعد",
    "parents.primary": "أساسي",
    "parents.financialResp": "مسؤول ماليًا",
    "parents.unlink": "إلغاء الربط",
    "parents.unlinkConfirm": "إلغاء ربط {name} بهذا ولي الأمر؟",
    "parents.accountFor": "حساب الدخول",

    // teachers — additions
    "teachers.noTeachers": "لا يوجد مدرسون",
    "teachers.export": "تصدير CSV",
    "teachers.detail": "ملف المدرّس",
    "teachers.account": "الحساب",
    "teachers.noAccount": "لا يوجد حساب بعد",
    "teachers.accountUsername": "اسم مستخدم الحساب",
    "teachers.accountPassword": "كلمة المرور الأولية",
    "teachers.removeAssignment": "إزالة",

    // users — additions
    "users.count": "{n} مستخدمًا",
    "users.activate": "تنشيط",
    "users.deactivate": "إيقاف",
    "users.linkedProfile": "الملف المرتبط",
    "users.weakPassword": "يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.",

    // settings — additions
    "set.langNote": "اللغة الافتراضية تُطبَّق على الجلسات الجديدة؛ استخدم مبدّل اللغة في الشريط العلوي لتغيير واجهتك الحالية.",
    "set.invalidValue": "الرجاء إدخال قيم صحيحة.",
    "set.demoSeedNote": "يمكن تحميل البيانات التجريبية مرة أخرى من صفحة الإعداد.",
    "set.systemTools": "أدوات النظام",

    // audit — additions
    "audit.filterAction": "الإجراء يحتوي على…",
    "audit.filterEntity": "الكيان",
    "audit.id": "المعرّف",
    "audit.system": "النظام",
    "audit.count": "{n} سجلًا",

    // backup — additions
    "backup.chooseFile": "اختيار ملف النسخة الاحتياطية (.json)",
    "backup.restoreNow": "استعادة الآن",
    "backup.restoreConfirm": "استعادة هذه النسخة الاحتياطية الآن؟ سيتم استبدال جميع البيانات الحالية.",
    "backup.containsHashes": "يحتوي ملف النسخة الاحتياطية على بصمات كلمات المرور (bcrypt) وليس النص الصريح أبدًا. احتفظ به في مكان آمن.",
  },
  fr: {
    // parents — ajouts
    "parents.noParents": "Aucun parent trouvé",
    "parents.export": "Exporter CSV",
    "parents.detail": "Fiche parent",
    "parents.account": "Compte",
    "parents.noAccount": "Aucun compte pour le moment",
    "parents.primary": "Principal",
    "parents.financialResp": "Responsable financier",
    "parents.unlink": "Détacher",
    "parents.unlinkConfirm": "Détacher {name} de ce parent ?",
    "parents.accountFor": "Compte de connexion",

    // teachers — ajouts
    "teachers.noTeachers": "Aucun enseignant trouvé",
    "teachers.export": "Exporter CSV",
    "teachers.detail": "Fiche enseignant",
    "teachers.account": "Compte",
    "teachers.noAccount": "Aucun compte pour le moment",
    "teachers.accountUsername": "Nom d’utilisateur du compte",
    "teachers.accountPassword": "Mot de passe initial",
    "teachers.removeAssignment": "Retirer",

    // users — ajouts
    "users.count": "{n} utilisateurs",
    "users.activate": "Activer",
    "users.deactivate": "Désactiver",
    "users.linkedProfile": "Profil lié",
    "users.weakPassword": "Le mot de passe doit contenir au moins 6 caractères.",

    // settings — ajouts
    "set.langNote": "La langue par défaut s’applique aux nouvelles sessions ; utilisez le sélecteur de la barre supérieure pour changer votre interface actuelle.",
    "set.invalidValue": "Veuillez saisir des valeurs valides.",
    "set.demoSeedNote": "Les données de démonstration peuvent être rechargées depuis la page d’installation.",
    "set.systemTools": "Outils système",

    // audit — ajouts
    "audit.filterAction": "L’action contient…",
    "audit.filterEntity": "Entité",
    "audit.id": "ID",
    "audit.system": "Système",
    "audit.count": "{n} entrées",

    // backup — ajouts
    "backup.chooseFile": "Choisir un fichier de sauvegarde (.json)",
    "backup.restoreNow": "Restaurer maintenant",
    "backup.restoreConfirm": "Restaurer cette sauvegarde maintenant ? TOUTES les données actuelles seront remplacées.",
    "backup.containsHashes": "Le fichier de sauvegarde contient des empreintes de mots de passe (bcrypt), jamais de mots de passe en clair. Conservez-le en lieu sûr.",
  },
  en: {
    // parents — additions
    "parents.noParents": "No parents found",
    "parents.export": "Export CSV",
    "parents.detail": "Parent profile",
    "parents.account": "Account",
    "parents.noAccount": "No account yet",
    "parents.primary": "Primary",
    "parents.financialResp": "Financially responsible",
    "parents.unlink": "Unlink",
    "parents.unlinkConfirm": "Unlink {name} from this parent?",
    "parents.accountFor": "Sign-in account",

    // teachers — additions
    "teachers.noTeachers": "No teachers found",
    "teachers.export": "Export CSV",
    "teachers.detail": "Teacher profile",
    "teachers.account": "Account",
    "teachers.noAccount": "No account yet",
    "teachers.accountUsername": "Account username",
    "teachers.accountPassword": "Initial password",
    "teachers.removeAssignment": "Remove",

    // users — additions
    "users.count": "{n} users",
    "users.activate": "Activate",
    "users.deactivate": "Deactivate",
    "users.linkedProfile": "Linked profile",
    "users.weakPassword": "The password must be at least 6 characters long.",

    // settings — additions
    "set.langNote": "The default language applies to new sessions; use the language switcher in the top bar to change your current interface.",
    "set.invalidValue": "Please enter valid values.",
    "set.demoSeedNote": "Demo data can be loaded again from the setup page.",
    "set.systemTools": "System tools",

    // audit — additions
    "audit.filterAction": "Action contains…",
    "audit.filterEntity": "Entity",
    "audit.id": "ID",
    "audit.system": "System",
    "audit.count": "{n} entries",

    // backup — additions
    "backup.chooseFile": "Choose backup file (.json)",
    "backup.restoreNow": "Restore now",
    "backup.restoreConfirm": "Restore this backup now? ALL current data will be replaced.",
    "backup.containsHashes": "The backup file contains password hashes (bcrypt), never plaintext passwords. Keep it in a safe place.",
  },
};
