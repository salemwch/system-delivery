import type { Copy } from "./copy";

/** Every sentence on the hub screens. */
export const CUSTODY = {
  code: ["البيان", "Manifeste", "Manifest"],
  type: ["النوع", "Type", "Type"],
  from: ["من", "De", "From"],
  to: ["إلى", "Vers", "To"],
  vehicle: ["المركبة", "Véhicule", "Vehicle"],
  driver: ["السائق", "Chauffeur", "Driver"],
  recipient: ["المستلم", "Destinataire", "Recipient"],
  city: ["المدينة", "Ville", "City"],
  parcels: ["الطرود", "Colis", "Parcels"],
  differences: ["الفروقات", "Écarts", "Differences"],
  openedAt: ["فُتح في", "Ouvert le", "Opened"],
  sealedAt: ["خُتم في", "Scellé le", "Sealed"],
  sentAt: ["غادر في", "Parti le", "Left"],
  receivedAt: ["استُلم في", "Reçu le", "Received"],
  closedAt: ["أُغلق في", "Clôturé le", "Closed"],
  allTypes: ["كل الأنواع", "Tous les types", "Every type"],
  allStatuses: ["كل الحالات", "Tous les statuts", "Every status"],
  show: ["عرض", "Afficher", "Show"],
  open: ["فتح", "Ouvrir", "Open"],
  scanManifest: [
    "امسح رمز البيان أو اكتبه",
    "Scannez ou saisissez un code de manifeste",
    "Scan or type a manifest code",
  ],
  unknownCode: [
    "لا يوجد بيان بهذا الرمز.",
    "Aucun manifeste ne porte ce code.",
    "No manifest has this code.",
  ],
  empty: ["لا توجد بيانات.", "Aucun manifeste.", "No manifests."],
  back: ["كل البيانات", "Tous les manifestes", "All manifests"],

  // Arrivals
  arrivals: ["وصول الطرود", "Arrivées au hub", "Hub arrivals"],
  arrivalsHint: [
    "للطرود التي يعيدها السائقون أو التجار دون بيان: امسح كل طرد عند دخوله.",
    "Pour les colis rapportés sans manifeste, par un chauffeur ou un commerçant : scannez chaque colis à l'entrée.",
    "For parcels brought in without a manifest, by a driver or a merchant: scan each one as it comes in.",
  ],
  noHub: [
    "لا يوجد مركز نشط. أضف مركزًا أولًا.",
    "Aucun hub actif. Créez d'abord un hub.",
    "There is no active hub. Add one first.",
  ],

  // Opening one
  create: ["بيان جديد", "Nouveau manifeste", "New manifest"],
  createSubmit: ["فتح البيان", "Ouvrir le manifeste", "Open the manifest"],
  LINEHAUL_HINT: [
    "شحنة تنتقل من مركز إلى آخر.",
    "Un chargement qui part d'un hub vers un autre.",
    "A load going from one hub to another.",
  ],
  DISPATCH_HINT: [
    "طرود يعدّها السائق ويوقّع عليها قبل جولته.",
    "Les colis qu'un chauffeur compte et prend en charge avant sa tournée.",
    "Parcels a driver counts and takes before a route.",
  ],
  RETURN_HINT: [
    "طرود لم تُسلَّم ويعيدها السائق إلى المركز.",
    "Les colis non livrés qu'un chauffeur rapporte au hub.",
    "Undelivered parcels a driver brings back to the hub.",
  ],
  TRANSFER_HINT: [
    "نقل ظرفي، مع وجهة أو بدونها.",
    "Un déplacement ponctuel, avec ou sans destination.",
    "A one-off move, with or without a destination.",
  ],
  noDestination: ["داخل المركز نفسه", "Dans le même hub", "Within the same hub"],
  unknownYet: ["غير محدد بعد", "Pas encore connu", "Not known yet"],
  chooseHub: ["اختر المركز", "Choisir un hub", "Choose a hub"],
  chooseDriver: ["اختر السائق", "Choisir un chauffeur", "Choose a driver"],

  // Filling, sealing, sending
  load: ["تحميل الطرود", "Charger les colis", "Load parcels"],
  loadHint: [
    "امسح كل طرد أثناء تحميله.",
    "Scannez chaque colis au moment de le charger.",
    "Scan each parcel as it is loaded.",
  ],
  remove: ["إزالة", "Retirer", "Take off"],
  seal: ["ختم البيان", "Sceller le manifeste", "Seal the manifest"],
  sealNote: [
    "بعد الختم لا يمكن إضافة أي طرد أو إزالته.",
    "Une fois scellé, on ne peut plus ajouter ni retirer de colis.",
    "Once sealed, no parcel can be added or taken off.",
  ],
  send: ["تسجيل المغادرة", "Enregistrer le départ", "Record the departure"],
  sendHint: [
    "عندما تغادر المركبة المركز.",
    "Quand le véhicule quitte le hub.",
    "When the vehicle leaves the hub.",
  ],

  // Receiving
  receive: ["استلام الطرود", "Réceptionner les colis", "Receive the parcels"],
  receiveHint: [
    "امسح كل طرد يصل فعلًا، حتى غير المتوقع.",
    "Scannez chaque colis réellement arrivé, même inattendu.",
    "Scan every parcel that really arrived, even one nobody expected.",
  ],
  finish: ["إنهاء الاستلام", "Terminer la réception", "Finish receiving"],
  finishNote: [
    "ستُسجَّل الطرود غير الممسوحة كمفقودة:",
    "Les colis non scannés seront déclarés manquants :",
    "Parcels not scanned will be recorded as missing:",
  ],
  waitingFor: [
    "بانتظار الاستلام في الوجهة.",
    "En attente de réception à destination.",
    "Waiting to be received at the destination.",
  ],
  explain: ["ما الذي حدث؟", "Que s'est-il passé ?", "What happened?"],
  explained: ["حفظ التوضيح", "Enregistrer l'explication", "Save the explanation"],
  unexpectedNote: [
    "عند الحفظ يُسجَّل هذا الطرد في هذا المركز.",
    "À l'enregistrement, ce colis sera inscrit dans ce hub.",
    "Saving books this parcel in at this hub.",
  ],
  close: ["إغلاق البيان", "Clôturer le manifeste", "Close the manifest"],

  // The scanner box
  scan: ["رقم الطرد", "N° du colis", "Parcel number"],
  scanHint: [
    "قارئ الباركود يكتب هنا، أو اكتب الرقم واضغط Enter.",
    "La douchette écrit ici ; sinon, tapez le numéro puis Entrée.",
    "A barcode scanner types here, or type the number and press Enter.",
  ],
  record: ["تسجيل", "Enregistrer", "Record"],
  accepted: ["تم", "Enregistré", "Recorded"],
} as const satisfies Record<string, Copy>;
