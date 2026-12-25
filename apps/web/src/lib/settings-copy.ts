import type { Copy } from "./copy";

/** Every sentence on the settings screens that set how the courier works. */
export const SETTINGS = {
  // The menu
  generalHint: [
    "اسم الشركة والمنطقة الزمنية واللغات",
    "Nom, fuseau horaire et langues",
    "Name, timezone and languages",
  ],
  operations: ["سير العمل", "Fonctionnement", "How you work"],
  operationsHint: [
    "أيام العمل والعطل وأسباب الفشل والمواعيد الموعودة",
    "Horaires, jours fériés, motifs d'échec et délais promis",
    "Working hours, holidays, failure reasons and promised times",
  ],
  optionsHint: [
    "تفعيل أو إيقاف الميزات",
    "Activer ou désactiver les fonctionnalités",
    "Turn features on or off",
  ],
  emailHint: [
    "إرسال الوثائق للتجار",
    "Envoi des documents aux expéditeurs",
    "Sending documents to merchants",
  ],
  templatesHint: [
    "نص الرسائل التي يقرأها العملاء",
    "Le texte des messages que vos clients reçoivent",
    "The message text your customers receive",
  ],
  zonesHint: ["المناطق الجغرافية للتوزيع", "Les territoires de livraison", "Delivery territories"],
  citiesHint: [
    "المدن المغطاة وتعريفة كل واحدة",
    "Les villes desservies et leur tarif",
    "Cities you serve and what each costs",
  ],

  save: ["حفظ", "Enregistrer", "Save"],
  saved: ["تم الحفظ.", "Enregistré.", "Saved."],

  // The week
  week: ["أيام العمل", "Semaine de travail", "Working week"],
  weekHint: [
    "تُحسب المواعيد الموعودة وإعادة المحاولة بساعات العمل هذه.",
    "Les délais promis et les nouvelles tentatives se comptent dans ces heures.",
    "Promised dates and new attempts are counted in these hours.",
  ],
  working: ["يوم عمل", "Travaillé", "Working"],
  opens: ["الفتح", "Ouverture", "Opens"],
  closes: ["الإغلاق", "Fermeture", "Closes"],

  // Holidays
  holidays: ["أيام العطل", "Jours fériés", "Holidays"],
  holidaysHint: [
    "لا توصيل ولا مواعيد في هذه الأيام. العطل الإسلامية تتغير كل سنة: أضفها هنا.",
    "Aucune livraison promise ces jours-là. Les fêtes religieuses changent chaque année : ajoutez-les ici.",
    "Nothing is promised on these days. Religious holidays move every year: add them here.",
  ],
  noHolidays: ["لا توجد عطل مسجلة.", "Aucun jour férié enregistré.", "No holidays recorded."],
  day: ["اليوم", "Jour", "Day"],
  occasion: ["المناسبة", "Occasion", "Occasion"],
  addHoliday: ["إضافة عطلة", "Ajouter un jour férié", "Add a holiday"],
  remove: ["حذف", "Retirer", "Remove"],

  // Failure reasons
  reasons: ["أسباب فشل التوصيل", "Motifs d'échec de livraison", "Why a delivery can fail"],
  reasonsHint: [
    "القائمة التي يختار منها السائق عند الباب.",
    "La liste que le chauffeur voit à la porte.",
    "The list a driver picks from at the door.",
  ],
  addReason: ["إضافة سبب", "Ajouter un motif", "Add a reason"],
  reasonCode: ["الرمز", "Code", "Code"],
  reasonCodeHint: [
    "بالحروف اللاتينية. لا يتغير بعد ذلك لأنه يُكتب في كل محاولة.",
    "Ne changera plus : il est écrit sur chaque tentative.",
    "It never changes afterwards: it is written on every attempt.",
  ],
  inArabic: ["بالعربية", "En arabe", "In Arabic"],
  inFrench: ["بالفرنسية", "En français", "In French"],
  inEnglish: ["بالإنجليزية", "En anglais", "In English"],
  fault: ["بسبب من", "Imputable à", "Whose doing"],
  order: ["الترتيب في القائمة", "Ordre dans la liste", "Place in the list"],
  after: ["بعد هذا السبب", "Après ce motif", "After this reason"],
  retry: ["نحاول من جديد", "On réessaie", "We try again"],
  goBack: ["يُعاد الطرد إلى التاجر", "Le colis repart chez l'expéditeur", "The parcel goes back"],
  shown: ["يظهر للسائق", "Proposé au chauffeur", "Offered to drivers"],
  retired: ["لم يعد مستعملًا", "Retiré de la liste", "No longer offered"],

  // Promises
  promises: ["المواعيد الموعودة", "Délais promis", "What each service promises"],
  promisesHint: [
    "بساعات العمل. الطرود المسجلة تحتفظ بموعدها.",
    "En heures ouvrées. Les colis déjà créés gardent leur date.",
    "In working hours. Parcels already created keep their date.",
  ],
  deliveryHours: [
    "ساعات العمل حتى التسليم",
    "Heures ouvrées pour livrer",
    "Working hours to deliver",
  ],
  retryHours: [
    "ساعات العمل قبل المحاولة التالية",
    "Heures ouvrées avant un nouvel essai",
    "Working hours before another try",
  ],
  attempts: ["عدد المحاولات", "Nombre d'essais", "Number of tries"],

  // Complaint deadlines
  deadlines: [
    "مهلة الرد على الشكاوى",
    "Délai de réponse aux réclamations",
    "Time to answer a complaint",
  ],
  deadlinesHint: [
    "بالساعات منذ التسجيل. بعدها تظهر الشكوى متأخرة.",
    "En heures depuis l'enregistrement. Passé ce délai, elle apparaît en retard.",
    "In hours from when it was recorded. After that it shows as overdue.",
  ],
} as const satisfies Record<string, Copy>;
