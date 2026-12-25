import type { Copy } from "./copy";

/** Every sentence on the recipients screens. */
export const RECIPIENTS = {
  recipients: ["المستلمون", "Destinataires", "Recipients"],
  search: ["اسم أو رقم هاتف", "Nom ou numéro de téléphone", "Name or phone number"],
  apply: ["بحث", "Rechercher", "Search"],
  blockedOnly: ["المحظورون فقط", "Bloqués seulement", "Blocked only"],
  empty: ["لا يوجد مستلمون هنا.", "Aucun destinataire ici.", "No recipients here."],

  name: ["الاسم", "Nom", "Name"],
  phone: ["الهاتف", "Téléphone", "Phone"],
  otherPhone: ["هاتف ثانٍ", "Autre téléphone", "Other phone"],
  shipments: ["الطرود", "Colis", "Parcels"],
  delivered: ["تم تسليمها", "Livrés", "Delivered"],
  failed: ["محاولات فاشلة", "Essais échoués", "Failed tries"],
  lastShipment: ["آخر طرد", "Dernier colis", "Last parcel"],
  blocked: ["محظور", "Bloqué", "Blocked"],
  seeParcels: ["عرض طروده", "Voir ses colis", "See their parcels"],
  book: ["دفتر المستلمين", "Carnet des destinataires", "Recipient book"],

  edit: ["تعديل", "Modifier", "Edit"],
  save: ["حفظ", "Enregistrer", "Save"],
  saved: ["تم الحفظ.", "Enregistré.", "Saved."],
  phoneFixed: [
    "رقم الهاتف هو هوية المستلم ولا يتغير.",
    "Le numéro identifie la personne : il ne se modifie pas.",
    "The phone number identifies the person, so it cannot be changed.",
  ],
  language: ["لغة الرسائل", "Langue des messages", "Language of messages"],
  notes: ["ملاحظات للسائق", "Consignes pour le chauffeur", "Notes for the driver"],
  notesHint: [
    "مثال: لا يرد قبل الخامسة مساءً",
    "Ex. : ne répond pas avant 17 h",
    "E.g. no answer before 5 pm",
  ],

  block: ["حظر المستلم", "Bloquer ce destinataire", "Block this recipient"],
  blockNote: [
    "لن يُقبل أي طرد جديد إليه. الطرود الحالية تستمر.",
    "Aucun nouveau colis ne sera accepté pour cette personne. Les colis en cours continuent.",
    "No new parcel will be accepted for this person. Parcels under way continue.",
  ],
  reason: ["السبب", "Motif", "Reason"],
  unblock: ["رفع الحظر", "Débloquer", "Unblock"],
} as const satisfies Record<string, Copy>;
