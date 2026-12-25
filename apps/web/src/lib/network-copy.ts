import type { Copy } from "./copy";

/** Every sentence on the hub screens. */
export const NETWORK = {
  back: ["كل المراكز", "Tous les hubs", "All hubs"],
  empty: ["لا توجد مراكز بعد.", "Aucun hub pour l'instant.", "No hubs yet."],
  add: ["إضافة مركز", "Ajouter un hub", "Add a hub"],
  name: ["الاسم", "Nom", "Name"],
  code: ["الرمز", "Code", "Code"],
  codeHint: [
    "قصير، ويظهر على البيانات. مثال: TUN",
    "Court, il figure sur les manifestes. Exemple : TUN",
    "Short, printed on manifests. For example: TUN",
  ],
  type: ["النوع", "Type", "Type"],
  address: ["العنوان", "Adresse", "Address"],
  city: ["المدينة", "Ville", "City"],
  position: ["الموقع على الخريطة", "Position sur la carte", "Position on the map"],
  positionHint: [
    "الصق رابط خرائط جوجل أو الإحداثيات. منه تُحسب أقرب المسافات.",
    "Collez un lien Google Maps ou des coordonnées. Les distances se calculent d'ici.",
    "Paste a Google Maps link or coordinates. Distances are measured from here.",
  ],
  timezone: ["المنطقة الزمنية", "Fuseau horaire", "Time zone"],
  parent: ["يتبع مركز", "Rattaché à", "Sits under"],
  noParent: ["مستقل", "Indépendant", "On its own"],
  edit: ["تعديل", "Modifier", "Edit"],
  save: ["حفظ", "Enregistrer", "Save"],
  saved: ["تم الحفظ.", "Enregistré.", "Saved."],
  opening: ["التشغيل", "Ouverture", "Opening"],
  close: ["إغلاق المركز", "Fermer le hub", "Close the hub"],
  closeNote: [
    "ممكن فقط عندما يخلو من الطرود والبيانات والنقد. يمكن فتحه من جديد.",
    "Possible seulement quand il ne reste ni colis, ni manifeste, ni argent. Il pourra rouvrir.",
    "Only possible once no parcel, manifest or cash is left. It can open again.",
  ],
  reopen: ["إعادة الفتح", "Rouvrir le hub", "Reopen the hub"],
  map: ["عرض على الخريطة", "Voir sur la carte", "See on the map"],
} as const satisfies Record<string, Copy>;
