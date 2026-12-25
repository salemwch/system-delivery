import type { Copy } from "./copy";

/** Filing and labelling a parcel: the wording added after the first version. */
export const PARCEL = {
  pickup: ["عنوان الاستلام", "Adresse de ramassage", "Collection address"],
  pickupHint: [
    "اتركه فارغا لاستعمال عنوانكم المسجّل",
    "Laissez vide pour utiliser votre adresse enregistrée",
    "Leave empty to use your address on file",
  ],
  pickupMissing: [
    "لا يوجد عنوان استلام مسجّل لديكم: اكتبوه هنا.",
    "Aucune adresse de ramassage n'est enregistrée pour vous : indiquez-la ici.",
    "We have no collection address on file for you: enter it here.",
  ],
  contactMissing: [
    "رقم هاتفكم غير مسجّل. اتصلوا بشركة التوصيل لإضافته.",
    "Votre numéro de téléphone n'est pas enregistré. Contactez votre transporteur pour l'ajouter.",
    "Your phone number is not on file. Ask your courier to add it.",
  ],
  suspended: [
    "حسابكم معلّق. اتصلوا بشركة التوصيل.",
    "Votre compte est suspendu. Contactez votre transporteur.",
    "Your account is suspended. Contact your courier.",
  ],
  recipientBlocked: [
    "شركة التوصيل لم تعد تقبل طرودًا لهذا المستلم. اتصلوا بها.",
    "Votre transporteur n'accepte plus de colis pour ce destinataire. Contactez-le.",
    "Your courier no longer accepts parcels for this recipient. Contact them.",
  ],
  noCod: [
    "شركة التوصيل لا تقبل الدفع عند التسليم. اتركوا المبلغ فارغًا.",
    "Votre transporteur ne propose pas le paiement à la livraison. Laissez le montant vide.",
    "Your courier does not offer cash on delivery. Leave the amount empty.",
  ],
  unavailable: [
    "الخدمة لا تستجيب. تحقّقوا من قائمة الطرود قبل إعادة المحاولة.",
    "Le service ne répond pas. Vérifiez la liste des colis avant de réessayer.",
    "The service is not answering. Check your parcel list before trying again.",
  ],
  required: ["هذا الحقل إلزامي", "Ce champ est obligatoire", "This field is required"],
  invalidPhone: [
    "رقم غير صالح. مثال: 20 123 456",
    "Numéro invalide. Exemple : 20 123 456",
    "Not a valid number. Example: 20 123 456",
  ],
  invalidAmount: [
    "مبلغ غير صالح. مثال: 12,500",
    "Montant invalide. Exemple : 12,500",
    "Not a valid amount. Example: 12.500",
  ],
  printLabel: ["طباعة الملصق", "Imprimer l'étiquette", "Print the label"],
  trackingPage: ["صفحة تتبع الزبون", "Page de suivi du client", "Customer's tracking page"],
  printPage: [
    "طباعة ملصقات هذه الصفحة",
    "Imprimer les étiquettes de cette page",
    "Print the labels on this page",
  ],
} as const satisfies Readonly<Record<string, Copy>>;
