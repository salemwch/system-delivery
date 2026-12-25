import { inLocale } from "./copy";
import type { Copy } from "./copy";
import type { Locale } from "./i18n";

/**
 * What every code the API sends is called on screen.
 *
 * Grouped by what the code describes, because the same word does not translate
 * the same way everywhere: `OPEN` is a complaint nobody has answered and a
 * manifest still being loaded. The keys are the API's own values.
 */
const LABELS = {
  shipment: {
    CREATED: ["جديد", "Créé", "Created"],
    ASSIGNED: ["مُسند", "Assigné", "Assigned"],
    PICKED_UP: ["تم الاستلام", "Ramassé", "Picked up"],
    AT_HUB: ["في المركز", "Au hub", "At hub"],
    IN_TRANSIT: ["قيد النقل", "En transit", "In transit"],
    OUT_FOR_DELIVERY: ["خارج للتوصيل", "En livraison", "Out for delivery"],
    DELIVERED: ["تم التسليم", "Livré", "Delivered"],
    ATTEMPT_FAILED: ["محاولة فاشلة", "Tentative échouée", "Attempt failed"],
    RETURN_PENDING: ["قيد الإرجاع", "Retour en cours", "Return pending"],
    RETURNED: ["مُرجع", "Retourné", "Returned"],
    CANCELLED: ["ملغى", "Annulé", "Cancelled"],
  },
  shipmentEvent: {
    created: ["تم الإنشاء", "Créé", "Created"],
    assigned: ["أُسند إلى سائق", "Assigné à un chauffeur", "Assigned to a driver"],
    picked_up: ["استُلم من التاجر", "Ramassé chez le commerçant", "Picked up from the merchant"],
    arrived_at_hub: ["وصل إلى المركز", "Arrivé au hub", "Arrived at the hub"],
    loaded: ["تم التحميل", "Chargé", "Loaded"],
    departed: ["غادر المركز", "Parti du hub", "Left the hub"],
    out_for_delivery: ["خرج للتوصيل", "Parti en livraison", "Out for delivery"],
    arrived_at_stop: [
      "وصل السائق إلى العنوان",
      "Chauffeur arrivé à l'adresse",
      "Driver at the address",
    ],
    delivery_attempted: ["محاولة تسليم", "Tentative de livraison", "Delivery attempted"],
    delivered: ["تم التسليم", "Livré", "Delivered"],
    delivery_failed: ["فشل التسليم", "Livraison échouée", "Delivery failed"],
    return_initiated: ["بدأ الإرجاع", "Retour lancé", "Return started"],
    returned: ["أُرجع إلى التاجر", "Retourné au commerçant", "Returned to the merchant"],
    cancelled: ["أُلغي", "Annulé", "Cancelled"],
  },
  cod: {
    NOT_APPLICABLE: ["بدون تحصيل", "Sans encaissement", "No cash to collect"],
    PENDING: ["بانتظار التحصيل", "À encaisser", "To collect"],
    COLLECTED: ["مع السائق", "Chez le chauffeur", "With the driver"],
    REMITTED: ["في المركز", "Au hub", "At the hub"],
    SETTLED: ["دُفع للتاجر", "Réglé au commerçant", "Paid to the merchant"],
    CANCELLED: ["لن يُحصَّل", "Ne sera pas encaissé", "Will not be collected"],
  },
  leg: {
    PICKUP: ["استلام", "Ramassage", "Pickup"],
    LINEHAUL: ["نقل بين المراكز", "Transport entre hubs", "Between hubs"],
    HUB_TRANSFER: ["تحويل بين المراكز", "Transfert entre hubs", "Hub transfer"],
    LAST_MILE: ["توصيل", "Livraison", "Delivery"],
    RETURN: ["إرجاع", "Retour", "Return"],
  },
  legStatus: {
    PLANNED: ["غير مُخطط", "À planifier", "To plan"],
    ASSIGNED: ["في جولة", "En tournée", "On a route"],
    IN_PROGRESS: ["جارٍ", "En cours", "In progress"],
    COMPLETED: ["منتهٍ", "Terminé", "Completed"],
    FAILED: ["فشل", "Échoué", "Failed"],
    CANCELLED: ["ملغى", "Annulé", "Cancelled"],
  },
  route: {
    DRAFT: ["مسودة", "Brouillon", "Draft"],
    OPTIMIZING: ["قيد الترتيب", "Optimisation", "Optimising"],
    PUBLISHED: ["منشورة", "Publiée", "Published"],
    IN_PROGRESS: ["جارية", "En cours", "In progress"],
    COMPLETED: ["منتهية", "Terminée", "Completed"],
    CANCELLED: ["ملغاة", "Annulée", "Cancelled"],
  },
  stop: {
    PENDING: ["بانتظار", "À faire", "To do"],
    ARRIVED: ["وصل السائق", "Sur place", "Arrived"],
    COMPLETED: ["منتهية", "Terminé", "Completed"],
    FAILED: ["فشلت", "Échoué", "Failed"],
    SKIPPED: ["تم تخطيها", "Ignoré", "Skipped"],
  },
  stopType: {
    PICKUP: ["استلام", "Ramassage", "Pickup"],
    DELIVERY: ["توصيل", "Livraison", "Delivery"],
    HUB_LOAD: ["تحميل من المركز", "Chargement au hub", "Load at hub"],
    HUB_UNLOAD: ["تفريغ في المركز", "Déchargement au hub", "Unload at hub"],
    BREAK: ["استراحة", "Pause", "Break"],
  },
  // Why a stop ended without a delivery, when the system decided it. A person's
  // own reason is a sentence, and is shown as written.
  stopReason: {
    NO_PARCEL_DELIVERED: ["لم يُسلّم أي طرد", "Aucun colis livré", "No parcel delivered"],
    PARCEL_NOT_ON_BOARD: [
      "الطرد لم يكن في المركبة",
      "Colis absent du véhicule",
      "Parcel was not on board",
    ],
    PARCEL_CANCELLED: ["أُلغي الطرد", "Colis annulé", "Parcel cancelled"],
  },
  exception: {
    OFFLINE_ITEM_REFUSED: [
      "عملية سجّلها السائق ورفضها النظام",
      "Action du chauffeur refusée par le système",
      "Something the driver recorded was refused",
    ],
    STOP_SKIPPED: ["تم تخطي محطة", "Arrêt ignoré", "A stop was skipped"],
    PARCEL_LEFT_BEHIND: [
      "طرد لم يخرج مع جولته",
      "Colis resté en arrière",
      "A parcel did not leave with its route",
    ],
    MANIFEST_DISCREPANCY: [
      "بيان نقل غير مطابق",
      "Écart sur un manifeste",
      "A manifest does not match",
    ],
    POD_FAR_FROM_ADDRESS: [
      "تسليم سُجّل بعيدًا عن العنوان",
      "Livraison enregistrée loin de l'adresse",
      "Delivery recorded far from the address",
    ],
  },
  leftBehind: {
    HELD_BY_ANOTHER_DRIVER: ["مع سائق آخر", "Chez un autre chauffeur", "With another driver"],
    AT_ANOTHER_HUB: ["في مركز آخر", "Dans un autre hub", "At another hub"],
    IN_TRANSIT: ["ما زال بين المراكز", "Encore entre deux hubs", "Still between hubs"],
    BACK_AT_HUB: ["أُعيد إلى المركز", "Revenu au hub", "Brought back to the hub"],
  },
  driverAction: {
    DELIVERED: ["تسليم", "Livraison", "Delivery"],
    FAILED: ["محاولة فاشلة", "Échec de livraison", "Failed attempt"],
    RETURN_COMPLETED: ["إرجاع إلى التاجر", "Retour au commerçant", "Return to the merchant"],
    ADDRESS_CORRECTED: ["تصحيح موقع", "Correction de position", "Position correction"],
  },
  manifest: {
    OPEN: ["قيد التعبئة", "En préparation", "Being filled"],
    SEALED: ["مختوم", "Scellé", "Sealed"],
    IN_TRANSIT: ["في الطريق", "En transit", "In transit"],
    RECEIVED: ["مُستلم", "Reçu", "Received"],
    RECONCILED: ["تمت المطابقة", "Rapproché", "Reconciled"],
  },
  manifestType: {
    LINEHAUL: ["نقل بين المراكز", "Transport entre hubs", "Between hubs"],
    DISPATCH: ["تسليم لسائق", "Remise au chauffeur", "Handed to a driver"],
    RETURN: ["إرجاع", "Retour", "Return"],
    TRANSFER: ["تحويل", "Transfert", "Transfer"],
  },
  scan: {
    EXPECTED: ["غير ممسوح", "Non scanné", "Not scanned"],
    SCANNED: ["تم المسح", "Scanné", "Scanned"],
    MISSING: ["لم يُسلَّم", "Non remis", "Not handed over"],
  },
  discrepancy: {
    MISSING: ["مفقود", "Manquant", "Missing"],
    UNEXPECTED: ["غير متوقع", "Inattendu", "Unexpected"],
  },
  pickup: {
    REQUESTED: ["مطلوب", "Demandé", "Requested"],
    ACCEPTED: ["مقبول", "Accepté", "Accepted"],
    ASSIGNED: ["مُسند", "Assigné", "Assigned"],
    COLLECTED: ["تم الجمع", "Collecté", "Collected"],
    COMPLETED: ["منتهٍ", "Terminé", "Completed"],
    CANCELLED: ["ملغى", "Annulé", "Cancelled"],
  },
  /** Why a visit to a merchant brought back nothing, or less than expected. */
  pickupOutcome: {
    MERCHANT_NOT_READY: ["التاجر غير جاهز", "Expéditeur pas prêt", "Merchant not ready"],
    NO_PARCELS_AVAILABLE: ["لا توجد طرود", "Aucun colis", "No parcels"],
    MERCHANT_CANCELLED: ["ألغى التاجر", "Annulé par l'expéditeur", "Merchant cancelled"],
    ADDRESS_ISSUE: ["مشكلة في العنوان", "Problème d'adresse", "Address problem"],
    DRIVER_FAILED: [
      "لم يصل السائق",
      "Le chauffeur n'est pas passé",
      "The driver did not get there",
    ],
  },
  remittance: {
    DRAFT: ["مسودة", "Brouillon", "Draft"],
    SUBMITTED: ["بانتظار العدّ", "À compter", "To count"],
    CONFIRMED: ["مؤكدة", "Confirmée", "Confirmed"],
    DISPUTED: ["محل نزاع", "Contestée", "Disputed"],
    RESOLVED: ["تمت التسوية", "Résolue", "Resolved"],
  },
  settlement: {
    DRAFT: ["مسودة", "Brouillon", "Draft"],
    APPROVED: ["معتمدة", "Approuvé", "Approved"],
    PAID: ["مدفوعة", "Payé", "Paid"],
    DISPUTED: ["محل نزاع", "Contesté", "Disputed"],
    CANCELLED: ["ملغاة", "Annulé", "Cancelled"],
  },
  paymentMethod: {
    BANK_TRANSFER: ["تحويل بنكي", "Virement", "Bank transfer"],
    CHEQUE: ["شيك", "Chèque", "Cheque"],
    CASH: ["نقدًا", "Espèces", "Cash"],
  },
  variance: {
    SHORTAGE: ["نقص", "Manque", "Short"],
    SURPLUS: ["زيادة", "Excédent", "Over"],
  },
  invoice: {
    DRAFT: ["مسودة", "Brouillon", "Draft"],
    ISSUED: ["صادرة", "Émise", "Issued"],
    PAID: ["مدفوعة", "Payée", "Paid"],
    CANCELLED: ["ملغاة", "Annulée", "Cancelled"],
  },
  expense: {
    DRAFT: ["بانتظار الموافقة", "À approuver", "To approve"],
    APPROVED: ["معتمد", "Approuvée", "Approved"],
    REJECTED: ["مرفوض", "Refusée", "Rejected"],
  },
  complaint: {
    OPEN: ["مفتوحة", "Ouverte", "Open"],
    INVESTIGATING: ["قيد التحقيق", "En examen", "Investigating"],
    ESCALATED: ["مُصعّدة", "Escaladée", "Escalated"],
    RESOLVED: ["محلولة", "Résolue", "Resolved"],
    REJECTED: ["مرفوضة", "Rejetée", "Rejected"],
  },
  complaintType: {
    DAMAGED: ["طرد متضرر", "Colis endommagé", "Damaged parcel"],
    LOST: ["طرد ضائع", "Colis perdu", "Lost parcel"],
    LATE: ["تأخير", "Retard", "Late"],
    WRONG_ITEM: ["غرض خاطئ", "Mauvais article", "Wrong item"],
    DRIVER_CONDUCT: ["سلوك السائق", "Comportement du chauffeur", "Driver conduct"],
    COD_DISPUTE: ["نزاع على مبلغ التحصيل", "Litige sur l'encaissement", "Cash dispute"],
    OTHER: ["أخرى", "Autre", "Other"],
  },
  complaintRaiser: {
    RECIPIENT: ["المستلم", "Le destinataire", "The recipient"],
    MERCHANT: ["التاجر", "L'expéditeur", "The merchant"],
    STAFF: ["أحد الموظفين", "Un collègue", "A colleague"],
  },
  severity: {
    LOW: ["منخفضة", "Faible", "Low"],
    MEDIUM: ["متوسطة", "Moyenne", "Medium"],
    HIGH: ["عالية", "Élevée", "High"],
  },
  ticket: {
    OPEN: ["مفتوحة", "Ouvert", "Open"],
    PENDING_MERCHANT: ["بانتظار التاجر", "En attente du commerçant", "Waiting on the merchant"],
    RESOLVED: ["محلولة", "Résolu", "Resolved"],
    CLOSED: ["مغلقة", "Fermé", "Closed"],
  },
  /** People, vehicles and places: whether they can be used today. */
  account: {
    INVITED: ["مدعو", "Invité", "Invited"],
    PENDING: ["بانتظار التفعيل", "À activer", "To activate"],
    ACTIVE: ["نشط", "Actif", "Active"],
    MAINTENANCE: ["في الصيانة", "En maintenance", "In maintenance"],
    SUSPENDED: ["موقوف", "Suspendu", "Suspended"],
    INACTIVE: ["غير نشط", "Inactif", "Inactive"],
    DISABLED: ["معطّل", "Désactivé", "Disabled"],
  },
  role: {
    OWNER: ["المالك", "Propriétaire", "Owner"],
    DISPATCHER: ["منسق التوزيع", "Répartiteur", "Dispatcher"],
    HUB_OPERATOR: ["عامل المركز", "Opérateur de hub", "Hub operator"],
    FINANCE: ["المالية", "Finance", "Finance"],
    DRIVER: ["سائق", "Chauffeur", "Driver"],
    COMMERCIAL: ["مندوب تجاري", "Commercial", "Sales"],
    MERCHANT: ["تاجر", "Commerçant", "Merchant"],
    PLATFORM_ADMIN: ["مدير المنصة", "Administrateur plateforme", "Platform admin"],
  },
  hubType: {
    SORTING_CENTER: ["مركز فرز", "Centre de tri", "Sorting centre"],
    DISTRIBUTION_CENTER: ["مركز توزيع", "Centre de distribution", "Distribution centre"],
    PICKUP_POINT: ["نقطة استلام", "Point relais", "Pickup point"],
  },
  vehicleType: {
    MOTORCYCLE: ["دراجة نارية", "Moto", "Motorcycle"],
    CAR: ["سيارة", "Voiture", "Car"],
    VAN: ["شاحنة صغيرة", "Fourgon", "Van"],
    TRUCK: ["شاحنة", "Camion", "Truck"],
  },
  employment: {
    EMPLOYEE: ["موظف", "Salarié", "Employee"],
    CONTRACTOR: ["متعاقد", "Prestataire", "Contractor"],
  },
  /** Each language in its own name, so the person it concerns can find it. */
  language: {
    ar: ["العربية", "العربية", "العربية"],
    fr: ["Français", "Français", "Français"],
    en: ["English", "English", "English"],
  },
  fault: {
    RECIPIENT: ["المستلم", "Le destinataire", "The recipient"],
    COURIER: ["نحن", "Nous", "Us"],
    MERCHANT: ["التاجر", "Le commerçant", "The merchant"],
    EXTERNAL: ["ظرف خارجي", "Une cause extérieure", "Something else"],
  },
  serviceLevel: {
    EXPRESS: ["سريع", "Express", "Express"],
    STANDARD: ["عادي", "Standard", "Standard"],
    SCHEDULED: ["بموعد", "Programmé", "Scheduled"],
  },
  custodian: {
    MERCHANT: ["التاجر", "Commerçant", "Merchant"],
    DRIVER: ["السائق", "Chauffeur", "Driver"],
    HUB: ["المركز", "Hub", "Hub"],
  },
  pod: {
    signature: ["توقيع", "Signature", "Signature"],
    photo: ["صورة", "Photo", "Photo"],
    otp: ["رمز تحقق", "Code de vérification", "One-time code"],
    id_check: ["التحقق من الهوية", "Contrôle d'identité", "ID check"],
    contactless: ["بدون تلامس", "Sans contact", "Contactless"],
  },
} as const satisfies Record<string, Record<string, Copy>>;

export type LabelKind = keyof typeof LABELS;

export const PRINT_LABELS: Copy = ["طباعة الملصقات", "Imprimer les étiquettes", "Print the labels"];

/** The word for a code, or the code itself: an unknown value stays visible, never blank. */
export function labelOf(kind: LabelKind, code: string, locale: Locale): string {
  const copy = (LABELS[kind] as Readonly<Record<string, Copy>>)[code];
  return copy === undefined ? code : inLocale(copy, locale);
}

/** Every value of a kind as `<select>` options, in the order they are declared. */
export function optionsOf(
  kind: LabelKind,
  locale: Locale,
): readonly { readonly value: string; readonly label: string }[] {
  return Object.keys(LABELS[kind]).map((value) => ({
    value,
    label: labelOf(kind, value, locale),
  }));
}
