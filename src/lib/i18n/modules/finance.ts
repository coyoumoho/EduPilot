/**
 * Finance module dictionary — NEW keys only.
 * The base dictionaries (dictionaries/{ar,fr,en}.ts) already contain the bulk of
 * the finance vocabulary (fin.*, fees.*, inv.*, pay.*, exp.*, print.*); only
 * keys missing there are declared here, in all three languages.
 */
export const finance: { ar: Record<string, string>; fr: Record<string, string>; en: Record<string, string> } = {
  ar: {
    "inv.generateConfirm": "توليد فواتير {month}؟ ستُنشأ فاتورة واحدة لكل تلميذ نشط لا يتوفر على فاتورة لهذه الفترة بعد.",
    "pay.openInvoices": "الفواتير المفتوحة",
    "pay.autoAllocate": "تخصيص تلقائي — الفواتير الأقدم أولاً",
    "pay.noOpenInvoices": "لا توجد فواتير مفتوحة لهذا التلميذ",
    "pay.allocations": "التخصيصات",
    "pay.suggestedFor": "التخصيص المقترح",
    "fin.outstandingByClass": "الأرصدة غير المسددة حسب القسم",
    "fin.document": "المستند",
  },
  fr: {
    "inv.generateConfirm": "Générer les factures de {month} ? Une facture sera créée pour chaque élève actif n’en ayant pas encore une pour cette période.",
    "pay.openInvoices": "Factures ouvertes",
    "pay.autoAllocate": "Répartition automatique — factures les plus anciennes d’abord",
    "pay.noOpenInvoices": "Aucune facture ouverte pour cet élève",
    "pay.allocations": "Répartitions",
    "pay.suggestedFor": "Répartition proposée",
    "fin.outstandingByClass": "Impayés par classe",
    "fin.document": "Document",
  },
  en: {
    "inv.generateConfirm": "Generate invoices for {month}? One invoice is created for every active student who does not already have one for this period.",
    "pay.openInvoices": "Open invoices",
    "pay.autoAllocate": "Automatic allocation — oldest invoices first",
    "pay.noOpenInvoices": "No open invoices for this student",
    "pay.allocations": "Allocations",
    "pay.suggestedFor": "Suggested allocation",
    "fin.outstandingByClass": "Outstanding by class",
    "fin.document": "Document",
  },
};
