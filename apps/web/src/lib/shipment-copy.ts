import type { Copy } from "./copy";

/** Every sentence on the parcel screens. */
export const SHIPMENTS = {
  tracking: ["رقم التتبع", "N° de suivi", "Tracking number"],
  recipient: ["المستلم", "Destinataire", "Recipient"],
  trackingPage: ["صفحة تتبع المستلم", "Page de suivi du destinataire", "Recipient's tracking page"],
  sender: ["المرسل", "Expéditeur", "Sender"],
  merchant: ["التاجر", "Commerçant", "Merchant"],
  phone: ["الهاتف", "Téléphone", "Phone"],
  call: ["اتصال", "Appeler", "Call"],
  address: ["العنوان", "Adresse", "Address"],
  city: ["المدينة", "Ville", "City"],
  accessNotes: ["إرشادات الوصول", "Indications d'accès", "How to find it"],
  accessNotesHint: [
    "الطابق، المدخل، علامة مميزة…",
    "Étage, entrée, point de repère…",
    "Floor, entrance, a landmark…",
  ],
  cod: ["المبلغ المطلوب", "Montant à encaisser", "Cash to collect"],
  codHint: [
    "اتركه فارغًا إذا لم يكن هناك تحصيل.",
    "Laissez vide s'il n'y a rien à encaisser.",
    "Leave empty when there is nothing to collect.",
  ],
  createdAt: ["أُنشئ في", "Créé le", "Created"],
  search: [
    "رقم التتبع أو الاسم أو الهاتف أو المرجع",
    "N° de suivi, nom, téléphone ou référence",
    "Tracking number, name, phone or reference",
  ],
  allStatuses: ["كل الحالات", "Tous les statuts", "Every status"],
  allMerchants: ["كل التجار", "Tous les commerçants", "Every merchant"],
  apply: ["عرض", "Afficher", "Show"],
  empty: [
    "لا يوجد طرد يطابق هذا البحث.",
    "Aucun colis ne correspond à cette recherche.",
    "No parcel matches this search.",
  ],

  // Entering one by hand
  create: ["طرد جديد", "Nouveau colis", "New parcel"],
  save: ["حفظ الطرد", "Enregistrer le colis", "Save the parcel"],
  chooseMerchant: ["اختر التاجر", "Choisir le commerçant", "Choose the merchant"],
  merchantHint: [
    "اسم المرسل وهاتفه وعنوان الاستلام تأتي من ملف التاجر.",
    "Le nom, le téléphone et l'adresse de ramassage viennent de la fiche du commerçant.",
    "The sender's name, phone and pickup address come from the merchant's record.",
  ],
  altPhone: ["هاتف ثانٍ", "Deuxième téléphone", "Second phone"],
  reference: ["مرجع التاجر", "Référence du commerçant", "Merchant's reference"],
  weight: ["الوزن", "Poids", "Weight"],
  weightInGrams: ["الوزن (غرام)", "Poids (grammes)", "Weight (grams)"],
  boxes: ["عدد القطع", "Nombre de colis", "Number of boxes"],
  service: ["نوع الخدمة", "Service", "Service"],

  // One parcel
  details: ["التفاصيل", "Détails", "Details"],
  whereNow: ["أين هو الآن", "Où il se trouve", "Where it is now"],
  heldBy: ["في عهدة", "Détenu par", "Held by"],
  route: ["الجولة", "Tournée", "Route"],
  driver: ["السائق", "Chauffeur", "Driver"],
  stop: ["المحطة", "Arrêt", "Stop"],
  attempts: ["المحاولات", "Tentatives", "Attempts"],
  promised: ["التسليم قبل", "À livrer avant", "Deliver by"],
  codStatus: ["حالة المبلغ", "Encaissement", "Cash"],
  journey: ["المراحل", "Étapes", "Legs"],
  history: ["السجل", "Historique", "History"],
  synced: ["وصلنا", "Reçu", "Synced"],
  offline: ["دون اتصال", "hors ligne", "offline"],

  // Proof of delivery
  proof: ["إثبات التسليم", "Preuve de livraison", "Proof of delivery"],
  receivedBy: ["استلمه", "Reçu par", "Received by"],
  proofType: ["نوع الإثبات", "Type de preuve", "Kind of proof"],
  capturedAt: ["وقت التسجيل", "Enregistrée le", "Recorded"],
  distance: ["المسافة عن العنوان", "Distance de l'adresse", "Distance from the address"],
  signature: ["التوقيع", "Signature", "Signature"],
  photo: ["الصورة", "Photo", "Photo"],
  imagePending: [
    "الصورة لم تصل بعد من هاتف السائق.",
    "L'image n'est pas encore arrivée du téléphone du chauffeur.",
    "The picture has not arrived from the driver's phone yet.",
  ],
  imageRefused: [
    "رُفضت الصورة عند التحقق منها.",
    "L'image a été refusée à la vérification.",
    "The picture was refused when it was checked.",
  ],

  // Decisions
  actions: ["إجراءات", "Actions", "Actions"],
  reason: ["السبب", "Motif", "Reason"],
  startReturn: ["إرجاع إلى التاجر", "Retourner au commerçant", "Return to the merchant"],
  startReturnNote: [
    "لن يُسلَّم الطرد بعد ذلك، ولن يُحصَّل مبلغه.",
    "Le colis ne sera plus livré et son montant ne sera pas encaissé.",
    "The parcel will no longer be delivered and its cash will not be collected.",
  ],
  completeReturn: [
    "تأكيد الإرجاع إلى التاجر",
    "Confirmer la remise au commerçant",
    "Confirm it is back with the merchant",
  ],
  returnReceivedBy: [
    "استلمه عند التاجر",
    "Reçu chez le commerçant par",
    "Received at the merchant by",
  ],
  cancel: ["إلغاء الطرد", "Annuler le colis", "Cancel the parcel"],
  cancelNote: [
    "لا يمكن التراجع عن الإلغاء.",
    "Une annulation est définitive.",
    "A cancellation cannot be undone.",
  ],
} as const satisfies Record<string, Copy>;
