import type { Copy } from "./copy";

/**
 * What each refusal means and what to do about it, by API error code.
 *
 * Only codes a person at the console can cause and act on. Anything else falls
 * back to the generic sentence with its code still visible (`api-errors.ts`).
 */
export const ERROR_MESSAGES: Readonly<Record<string, Copy>> = {
  // Shared
  UNAVAILABLE: [
    "لم يرد الخادم. تحقق مما إذا تم الأمر قبل إعادة المحاولة.",
    "Le serveur n'a pas répondu. Vérifiez si l'opération est passée avant de réessayer.",
    "The server did not answer. Check whether it went through before trying again.",
  ],
  IDEMPOTENCY_KEY_REUSED: [
    "أُرسل هذا النموذج من قبل بقيم أخرى. حدّث الصفحة وأعد المحاولة.",
    "Ce formulaire a déjà été envoyé avec d'autres valeurs. Actualisez la page et réessayez.",
    "This form was already sent with other values. Refresh the page and try again.",
  ],

  // Cash handover
  NOTHING_TO_REMIT: [
    "لا يوجد نقد مسجل على هذا السائق.",
    "Aucun encaissement n'est enregistré pour ce chauffeur.",
    "No collected cash is recorded for this driver.",
  ],
  OVER_REMITTANCE_REASON_REQUIRED: [
    "المبلغ أعلى من المتوقع: أضف توضيحًا.",
    "Le montant dépasse l'attendu : ajoutez une explication.",
    "This is more than expected: add an explanation.",
  ],
  VARIANCE_REASON_REQUIRED: [
    "المبلغ المعدود يختلف عن المتوقع: اذكر السبب.",
    "Le montant compté diffère de l'attendu : indiquez le motif.",
    "The counted amount differs from what was expected: give the reason.",
  ],
  REMITTANCE_NOT_SUBMITTED: [
    "عولجت عملية التسليم هذه من قبل.",
    "Cette remise a déjà été traitée.",
    "This handover has already been dealt with.",
  ],
  REMITTANCE_INVALID_TRANSITION: [
    "عولجت عملية التسليم هذه من قبل.",
    "Cette remise a déjà été traitée.",
    "This handover has already been dealt with.",
  ],
  ADJUSTMENT_EXCEEDS_DIFFERENCE: [
    "المبلغ أكبر من الفرق المسجل على السائق.",
    "Le montant dépasse l'écart enregistré pour ce chauffeur.",
    "The amount is larger than this driver's recorded difference.",
  ],
  COD_HANDOVER_IN_PROGRESS: [
    "نقد هذا الطرد ضمن عملية تسليم لم تُؤكد بعد. أكدها أو سوّها أولًا.",
    "L'argent de ce colis est dans une remise non confirmée. Traitez-la d'abord.",
    "This parcel's cash is in a handover that is not confirmed yet. Deal with that first.",
  ],
  COD_ALREADY_REVERSED: [
    "سبق إلغاء تحصيل هذا الطرد.",
    "L'encaissement de ce colis a déjà été annulé.",
    "This parcel's cash was already reversed.",
  ],
  NO_COD_TO_REVERSE: [
    "لم يُحصَّل أي نقد لهذا الطرد.",
    "Aucun encaissement à annuler pour ce colis.",
    "No cash was collected for this parcel.",
  ],

  // Settlements
  NOTHING_TO_SETTLE: [
    "لا يوجد مبلغ جاهز للدفع في هذه الفترة.",
    "Rien à régler sur cette période.",
    "Nothing is ready to pay for this period.",
  ],
  SETTLEMENT_FEES_EXCEED_GROSS: [
    "الرسوم أكبر من المبلغ المستحق للتاجر.",
    "Les frais dépassent le montant dû au commerçant.",
    "The fees are larger than what the merchant is owed.",
  ],
  SETTLEMENT_NOT_DRAFT: [
    "لم تعد هذه التسوية مسودة.",
    "Ce règlement n'est plus un brouillon.",
    "This settlement is no longer a draft.",
  ],
  SETTLEMENT_NOT_APPROVED: [
    "يجب اعتماد التسوية قبل دفعها.",
    "Le règlement doit être approuvé avant le paiement.",
    "The settlement must be approved before it is paid.",
  ],
  SETTLEMENT_NOT_CANCELLABLE: [
    "لا يمكن إلغاء تسوية مدفوعة.",
    "Un règlement payé ne peut pas être annulé.",
    "A paid settlement cannot be cancelled.",
  ],
  SETTLEMENT_STALE: [
    "تغيّر تحصيل أحد الطرود منذ إعداد هذه التسوية. ألغها وأعد إنشاءها.",
    "L'encaissement d'un colis a changé depuis ce brouillon. Annulez-le et recommencez.",
    "A parcel's cash changed since this was drafted. Cancel it and draft it again.",
  ],

  // Addresses
  POSITION_UNREADABLE: [
    "لم نجد إحداثيات هنا. افتح الرابط المختصر في المتصفح ثم انسخ العنوان الكامل.",
    "Aucune position trouvée. Ouvrez un lien court dans le navigateur, puis copiez l'adresse complète.",
    "No position found here. Open a short link in your browser, then copy the full address.",
  ],

  // Routes
  ROUTE_EMPTY: [
    "أضف محطة واحدة على الأقل قبل النشر.",
    "Ajoutez au moins un arrêt avant de publier.",
    "Add at least one stop before publishing.",
  ],
  ROUTE_NOT_PUBLISHED: [
    "يمكن تخطي محطة في جولة منشورة أو جارية فقط.",
    "Un arrêt ne peut être ignoré que sur une tournée publiée ou en cours.",
    "A stop can only be skipped on a published route or one under way.",
  ],
  STOP_NOT_OPEN: [
    "انتهت هذه المحطة من قبل.",
    "Cet arrêt est déjà terminé.",
    "This stop is already finished.",
  ],
  STOP_ORDER_INCOMPLETE: [
    "تغيرت محطات الجولة. حدّث الصفحة ثم أعد الترتيب.",
    "Les arrêts ont changé entre-temps. Actualisez la page puis réordonnez.",
    "The stops changed in the meantime. Refresh the page, then set the order again.",
  ],
  SHIPMENT_NOT_PLANNABLE: [
    "أحد الطرود لم يعد قابلًا للتخطيط: سُلّم أو أُلغي أو هو في الطريق.",
    "Un des colis ne peut plus être planifié : livré, annulé ou déjà en route.",
    "One of the parcels can no longer be planned: delivered, cancelled or already on its way.",
  ],
  DRIVER_COD_FROZEN: [
    "نقد هذا السائق محل نزاع: لا يمكن إعطاؤه طرودًا للتحصيل حتى تسويته.",
    "La caisse de ce chauffeur est contestée : pas de colis à encaisser avant sa résolution.",
    "This driver's cash is disputed: no parcels with cash to collect until that is settled.",
  ],
  ROUTE_NOT_DRAFT: [
    "لم تعد الجولة مسودة، ولا يمكن تغييرها.",
    "La tournée n'est plus un brouillon et ne peut plus être modifiée.",
    "The route is no longer a draft and cannot be changed.",
  ],
  ROUTE_NOT_ASSIGNABLE: [
    "اختر سائقًا ومركبة للجولة قبل نشرها.",
    "Choisissez un chauffeur et un véhicule avant de publier la tournée.",
    "Choose a driver and a vehicle before publishing the route.",
  ],
  ROUTE_NOT_STARTABLE: [
    "لا يمكن بدء الجولة: يجب نشرها أولًا.",
    "La tournée ne peut pas démarrer : publiez-la d'abord.",
    "The route cannot start: publish it first.",
  ],
  ROUTE_NOT_COMPLETABLE: [
    "لا يمكن إنهاء جولة لم تبدأ.",
    "Une tournée non démarrée ne peut pas être terminée.",
    "A route that has not started cannot be completed.",
  ],
  ROUTE_HAS_OPEN_STOPS: [
    "ما زالت هناك نقاط توقف دون نتيجة.",
    "Des arrêts n'ont pas encore de résultat.",
    "Some stops still have no outcome.",
  ],
  ROUTE_HAS_NO_DRIVER: [
    "أسند سائقًا إلى الجولة أولًا.",
    "Assignez d'abord un chauffeur à la tournée.",
    "Assign a driver to the route first.",
  ],
  ROUTE_TERMINAL: [
    "انتهت هذه الجولة أو أُلغيت.",
    "Cette tournée est terminée ou annulée.",
    "This route is finished or cancelled.",
  ],
  ROUTE_MIXES_CURRENCIES: [
    "تضم الجولة طرودًا بعملات مختلفة.",
    "La tournée mélange des colis en plusieurs devises.",
    "The route mixes parcels in different currencies.",
  ],
  DRIVER_ROUTE_IN_PROGRESS: [
    "لدى هذا السائق جولة جارية بالفعل.",
    "Ce chauffeur a déjà une tournée en cours.",
    "This driver already has a route in progress.",
  ],
  LEG_ALREADY_PLANNED: [
    "أحد الطرود موجود في جولة أخرى.",
    "Un des colis est déjà dans une autre tournée.",
    "One of the parcels is already on another route.",
  ],
  CAPACITY_EXCEEDED: [
    "الحمولة تتجاوز سعة المركبة.",
    "La charge dépasse la capacité du véhicule.",
    "The load is more than the vehicle can carry.",
  ],
  DRIVER_MISSING_SKILL: [
    "ينقص هذا السائق تأهيل يتطلبه أحد الطرود.",
    "Ce chauffeur n'a pas une compétence exigée par un colis.",
    "This driver lacks a skill one of the parcels requires.",
  ],
  GEOCODE_CONFIDENCE_TOO_LOW: [
    "عنوان أحد الطرود غير محدد على الخريطة. حدد موقعه أولًا.",
    "L'adresse d'un colis n'est pas localisée. Placez-la d'abord sur la carte.",
    "One parcel's address has no location. Set it first.",
  ],
  STOP_TARGET_MISSING: [
    "أحد الطرود بلا عنوان توقف.",
    "Un des colis n'a pas d'adresse d'arrêt.",
    "One of the parcels has no stop address.",
  ],
  STOP_REASON_REQUIRED: ["اذكر السبب.", "Indiquez le motif.", "Give a reason."],
  DRIVER_NOT_ACTIVE: [
    "هذا السائق غير نشط.",
    "Ce chauffeur n'est pas actif.",
    "This driver is not active.",
  ],
  DRIVER_HAS_NO_LOGIN: [
    "ليس لهذا السائق حساب دخول.",
    "Ce chauffeur n'a pas de compte de connexion.",
    "This driver has no login.",
  ],
  VEHICLE_NOT_ACTIVE: [
    "هذه المركبة غير متاحة.",
    "Ce véhicule n'est pas disponible.",
    "This vehicle is not available.",
  ],

  // Parcels
  SHIPMENT_INVALID_TRANSITION: [
    "لا يمكن القيام بذلك في حالة الطرد الحالية.",
    "Impossible dans l'état actuel du colis.",
    "Not possible in the parcel's current state.",
  ],
  SHIPMENT_NOT_ELIGIBLE: [
    "لا يمكن إضافة هذا الطرد إلى الطلب.",
    "Ce colis ne peut pas être ajouté à cette demande.",
    "This parcel cannot be added to this request.",
  ],
  SHIPMENT_EXTERNAL_REF_TAKEN: [
    "يوجد طرد بالمرجع نفسه لهذا التاجر.",
    "Un colis de ce commerçant porte déjà cette référence.",
    "This merchant already has a parcel with that reference.",
  ],
  SHIPMENT_NOT_AMENDABLE: [
    "لم يعد من الممكن تعديل هذا الطرد.",
    "Ce colis ne peut plus être modifié.",
    "This parcel can no longer be changed.",
  ],
  COD_NOT_AMENDABLE: [
    "لا يمكن تعديل مبلغ التحصيل بعد استلام الطرد من التاجر.",
    "Le montant à encaisser est figé dès que le colis est ramassé chez le commerçant.",
    "The cash amount is fixed once the parcel has been collected from the merchant.",
  ],
  SHIPMENT_ON_ROUTE: [
    "هذا الطرد في جولة. أخرجه منها قبل تغيير العنوان.",
    "Ce colis est dans une tournée. Retirez-le de la tournée avant de changer l'adresse.",
    "This parcel is on a route. Take it off the route before changing the address.",
  ],
  RECIPIENT_BLOCKED: [
    "هذا المستلم محظور. لا يمكن إنشاء طرد جديد له.",
    "Ce destinataire est bloqué : aucun nouveau colis ne peut lui être envoyé.",
    "This recipient is blocked: no new parcel can be sent to them.",
  ],
  AMENDMENT_ALREADY_PENDING: [
    "يوجد طلب تعديل قيد الانتظار لهذا الطرد.",
    "Une modification est déjà en attente pour ce colis.",
    "A change is already waiting for this parcel.",
  ],
  SENDER_CONTACT_REQUIRED: [
    "سجّل هاتف التاجر أولا، أو اكتب اسم المرسل ورقمه.",
    "Enregistrez d'abord le téléphone du commerçant, ou indiquez le nom et le numéro de l'expéditeur.",
    "Record the merchant's phone first, or give the sender's name and number.",
  ],
  SENDER_ADDRESS_REQUIRED: [
    "سجّل عنوان استلام التاجر أولا: إليه تعود الطرود المرفوضة.",
    "Enregistrez d'abord l'adresse de ramassage du commerçant : c'est là que reviennent les colis refusés.",
    "Record the merchant's collection address first: refused parcels go back there.",
  ],
  MERCHANT_SUSPENDED: [
    "حساب هذا التاجر موقوف.",
    "Le compte de ce commerçant est suspendu.",
    "This merchant's account is suspended.",
  ],

  FEATURE_NOT_ENTITLED: [
    "هذه الخاصية غير مفعّلة لشركتكم.",
    "Cette fonction n'est pas activée pour votre société.",
    "This feature is not switched on for your company.",
  ],
  COD_IN_PROGRESS: [
    "لا يمكن إيقاف الدفع عند الاستلام الآن: ما زالت هناك مبالغ لدى السائقين أو طرود لم يُسدَّد ثمنها للتجار.",
    "Le paiement à la livraison ne peut pas être désactivé pour l'instant : des livreurs ont encore des espèces, ou des colis ne sont pas encore réglés aux commerçants.",
    "Cash on delivery cannot be turned off yet: drivers still hold cash, or parcels have not been paid out to their merchants.",
  ],
  FEATURE_DEPENDENCY_MISSING: [
    "فعّلوا أولاً الخاصية التي تعتمد عليها هذه الخاصية.",
    "Activez d'abord la fonction dont celle-ci dépend.",
    "Switch on the feature this one depends on first.",
  ],
  FEATURE_STILL_REQUIRED: [
    "خاصية أخرى مفعّلة تعتمد على هذه. أوقفوا تلك أولاً.",
    "Une autre fonction activée dépend de celle-ci. Désactivez-la d'abord.",
    "Another feature that is on depends on this one. Switch that one off first.",
  ],

  // Custody
  SHIPMENT_NOT_FOUND: [
    "لا يوجد طرد بهذا الرقم.",
    "Aucun colis ne porte ce numéro.",
    "No parcel has this number.",
  ],
  SHIPMENT_AT_ANOTHER_HUB: [
    "هذا الطرد مسجل في مركز آخر ولم يغادره.",
    "Ce colis est enregistré dans un autre hub, qu'il n'a pas quitté.",
    "This parcel is booked in at another hub and never left it.",
  ],
  SHIPMENT_NOT_RECEIVABLE: [
    "لا يمكن إدخال هذا الطرد إلى المركز في حالته الحالية.",
    "Ce colis ne peut pas entrer au hub dans son état actuel.",
    "This parcel cannot be booked in in its current state.",
  ],
  BARCODE_NOT_ON_MANIFEST: [
    "هذا الطرد ليس في هذا البيان.",
    "Ce colis n'est pas sur ce manifeste.",
    "This parcel is not on this manifest.",
  ],
  MANIFEST_EMPTY: [
    "أضف طردًا واحدًا على الأقل قبل الختم.",
    "Ajoutez au moins un colis avant de sceller.",
    "Add at least one parcel before sealing.",
  ],
  MANIFEST_ENDPOINTS_INVALID: [
    "نقطتا الانطلاق والوصول لا تناسبان هذا النوع.",
    "Le départ et l'arrivée ne conviennent pas à ce type de manifeste.",
    "The start and end do not fit this kind of manifest.",
  ],
  MANIFEST_HAS_UNRESOLVED_DISCREPANCIES: [
    "عالج الفروقات قبل المطابقة.",
    "Traitez les écarts avant de rapprocher.",
    "Deal with the differences before reconciling.",
  ],
  MANIFEST_INVALID_TRANSITION: [
    "لا يمكن القيام بذلك في حالة البيان الحالية.",
    "Impossible dans l'état actuel du manifeste.",
    "Not possible in the manifest's current state.",
  ],
  MANIFEST_NOT_DISPATCHABLE: [
    "اختم البيان قبل إرساله.",
    "Scellez le manifeste avant de l'expédier.",
    "Seal the manifest before sending it.",
  ],
  MANIFEST_NOT_OPEN: [
    "البيان مختوم ولا يمكن تغييره.",
    "Le manifeste est scellé et ne peut plus changer.",
    "The manifest is sealed and can no longer change.",
  ],
  MANIFEST_NOT_RECEIVABLE: [
    "لا يمكن استلام هذا البيان الآن.",
    "Ce manifeste ne peut pas être reçu maintenant.",
    "This manifest cannot be received now.",
  ],
  MANIFEST_NOT_RECEIVED: [
    "أنهِ استلام البيان أولًا.",
    "Terminez d'abord la réception du manifeste.",
    "Finish receiving the manifest first.",
  ],
  SHIPMENT_ALREADY_ON_MANIFEST: [
    "هذا الطرد محمّل من قبل على بيان لم يُستلم بعد.",
    "Ce colis est déjà chargé sur un manifeste en cours.",
    "This parcel is already loaded on a manifest under way.",
  ],
  SHIPMENT_NOT_ELIGIBLE_FOR_MANIFEST: [
    "لا يمكن تحميل هذا الطرد من هنا.",
    "Ce colis ne peut pas être chargé d'ici.",
    "This parcel cannot be loaded from here.",
  ],

  // Fleet, hubs and people
  DRIVER_EMPLOYEE_CODE_TAKEN: [
    "رمز الموظف مستخدم.",
    "Ce matricule est déjà utilisé.",
    "That employee code is already used.",
  ],
  DRIVER_PHONE_TAKEN: [
    "رقم الهاتف مستخدم لسائق آخر.",
    "Ce numéro appartient déjà à un autre chauffeur.",
    "Another driver already has that phone number.",
  ],
  DRIVER_HOLDS_CASH: [
    "لم يسلّم هذا السائق كل ما حصّله. سوِّ نقده أولًا.",
    "Ce chauffeur n'a pas soldé sa caisse. Réglez-la d'abord.",
    "This driver has not settled their cash. Settle it first.",
  ],
  DRIVER_HOLDS_PARCELS: [
    "ما زالت لدى هذا السائق طرود. سجّل دخولها إلى المركز أولًا.",
    "Ce chauffeur a encore des colis. Faites-les d'abord entrer au hub.",
    "This driver still holds parcels. Book them in at a hub first.",
  ],
  DRIVER_HAS_OPEN_ROUTE: [
    "لدى هذا السائق جولة لم تنتهِ. أنهِها أو أعطها لسائق آخر.",
    "Ce chauffeur a une tournée non terminée. Terminez-la ou confiez-la à un autre.",
    "This driver has an unfinished route. Finish it or give it to someone else.",
  ],
  DRIVER_SHIFT_OPEN: [
    "لدى هذا السائق وردية مفتوحة.",
    "Ce chauffeur a un service en cours.",
    "This driver has a shift open.",
  ],
  VEHICLE_PLATE_TAKEN: [
    "رقم اللوحة مسجل من قبل.",
    "Cette immatriculation est déjà enregistrée.",
    "That plate is already registered.",
  ],
  VEHICLE_SHIFT_OPEN: [
    "المركبة مستخدمة في وردية مفتوحة.",
    "Ce véhicule est utilisé dans un service en cours.",
    "This vehicle is in use on an open shift.",
  ],
  HUB_CODE_TAKEN: [
    "رمز المركز مستخدم.",
    "Ce code de hub est déjà utilisé.",
    "That hub code is already used.",
  ],
  HUB_PARENT_CYCLE: [
    "لا يمكن أن يتبع المركز أحد فروعه.",
    "Un hub ne peut pas dépendre de l'un de ses propres hubs.",
    "A hub cannot sit under one of its own hubs.",
  ],
  HUB_HOLDS_PARCELS: [
    "ما زالت في هذا المركز طرود. انقلها أولًا.",
    "Ce hub contient encore des colis. Transférez-les d'abord.",
    "This hub still holds parcels. Move them first.",
  ],
  HUB_HAS_OPEN_MANIFESTS: [
    "ما زال هناك بيان نقل من هذا المركز أو إليه.",
    "Un manifeste part encore de ce hub ou y arrive.",
    "A manifest is still leaving or reaching this hub.",
  ],
  HUB_HOLDS_CASH: [
    "صندوق هذا المركز ليس فارغًا.",
    "La caisse de ce hub n'est pas vide.",
    "This hub's till is not empty.",
  ],
  USER_PHONE_TAKEN: [
    "رقم الهاتف هذا مرتبط بحساب آخر.",
    "Ce numéro ouvre déjà un autre compte.",
    "That phone number already opens another account.",
  ],
  USER_CANNOT_DEMOTE_SELF: [
    "لا يمكنك سحب صفة المالك من نفسك.",
    "Vous ne pouvez pas vous retirer le rôle de propriétaire.",
    "You cannot take the owner role away from yourself.",
  ],
  USER_CANNOT_DISABLE_SELF: [
    "لا يمكنك تعطيل حسابك.",
    "Vous ne pouvez pas désactiver votre propre compte.",
    "You cannot disable your own account.",
  ],
  USER_LAST_OWNER: [
    "يجب أن يبقى مالك واحد على الأقل.",
    "Il doit rester au moins un propriétaire.",
    "At least one owner must remain.",
  ],

  // Pickups
  PICKUP_INVALID_TRANSITION: [
    "تغيّر هذا الطلب. حدّث الصفحة.",
    "Ce ramassage a changé entre-temps. Actualisez la page.",
    "This pickup has changed since. Refresh the page.",
  ],
  WEEK_WITHOUT_WORK: [
    "اختر يوم عمل واحدًا على الأقل.",
    "Gardez au moins un jour travaillé.",
    "Keep at least one working day.",
  ],
  PICKUP_WINDOW_INVALID: [
    "يجب أن تكون النهاية بعد البداية.",
    "La fin doit être après le début.",
    "The end must be after the start.",
  ],
  PICKUP_OUTSIDE_WORKING_HOURS: [
    "لا أحد يعمل في هذا الوقت. اختر موعدًا داخل يوم عمل واحد.",
    "Personne ne travaille à cette heure. Choisissez un créneau dans une même journée ouvrée.",
    "Nobody works at that time. Choose a window inside one working day.",
  ],
  PICKUP_ALREADY_SCANNED: [
    "بدأ مسح الطرود، فلا يمكن تغيير السائق.",
    "Des colis sont déjà scannés : on ne peut plus changer de chauffeur.",
    "Parcels have been scanned, so the driver can no longer be changed.",
  ],
  SHIPMENT_OF_ANOTHER_MERCHANT: [
    "هذا الطرد لتاجر آخر.",
    "Ce colis appartient à un autre expéditeur.",
    "This parcel belongs to another merchant.",
  ],
  BARCODE_NOT_IN_PICKUP: [
    "هذا الطرد ليس في هذا الطلب.",
    "Ce colis ne fait pas partie de ce ramassage.",
    "This parcel is not on this pickup.",
  ],
  SCAN_CONFLICT_DIFFERENT_DRIVER: [
    "مسح شخص آخر هذا الطرد من قبل.",
    "Quelqu'un d'autre a déjà scanné ce colis.",
    "Someone else has already scanned this parcel.",
  ],
  PICKUP_NOT_ASSIGNED: [
    "لم يعد من الممكن المسح في هذا الطلب.",
    "On ne peut plus scanner sur ce ramassage.",
    "This pickup is no longer open for scanning.",
  ],
  OUTCOME_REASON_REQUIRED: [
    "لم يُمسح أي طرد: اذكر السبب.",
    "Aucun colis scanné : indiquez pourquoi.",
    "No parcel was scanned: say why.",
  ],

  // Complaints
  COMPLAINT_ABOUT_NOTHING: [
    "حدد طردًا أو تاجرًا أو سائقًا.",
    "Indiquez un colis, un expéditeur ou un chauffeur.",
    "Name a parcel, a merchant or a driver.",
  ],
  COMPLAINT_ASSIGNEE_CANNOT_RESOLVE: [
    "لا يستطيع هذا الشخص متابعة الشكاوى.",
    "Cette personne ne peut pas traiter les réclamations.",
    "This person cannot handle complaints.",
  ],
  COMPLAINT_ALREADY_CLOSED: [
    "أُغلقت هذه الشكوى من قبل.",
    "Cette réclamation est déjà close.",
    "This complaint is already closed.",
  ],
  COMPLAINT_INVALID_TRANSITION: [
    "لا يمكن القيام بذلك في حالة الشكوى الحالية.",
    "Impossible dans l'état actuel de la réclamation.",
    "Not possible in the complaint's current state.",
  ],
  COMPLAINT_NO_SHIPMENT: [
    "هذه الشكوى غير مرتبطة بطرد.",
    "Cette réclamation n'est liée à aucun colis.",
    "This complaint is not tied to a parcel.",
  ],
};
