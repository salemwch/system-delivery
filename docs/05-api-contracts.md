# API Contracts

> Concrete request/response shapes for every MVP endpoint. **Frozen before controllers are written**, so frontend and backend can proceed independently.
> Conventions and rationale: [api-strategy.md](./api-strategy.md) · Entities: [02-domain-model.md](./02-domain-model.md) · Events emitted: [03-event-storming.md](./03-event-storming.md)
> **Status:** DRAFT — awaiting approval.
> **Date:** 2026-07-22

---

## 1. Baseline

| | |
|---|---|
| **Base URL** | `https://api.<domain>/v1` |
| **Content type** | `application/json; charset=utf-8` |
| **Auth** | `Authorization: Bearer <JWT>` — except `/track/*` (token in path) and `/auth/*` |
| **Tenant** | Resolved **from the token claim only**. A client-supplied `X-Tenant-Id` header is rejected |
| **Idempotency** | `Idempotency-Key: <UUIDv7>` **required on every** `POST`/`PATCH`/`DELETE`. For shipment commands a key is bound to the shipment, the caller, the command and a fingerprint of the request (invariant I29). A replay of the same request by the same caller returns the **original** response with `Idempotency-Replayed: true` and repeats no effect. Any other reuse is `422 IDEMPOTENCY_KEY_REUSED`. Follows [draft-ietf-httpapi-idempotency-key-header-07](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-idempotency-key-header), with one deliberate difference: a duplicate that arrives **while the first is still running** waits for it and then replays, instead of the draft's `409`, because the shipment row lock already serialises them. Keys do not expire yet; an expiry policy is an open item (§13) |
| **Locale** | `Accept-Language: ar \| fr \| en` — drives error messages and notification language |
| **Correlation** | `X-Request-Id` echoed in responses and logs; generated if absent |

### 1.1 Standard error shape (RFC 9457)

```json
{
  "type": "https://api.example.com/problems/shipment-invalid-transition",
  "title": "Invalid status transition",
  "status": 409,
  "detail": "Cannot transition shipment from 'DELIVERED' to 'OUT_FOR_DELIVERY'.",
  "instance": "/v1/shipments/018f7b22-.../deliver",
  "code": "SHIPMENT_INVALID_TRANSITION",
  "requestId": "018f7c00-...",
  "errors": [
    { "field": "pod.recipientName", "code": "REQUIRED", "detail": "Required when podType is SIGNATURE." }
  ]
}
```

Clients branch on `code`, **never** on `detail` text (which is localised).

### 1.2 Error code registry (MVP)

| Code | HTTP | Meaning |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Schema violation; see `errors[]`. Includes a malformed UUID route parameter (`:id`, `:*Id`), field code `INVALID_UUID`, checked after authorization |
| `UNAUTHENTICATED` | 401 | Missing/invalid/expired token |
| `FORBIDDEN` | 403 | Authenticated but lacks permission |
| `FEATURE_NOT_ENTITLED` | 403 | Tenant does not have this `TenantFeature` |
| `TENANT_SUSPENDED` | 403 | Tenant is suspended; writes blocked |
| `NOT_FOUND` | 404 | Not found **or not visible to this tenant** (deliberately indistinguishable) |
| `SHIPMENT_INVALID_TRANSITION` | 422 | State machine rejection |
| `RECIPIENT_BLOCKED` | 422 | The courier no longer delivers to this phone; an owner can lift it |
| `COD_NOT_AMENDABLE` | 422 | The amount is fixed once the parcel is collected from its merchant |
| `SHIPMENT_ON_ROUTE` | 422 | Address change refused while a route stop carries the parcel: take it off the route first |
| `COD_IN_PROGRESS` | 422 | `COD_ENABLED` cannot be turned off while a driver holds cash or a parcel's COD is not paid out (I15) |
| `FEATURE_DEPENDENCY_MISSING` · `FEATURE_STILL_REQUIRED` | 422 | A feature needs another one on first, or is needed by one that is on |
| `DRIVER_SHIFT_ALREADY_OPEN` | 409 | One open shift per driver |
| `VEHICLE_IN_USE` | 409 | Vehicle already in an open shift |
| `ROUTE_NOT_DRAFT` | 409 | Mutation attempted on a published route |
| `MANIFEST_NOT_OPEN` | 422 | Contents immutable once sealed |
| `SHIPMENT_NOT_ELIGIBLE_FOR_MANIFEST` | 422 | Wrong status, or not held by whoever is handing it over |
| `SHIPMENT_ALREADY_ON_MANIFEST` | 409 | On this manifest, or on another that has not been received |
| `BARCODE_NOT_ON_MANIFEST` | 422 | Received but not expected; recorded as a discrepancy |
| `MANIFEST_HAS_UNRESOLVED_DISCREPANCIES` | 422 | Explain each one before closing |
| `HUB_HOLDS_PARCELS` · `HUB_HAS_OPEN_MANIFESTS` · `HUB_HOLDS_CASH` | 422 | A hub closes empty |
| `DRIVER_HOLDS_CASH` · `DRIVER_HOLDS_PARCELS` · `DRIVER_HAS_OPEN_ROUTE` | 422 | A driver leaves with nothing in hand |
| `USER_PHONE_TAKEN` | 409 | One phone opens one account |
| `USER_CANNOT_DEMOTE_SELF` · `USER_LAST_OWNER` · `USER_IS_MERCHANT_LOGIN` | 422 | Role changes |
| `CORRECTION_NOT_PENDING` | 409 | Address correction already decided (or applied, or superseded) |
| `MEDIA_NOT_ACCEPTED` | 409 | POD media slot requested for a parcel not out for delivery |
| `MEDIA_LIMIT_REACHED` | 409 | 1 signature / 5 photos per parcel (rejected slots not counted) |
| `MEDIA_NOT_UPLOADED` | 409 | `complete` before the upload arrived; retry |
| `POD_MEDIA_UNKNOWN` | 422 | Delivery cites a key not issued for this parcel, the wrong purpose, or a rejected file |
| `STORAGE_UNAVAILABLE` | 503 | Object storage timed out or its breaker is open; retry |
| `IDEMPOTENCY_KEY_REUSED` | 422 | Same key, different request: another shipment, caller, command or body. Says nothing about the earlier use |
| `POD_REQUIRED` | 422 | Delivery attempted without proof |
| `COD_AMOUNT_MISMATCH` | 422 | Collected ≠ expected without an allowed reason |
| `VARIANCE_REASON_REQUIRED` | 422 | Remittance variance without explanation |
| `NOTHING_TO_REMIT` | 422 | No collected cash to hand over |
| `OVER_REMITTANCE_REASON_REQUIRED` | 422 | More declared than expected, with no reason in `notes` |
| `REMITTANCE_NOT_SUBMITTED` / `REMITTANCE_INVALID_TRANSITION` | 409 | The handover was already counted, disputed or resolved |
| `ADJUSTMENT_EXCEEDS_DIFFERENCE` | 422 | Write-off above what no parcel explains |
| `NOTHING_TO_SETTLE` | 422 | No unsettled COD has reached a hub in the period |
| `SETTLEMENT_STALE` | 409 | A parcel changed after the draft: cancel and draft again |
| `COD_ALREADY_REVERSED` / `COD_HANDOVER_IN_PROGRESS` | 409 | Refund refused: already done, or its cash is being counted |
| `SENDER_CONTACT_REQUIRED` / `SENDER_ADDRESS_REQUIRED` | 422 | A parcel with no sender given and none on the merchant's record |
| `CAPACITY_EXCEEDED` | 422 | Vehicle capacity violated |
| `GEOCODE_CONFIDENCE_TOO_LOW` | 422 | Address unusable for auto-dispatch |
| `RATE_LIMITED` | 429 | With `Retry-After` |

### 1.3 Money representation — on every money field, everywhere

```json
{ "amountMinor": 12500, "currency": "TND", "currencyExponent": 3 }
```

**`currencyExponent` is always present on the wire.** `12500` with exponent `3` is **12.500 TND**. A client assuming 2 decimals renders 125.00 TND — a 10× display error, and 1,000× against a 2-decimal currency. Making the exponent explicit means no client can get this wrong silently.

### 1.4 Pagination

```
GET /v1/shipments?limit=50&cursor=eyJpZCI6...
```
```json
{ "data": [ ... ], "page": { "nextCursor": "eyJpZCI6...", "hasMore": true } }
```
`limit` defaults to 50, caps at 200. **No unbounded list endpoint exists.**

---

## 2. Authentication

### `POST /v1/auth/login` — web users

**Request**
```json
{ "email": "dispatcher@courier.tn", "password": "••••••••", "tenantSlug": "courier-tn" }
```

**Response `200`**
```json
{
  "accessToken": "eyJhbGci...",
  "expiresIn": 600,
  "user": {
    "id": "018f7a11-...",
    "fullName": "Amina Ben Salah",
    "email": "dispatcher@courier.tn",
    "locale": "fr",
    "roles": ["DISPATCHER"],
    "permissions": ["shipment:read", "shipment:assign", "route:publish"],
    "hubScope": ["018f7b00-..."]
  },
  "tenant": {
    "id": "018f7a00-...",
    "name": "Courier TN",
    "defaultCurrency": "TND",
    "currencyExponent": 3,
    "defaultTimezone": "Africa/Tunis",
    "supportedLocales": ["ar", "fr", "en"],
    "features": {
      "COD_ENABLED": true,
      "MULTI_HUB_ENABLED": true,
      "SMS_ENABLED": true,
      "TRACKING_PAGE_ENABLED": true,
      "ROUTE_OPTIMIZATION_ENABLED": true,
      "POD_PHOTO_REQUIRED": false
    }
  }
}
```

Refresh token is set as an `HttpOnly; Secure; SameSite=Strict` cookie — never in the body.

**Notes.** **The `features` map is returned at login** so the UI can render the correct application from the first paint, with no flash of unavailable features. It is a *hint*, not the security boundary — the API guard is.

**Errors.** `401 UNAUTHENTICATED` (uniform response and timing for wrong email vs wrong password) · `403 TENANT_SUSPENDED` · `429 RATE_LIMITED`

---

### `POST /v1/auth/driver/otp/request` · `POST /v1/auth/driver/otp/verify`

**Request (request)**
```json
{ "phone": "+21698123456", "tenantSlug": "courier-tn" }
```
**Response `202`** — `{ "expiresIn": 300, "resendAfter": 60 }`. Returns `202` whether or not the phone exists, to avoid a driver-enumeration oracle.

**Request (verify)**
```json
{ "phone": "+21698123456", "tenantSlug": "courier-tn", "code": "483920", "deviceId": "a3f2...", "appVersion": "1.4.2" }
```
**Response `200`**
```json
{
  "accessToken": "eyJhbGci...",
  "expiresIn": 3600,
  "refreshToken": "rt_...",
  "driver": {
    "id": "018f7a99-...", "fullName": "Karim Trabelsi", "employeeCode": "DRV-042",
    "locale": "ar", "homeHubId": "018f7b00-...", "defaultVehicleId": "018f7c11-..."
  },
  "features": { "COD_ENABLED": true, "POD_PHOTO_REQUIRED": false, "GEOFENCE_ARRIVAL_ENABLED": true }
}
```

**Notes.** Driver access tokens live **1 hour** (not 10 minutes) to survive poor connectivity; `refreshToken` is bound to `deviceId` and server-revocable.

---

## 3. Shipments

### `POST /v1/shipments`

**Auth.** `shipment:create` — Dispatcher, Owner, API client.

**Request**
```json
{
  "externalReference": "ORD-2026-8891",
  "merchantId": "018f7d00-...",
  "serviceLevel": "STANDARD",
  "sender":    { "name": "Boutique Farah", "phone": "+21671234567" },
  "recipient": { "name": "Sonia Gharbi", "phone": "+21620987654", "phoneAlt": "+21698111222" },
  "originAddress":      { "addressId": "018f7e00-..." },
  "destinationAddress": {
    "line1": "Rue de la Liberté, Immeuble Yasmine, Apt 4B",
    "city": "Ariana", "postalCode": "2080", "countryCode": "TN",
    "accessNotes": "Derrière la pharmacie, 2ème étage, sonner 2 fois"
  },
  "promisedFrom": "2026-07-23T08:00:00Z",
  "promisedTo":   "2026-07-23T17:00:00Z",
  "parcelCount": 1,
  "weightGrams": 1200,
  "codAmountMinor": 12500,
  "currency": "TND",
  "requiredSkills": [],
  "customFields": { "giftWrap": true }
}
```

**Response `201`**
```json
{
  "id": "018f7b22-...",
  "trackingNumber": "CTN-8K3M-92XQ",
  "status": "CREATED",
  "codStatus": "PENDING",
  "codAmountMinor": 12500, "currency": "TND", "currencyExponent": 3,
  "destinationAddress": {
    "id": "018f7e11-...",
    "normalisedLine1": "Rue de la Liberté, Immeuble Yasmine, Apt 4B",
    "city": "Ariana", "postalCode": "2080", "countryCode": "TN",
    "location": { "lat": 36.8625, "lon": 10.1956 },
    "geocodeConfidence": 0.72,
    "geocodeSource": "mapbox",
    "timezone": "Africa/Tunis",
    "requiresReview": true
  },
  "legs": [ { "id": "018f7b23-...", "legNumber": 1, "type": "LAST_MILE", "status": "PLANNED" } ],
  "trackingUrl": "https://track.<domain>/fr/courier-tn/CTN-8K3M-92XQ?token=thr3k0.…",
  "createdAt": "2026-07-22T09:14:03.221Z"
}
```

**Notes.**
- `destinationAddress` accepts **either** `addressId` **or** an inline address to resolve.
- **`requiresReview: true`** is returned when `geocodeConfidence` is below the tenant threshold. The shipment is created but **blocked from auto-dispatch** — this is the MENA address-quality control surfacing in the API, not hidden in a background job.
- `codAmountMinor` is rejected if `COD_ENABLED` is off for the tenant.
- `trackingUrl` is ready to send to the recipient. Creating, reading one parcel and `lookup/{trackingNumber}` all return it; it is `null` while `TRACKING_PAGE_ENABLED` is off.
- **`senderName`, `senderPhone` and `origin` are optional for a merchant's parcel** (as built the fields are flat). Whatever is left out comes from the merchant's own record: contact, phone and default pickup address. That address is also where a refused parcel returns to, so it is never guessed: with nothing on file the answer is `422 SENDER_CONTACT_REQUIRED` or `422 SENDER_ADDRESS_REQUIRED`.

**Emits.** `shipment.created`

**Errors.** `422 VALIDATION_FAILED` (missing `recipient.phone` — mandatory, see [02-domain-model §3.6 rule 4](./02-domain-model.md#36-shipment)) · `422 GEOCODE_CONFIDENCE_TOO_LOW` (below hard floor) · `403 FEATURE_NOT_ENTITLED` (COD on a non-COD tenant) · `409` duplicate `externalReference`

---

### `GET /v1/shipments/{id}`

**Response `200`**
```json
{
  "id": "018f7b22-...",
  "trackingNumber": "CTN-8K3M-92XQ",
  "status": "OUT_FOR_DELIVERY",
  "serviceLevel": "STANDARD",
  "merchant": { "id": "018f7d00-...", "name": "Boutique Farah" },
  "recipient": { "name": "Sonia Gharbi", "phone": "+21620987654" },
  "destinationAddress": { "id": "018f7e11-...", "line1": "...", "city": "Ariana",
                          "location": { "lat": 36.8625, "lon": 10.1956 }, "accessNotes": "..." },
  "promisedFrom": "2026-07-23T08:00:00Z",
  "promisedTo": "2026-07-23T17:00:00Z",
  "etaAt": "2026-07-23T14:22:00Z",
  "codAmountMinor": 12500, "currency": "TND", "currencyExponent": 3, "codStatus": "PENDING",
  "attemptCount": 0, "maxAttempts": 3,
  "currentCustody": { "type": "DRIVER", "id": "018f7a99-...", "name": "Karim Trabelsi" },
  "legs": [ { "id": "018f7b23-...", "legNumber": 1, "type": "LAST_MILE", "status": "IN_PROGRESS",
              "routeStopId": "018f7f00-..." } ],
  "assignment": { "routeId": "018f7f10-...", "driverId": "018f7a99-...", "sequence": 7 }
}
```

**Notes.** `codAmountMinor` is **omitted entirely** for roles without `cod:read` (Dispatcher) — field-level authorization, not merely hidden in the UI.

---

### `GET /v1/shipments` — the parcel desk

```
GET /v1/shipments?status=CREATED,ASSIGNED&merchantId=018f7d00-...&q=20%20987%20654&limit=50&cursor=...
```

`q` (2 to 100 characters) looks in the tracking number, the merchant's own reference, the recipient's name and, from four digits on, the recipient's phone however it is spaced. Each row carries `merchantName`.

**Response `200`** — `{ "data": [ ...shipment summaries... ], "page": { "nextCursor": "...", "hasMore": true } }`

Filterable fields are **allow-listed per resource**, and a misspelt filter is a `400`, never a list that quietly ignores it.

---

### `GET /v1/shipments/{id}/proof` — proof of delivery

**Response `200`** — `{ "data": null }` until the parcel is delivered, then:
```json
{ "data": { "podType": "signature", "recipientName": "Sonia Gharbi", "recipientRelationship": "SELF",
            "capturedAt": "2026-07-23T14:19:02Z", "distanceFromDestinationM": 14,
            "media": [ { "id": "018f9...", "purpose": "POD_SIGNATURE", "status": "AVAILABLE" } ] } }
```

Only the pictures the proof cites are listed. A `status` other than `AVAILABLE` means the picture is still on the driver's phone, or was refused. The bytes are read through `GET /v1/media/{id}`.

---

### `GET /v1/shipments/{id}/events` — the custody log

**Response `200`**
```json
{
  "data": [
    { "sequence": 1, "type": "CREATED", "occurredAt": "2026-07-22T09:14:03Z",
      "recordedAt": "2026-07-22T09:14:03Z",
      "actor": { "type": "API_CLIENT", "id": "018f7d00-..." }, "location": null },
    { "sequence": 2, "type": "ASSIGNED", "occurredAt": "2026-07-23T07:02:11Z",
      "recordedAt": "2026-07-23T07:02:11Z",
      "actor": { "type": "DISPATCHER", "id": "018f7a11-...", "name": "Amina Ben Salah" },
      "context": { "routeId": "018f7f10-...", "driverId": "018f7a99-..." } },
    { "sequence": 3, "type": "PICKED_UP", "occurredAt": "2026-07-23T08:31:47Z",
      "recordedAt": "2026-07-23T09:04:12Z",
      "actor": { "type": "DRIVER", "id": "018f7a99-...", "name": "Karim Trabelsi" },
      "location": { "lat": 36.8008, "lon": 10.1817, "accuracyM": 12.4 } }
  ]
}
```

**Notes.** Each event also carries `hubName`, `reasonLabels` (the courier's own wording, by language) and, for callers with `driver:read`, `driverName`. Sequence 3 shows `recordedAt` **33 minutes after** `occurredAt` — an offline capture synced later. This is normal, not an error. **SLA is always measured on `occurredAt`.**

---

### `POST /v1/shipments/{id}/assign`

**Auth.** `shipment:assign` — Dispatcher, Owner.

**Request**
```json
{ "routeId": "018f7f10-...", "legId": "018f7b23-...", "position": 7 }
```

**Response `200`**
```json
{
  "shipmentId": "018f7b22-...", "status": "ASSIGNED",
  "assignment": {
    "routeId": "018f7f10-...", "routeStopId": "018f7f00-...",
    "driverId": "018f7a99-...", "driverName": "Karim Trabelsi",
    "vehicleId": "018f7c11-...", "sequence": 7,
    "plannedArrivalAt": "2026-07-23T14:15:00Z", "etaAt": "2026-07-23T14:22:00Z"
  }
}
```

**Emits.** `shipment.assigned`
**Errors.** `409 ROUTE_NOT_DRAFT` · `422 CAPACITY_EXCEEDED` · `422 GEOCODE_CONFIDENCE_TOO_LOW` · `403 FORBIDDEN` (driver lacks required skill)

---

### `POST /v1/shipments/{id}/deliver` ⭐

**Auth.** Driver only, and only for a shipment in their own custody (invariant I26). The driver is resolved from the token, **never sent in the body**; a body carrying `driverId` is rejected with `400 VALIDATION_FAILED`. Custody is what `out_for_delivery` sets when the route starts, so for a normal day this is "a shipment on their own active route".

**Request**
```json
{
  "attemptId": "018f8a00-...",
  "occurredAt": "2026-07-23T14:02:11.412Z",
  "location": { "lat": 36.8624, "lon": 10.1957, "accuracyM": 8.2 },
  "pod": {
    "type": "SIGNATURE",
    "recipientName": "Sonia Gharbi",
    "recipientRelationship": "SELF",
    "signatureObjectKey": "tenant/018f7a00/pod/018f8a00/sig.png",
    "photoObjectKeys": [],
    "contentHashes": ["sha256:9f2c..."]
  },
  "cod": { "collected": true, "amountMinor": 12500, "currency": "TND", "method": "CASH" },
  "deviceMetadata": { "model": "Redmi Note 12", "os": "Android 14", "appVersion": "1.4.2", "mockLocation": false }
}
```

**Response `200`**
```json
{
  "shipmentId": "018f7b22-...",
  "status": "DELIVERED",
  "codStatus": "COLLECTED",
  "deliveredAt": "2026-07-23T14:02:11.412Z",
  "recordedAt": "2026-07-23T14:47:03.980Z",
  "wasOnTime": true,
  "podId": "018f8b00-...",
  "distanceFromDestinationM": 14,
  "driverCashBalance": { "amountMinor": 87500, "currency": "TND", "currencyExponent": 3 }
}
```

**Notes.**
- **`Idempotency-Key` is critical here.** The driver app is offline-first and will retry. A replay returns this exact response with `Idempotency-Replayed: true` and creates nothing.
- **`occurredAt` comes from the device**; the server records its own receipt time. Both are stored.
- **`driverCashBalance` is returned** so the app can show a running cash total without a second call — a driver needs to know what they are carrying.
- Media is uploaded separately via pre-signed URLs (§8) **before** this call; only object keys travel here. The delivery does not wait on a photo upload.

**Emits (one transaction).** `delivery.attempted` → `pod.captured` → `shipment.delivered` → `cod.collected`

**Errors.** `422 SHIPMENT_INVALID_TRANSITION` (already delivered/returned; reported in preference to `403`, so a late offline retry learns the parcel's real state) · `422 POD_REQUIRED` · `422 COD_AMOUNT_MISMATCH` · `403 FORBIDDEN` (caller is not a driver, or the shipment is not in their custody)

---

### `POST /v1/shipments/{id}/fail`

**Auth.** As `deliver`: driver only, shipment in their custody, driver taken from the token (I26). `403 FORBIDDEN` otherwise.

**Request**
```json
{
  "attemptId": "018f8a01-...",
  "occurredAt": "2026-07-23T15:20:00Z",
  "reasonCode": "CUSTOMER_UNAVAILABLE",
  "reasonNotes": "Appelé 2 fois, pas de réponse",
  "location": { "lat": 36.8626, "lon": 10.1955, "accuracyM": 11.0 },
  "dwellTimeSeconds": 214,
  "photoObjectKeys": ["tenant/018f7a00/attempt/018f8a01/door.jpg"]
}
```

**Response `200`**
```json
{
  "shipmentId": "018f7b22-...", "status": "ATTEMPT_FAILED",
  "attemptNumber": 1, "attemptsRemaining": 2,
  "nextAttemptAt": "2026-07-24T08:00:00Z",
  "willReturn": false
}
```

**Notes.** `reasonCode` must come from the tenant's taxonomy (`GET /v1/config/failure-reasons`) — free text cannot drive automation. `dwellTimeSeconds` feeds the `NO_ATTEMPT_TRACE` fraud rule.

**Emits.** `delivery.attempted`, `delivery.failed`, and `shipment.return_initiated` when the attempt is not re-attemptable — which is decided by the REASON first and only then by the attempt count. A `CUSTOMER_REFUSED` returns on attempt 1; `CUSTOMER_UNAVAILABLE` returns when the cap is reached. Either way the RETURN leg is planned in the same transaction.

---

### `POST /v1/shipments/{id}/return` · `POST /v1/shipments/{id}/return/complete`

The two halves of the RTO lifecycle (01-mvp-scope §4.2 #2.8).

`return` takes `{ "reason": "...", "returnToAddressId"?, "returnHubId"? }` → `200` with status `RETURN_PENDING`. It plans the RETURN leg (domain §3.7 rule 6) and clears `nextAttemptAt`. A dispatcher decides this when the automatic policy has not already.

`return/complete` records the parcel physically back with the merchant:

```json
{ "receivedByName": "Ines (Boutique)", "occurredAt": "2026-07-25T09:12:00Z" }
```

The return is booked to the caller's own driver record when the caller is a driver, and to no driver when staff close it at a counter. It is never booked to a `driverId` from the body; one is rejected with `400 VALIDATION_FAILED` (I26). A driver who is not the shipment's current driver gets `404 NOT_FOUND`: the shipment is outside their read scope (I28), so knowing its id grants nothing. A driver who can see it while another driver holds custody gets `403 FORBIDDEN`.

A staff closure (no driver record behind the caller) also writes an `audit_log` entry, `shipment.return_closed_by_staff`, in the same transaction: the acting user, the status and `codStatus` change, `receivedByName`, and the custody holder at the moment of closure. Staff may close a return a driver is still carrying; the entry is what makes that assertion attributable. It does not reassign or hand over the parcel; those stay explicit workflows.

→ `200` with status `RETURNED`. Permission is **`shipment:deliver`**, not `shipment:update`: handing a parcel back is a custody transfer performed by the driver who carried it, and asserting that a parcel arrived somewhere is not an edit.

**Notes.** Completing the return sets `codStatus` to `CANCELLED` — the cash was never collected and never will be, so leaving it `PENDING` would over-report cash-in-field forever (domain §5.2). `receivedByName` is optional because a return handed back at a hub counter often has no signature, but it is the only record when a merchant later disputes that the parcel came back.

**Emits.** `shipment.return_initiated`, then `shipment.returned` (carrying `codCollected: false` for the merchant SMS).

**Errors.** `422 SHIPMENT_INVALID_TRANSITION` — only `RETURN_PENDING` may be completed, so a parcel still `OUT_FOR_DELIVERY` cannot be declared returned.

---

### `GET /v1/shipments/{id}/documents/{documentType}`

Printable paperwork (01-mvp-scope §4.2 #2.14). `documentType` is
`bon-de-livraison`, `bon-d-envoi` or `bon-de-retour`; `?locale=ar|fr|en` defaults
to the tenant's own language, then French.

**Response `200 text/html`** — a complete, self-contained A5 page, `cache-control:
no-store`.

**⚠️ HTML, not PDF, and deliberately.** Arabic requires bidirectional layout and
contextual glyph shaping; browsers do both natively and Node PDF libraries do
neither, so a generated PDF renders Arabic as disconnected letters in
left-to-right order. The browser's own Print-to-PDF produces a correct PDF from
this page. Nothing is fetched at render time — CSS and the QR SVG are inline, so a
warehouse PC on a bad connection prints the same document as anyone else.

The COD amount is formatted through the currency's real ISO 4217 exponent.
**TND has three decimal places**, so this prints `45,500` in French and Arabic and `45.500` in English, never `45,50`.

**Permission.** `shipment:label` — the same authority as printing the parcel
label, and RLS plus the merchant scope apply, so a merchant cannot fetch a rival's
document.

**Errors.** `404` for an unknown document type · `422 DOCUMENT_NOT_APPLICABLE` for
a return note on a parcel that is not `RETURN_PENDING` or `RETURNED` — that
document would otherwise be signed as proof a merchant took back a parcel still
out for delivery.

---

### `GET /v1/shipments/labels?ids=a,b&locale=fr`

One 100 × 150 mm page per box, up to 100 parcels: tracking number, QR code, recipient, street and the cash to collect. A parcel of three boxes prints "1/3", "2/3", "3/3".

**Permission.** `shipment:label`. **Errors.** `404` for the whole batch if any id is not visible to the caller: a missing label is a parcel that leaves without one.

---

### `POST /v1/shipments/{id}/pickup`

**Permission.** `pickup:assign`. Puts the parcel in a named driver's custody without a scan, so it is for whoever directs drivers. A merchant hands parcels over through a pickup request, where the driver scans them.

---

### `POST /v1/shipments/{id}/cancel` · `POST /v1/shipments/bulk`

`cancel` takes `{ "reason": "MERCHANT_REQUEST", "notes": "..." }` → `200` with new status. Requires `OWNER` if already in custody.

`bulk` accepts a CSV/XLSX upload (multipart) → `202`:
```json
{ "jobId": "018f9000-...", "statusUrl": "/v1/jobs/018f9000-...", "rowCount": 340 }
```
Polling the job returns per-row results with **actionable rejections** — `"Row 47: address could not be geocoded with sufficient confidence"`, not `"validation error"`.

---

## 4. Routes & Dispatch

### `POST /v1/routes`
```json
{ "plannedDate": "2026-07-23", "driverId": "018f7a99-...", "vehicleId": "018f7c11-...", "startHubId": "018f7b00-..." }
```
→ `201` `{ "id": "018f7f10-...", "code": "R-20260723-014", "status": "DRAFT", "stopCount": 0 }`

### `POST /v1/routes/{id}/stops`
```json
{ "legIds": ["018f7b23-...", "018f7b24-..."] }
```
→ `200` with the updated stop list and running capacity utilisation.

Parcels for one person at one place join one stop, including one already on the route.

**Errors.** `409 ROUTE_NOT_DRAFT` · `409 LEG_ALREADY_PLANNED` (names the route) · `422 SHIPMENT_NOT_PLANNABLE` · `422 GEOCODE_CONFIDENCE_TOO_LOW` (names the parcel; place its pin first) · `422 CAPACITY_EXCEEDED`

### `PATCH /v1/routes/{id}` · `POST /{id}/stops/order` · `POST /{id}/stops/{stopId}/skip` · `POST /{id}/cancel`

Added 2026-12-25.

- **PATCH** (`route:create`) changes `driverId`, `vehicleId`, `startHubId`, `endHubId` or `plannedStartAt` of a draft; `null` clears one. `422 DRIVER_NOT_ACTIVE` · `422 VEHICLE_NOT_ACTIVE`.
- **Order** (`route:create`) `{ "stopIds": [...] }` is the dispatcher's own order: every stop, once, or `422 STOP_ORDER_INCOMPLETE`.
- **Skip** (`route:publish`) `{ "reason": "..." }` gives up on a stop of a published or running route. Its parcels go back to the queue and an exception records why. `409 STOP_NOT_OPEN` · `409 ROUTE_NOT_PUBLISHED`.
- **Cancel** (`route:publish`) `{ "reason": "..." }` returns every unfinished parcel to the queue.

### `POST /v1/routes/{id}/optimize`

→ `202` `{ "jobId": "018f9100-...", "statusUrl": "/v1/jobs/018f9100-..." }`

Job result:
```json
{
  "status": "succeeded",
  "result": {
    "routeId": "018f7f10-...", "stopCount": 38,
    "plannedDistanceM": 74200, "plannedDurationS": 21840,
    "solver": "OSRM_NN_2OPT", "solveDurationMs": 412, "usedFallback": false,
    "sequence": [ { "routeStopId": "018f7f00-...", "sequence": 1, "plannedArrivalAt": "2026-07-23T08:20:00Z" } ]
  }
}
```

**Notes.** **`usedFallback` is surfaced deliberately.** A rising fallback rate means route quality is silently degrading — invisible in ordinary metrics. Gated by `ROUTE_OPTIMIZATION_ENABLED`; when off, stops keep their manual order.

**Emits.** `route.optimized`

### `POST /v1/routes/{id}/publish`

→ `200`
```json
{
  "routeId": "018f7f10-...", "status": "PUBLISHED",
  "driverId": "018f7a99-...", "stopCount": 38, "shipmentCount": 41,
  "codShipmentCount": 27,
  "totalCodAmountMinor": 486500, "currency": "TND", "currencyExponent": 3,
  "publishedAt": "2026-07-23T07:02:11Z"
}
```

**Notes.** `totalCodAmountMinor` tells the driver upfront how much cash they will carry — a genuine safety and planning concern, not a nicety.

**Emits.** `route.published`
**Errors.** `422 ROUTE_EMPTY` · `422` no driver / no vehicle · `422 DRIVER_NOT_ACTIVE` · `422 VEHICLE_NOT_ACTIVE` · `422 DRIVER_COD_FROZEN` (cash parcels for a driver whose handover is disputed) · `409` driver already has an `IN_PROGRESS` route

### `GET /v1/routes/{id}/manifest` — the driver's day

```json
{
  "routeId": "018f7f10-...", "code": "R-20260723-014", "status": "IN_PROGRESS",
  "driver": { "id": "018f7a99-...", "fullName": "Karim Trabelsi" },
  "vehicle": { "id": "018f7c11-...", "plateNumber": "123 TU 4567" },
  "summary": { "stopsTotal": 38, "stopsCompleted": 6, "codExpectedMinor": 486500, "codCollectedMinor": 87500 },
  "stops": [
    {
      "id": "018f7f00-...", "sequence": 7, "type": "DELIVERY", "status": "PENDING",
      "location": { "lat": 36.8625, "lon": 10.1956 },
      "address": { "line1": "Rue de la Liberté, Immeuble Yasmine, Apt 4B", "city": "Ariana",
                   "accessNotes": "Derrière la pharmacie, 2ème étage, sonner 2 fois" },
      "plannedArrivalAt": "2026-07-23T14:15:00Z",
      "shipments": [
        { "id": "018f7b22-...", "trackingNumber": "CTN-8K3M-92XQ",
          "recipientName": "Sonia Gharbi", "recipientPhone": "+21620987654",
          "parcelCount": 1, "codAmountMinor": 12500, "currency": "TND", "currencyExponent": 3,
          "requiredPodTypes": ["SIGNATURE"] }
      ]
    }
  ]
}
```

**Notes.** This is the **single payload the driver app caches for offline operation**. It deliberately includes `recipientPhone` and `accessNotes` — without them the driver cannot complete a Tunisian delivery when offline.

**As built (2026-10-19).** Money follows §1.3: each shipment carries `cod: { amountMinor: "12500", currency: "TND", currencyExponent: 3 }` (a decimal **string**), and `summary.codExpected` is a **list, one entry per currency**, never one sum across currencies. Stop coordinates are `latitude`/`longitude`. Before this the route returned the service view with `bigint` amounts, which `JSON.stringify` cannot serialize: every call was a 500.

**Added for the driver app (milestone 2, 2026-10-19).** `startHubId` (where the day starts and the cash goes back: the remittance hub); per stop `addressId` (so a pin correction can be queued offline, §5); per shipment `status` (the server's truth, which the app lays its unsent outcomes over). Because the route version is the manifest's SHA-256, a parcel changing status changes the version, and the next sync carries the fresh manifest.

**Amounts follow the permission (2026-12-25).** Without `cod:read_amount` (a dispatcher), `cod` and `summary.codExpected` are absent here and in the route summary; the distribution note prints a tick where cash is due. The driver of the route sees them: they collect it.

### `GET /v1/dispatch/overview` · `/map` · `/work-queue` · `/exceptions` — the board

Added 2026-12-25. Permission `route:create`.

- **`work-queue`** lists every leg nobody has planned, in due order: `stage` is `READY` (at a hub, or with a driver after a failed attempt), `NOT_COLLECTED` or `IN_TRANSIT`, every one of them when it is absent. Filters: `hubId`, `city`, `needsReview` (the pin is a guess, so the parcel cannot be planned), `q` (tracking number, name or phone). Keyset cursor.
- **`exceptions`** lists what a dispatcher must decide, open ones by default. `POST /exceptions/{id}/resolve` `{ "resolution": "..." }` closes one; the text is audited.
- **`suggest-routes`** `POST { "legIds": [...], "plannedDate": "..." }` ranks that day's drafts by the distance they would gain, each with its reasons.
- **`overview`** counts the queue by stage, the addresses to place, the late routes, the parcels out on no route and the open exceptions.
- **`map?plannedDate=`** gives the positions for the live map: hubs, unplanned parcels that have one, and the stops of that day's routes. At most 2,000 of each, `truncated` when there were more. No names of recipients and no phones.

### `GET /v1/shipments/{id}/legs`

Added 2026-12-25. Permissions `shipment:read` **and** `route:read`, so not a merchant. Each leg with the route, stop (`stopSequence`, 0 based) and driver carrying it.

---

## 5. Driver Operations

### `POST /v1/drivers/{id}/activate` · `/suspend` · `/deactivate`

**Auth.** `driver:update`. No body. The driver's way into the app follows their status:

- **activate** creates their login if they have none, on the phone they are registered with. `USER_PHONE_TAKEN` when that number already opens another account.
- **suspend** ends their sessions and refuses new codes. Everything they hold stays recorded.
- **deactivate** is refused while they hold something: `DRIVER_HOLDS_CASH`, `DRIVER_HOLDS_PARCELS`, `DRIVER_HAS_OPEN_ROUTE`, `DRIVER_SHIFT_OPEN`.

A new `phone` sent to `PATCH /v1/drivers/{id}` moves the login to that number and ends the sessions opened with the old one. A session opened with a code carries the `DRIVER` role only, whatever else the person is.

### `PUT /v1/users/{id}/roles`

**Auth.** `user:manage`. `{ "roles": ["HUB_OPERATOR", "FINANCE"] }` replaces them all, ends the person's sessions, and writes `user.role_granted` / `user.role_revoked` to the audit trail. Refused: `USER_CANNOT_DEMOTE_SELF`, `USER_LAST_OWNER`, `USER_IS_MERCHANT_LOGIN`.

### `POST /v1/drivers/me/shifts` · `POST /v1/drivers/me/shifts/{id}/end`

Start request: `{ "vehicleId": "018f7c11-...", "hubId": "018f7b00-...", "location": {...} }` → `201`
```json
{ "shiftId": "018f8000-...", "startedAt": "2026-07-23T07:30:00Z",
  "telemetryEnabled": true, "telemetryConfig": { "movingIntervalS": 5, "idleIntervalS": 30, "batchIntervalS": 20, "distanceFilterM": 20 } }
```

End response includes an outstanding-cash prompt:
```json
{ "shiftId": "018f8000-...", "endedAt": "2026-07-23T18:05:00Z", "telemetryEnabled": false,
  "outstandingCash": { "amountMinor": 486500, "currency": "TND", "currencyExponent": 3, "remittanceRequired": true } }
```

**Notes.** ⚠️ **`telemetryEnabled: false` is a privacy control.** The server rejects telemetry outside an open shift regardless of what the app sends. `telemetryConfig` is server-driven so sampling can be tuned per tenant without an app release.

**As built (2026-10-10).** The `/drivers/me` form above is not built. The shift routes are `POST /v1/shifts` (body `driverId`, `vehicleId`, optional `hubId`, `startOdometer`, `openingCashMinor`) → `201`, `GET /v1/shifts/{id}` → `200`, and `POST /v1/shifts/{id}/end` (optional `endOdometer`, `closingCashMinor`) → `200`, each returning the shift.

**`GET /v1/shifts/current`** (2026-10-19, `shift:start`) → `200 { "driverId": "…", "shift": { … } | null }`: the caller's own driver record and open shift. The driver app needs both — starting a shift takes `drivers.id`, and telemetry is refused without the open `shiftId` — and could read neither before. A DRIVER login with no driver record is `403`.

**Auth.** `shift:start` (start, read) and `shift:end` (Driver; Owner holds every permission). A driver may start a shift only for their own driver record: any other `driverId`, or a DRIVER login with no driver record, is `403 FORBIDDEN`, opens nothing, and says nothing about the named driver. Another driver's shift is `404 NOT_FOUND` on read and end, exactly like a missing one (domain §3.3 rule 8). A second open shift is `409 DRIVER_SHIFT_OPEN`; ending a closed shift is `422 SHIFT_NOT_OPEN`.

**Emits.** `driver.shift_started` / `driver.shift_ended`

### `POST /v1/telemetry` — GPS batch

```json
{
  "shiftId": "018f8000-...",
  "batchId": "018f8100-...",
  "positions": [
    { "t": "2026-07-23T14:01:51Z", "lat": 36.8620, "lon": 10.1950, "acc": 9.1, "spd": 6.2, "hdg": 145, "bat": 74, "mov": true },
    { "t": "2026-07-23T14:01:56Z", "lat": 36.8622, "lon": 10.1953, "acc": 8.4, "spd": 5.1, "hdg": 148, "bat": 74, "mov": true }
  ]
}
```

**Response `202`** — `{ "accepted": 2, "rejected": 0, "serverTime": "2026-07-23T14:02:03Z" }`

**Notes.**
- **Deliberately terse field names.** At ~10,000 positions/sec this payload is the highest-volume request in the system; `lat` vs `latitude` matters at that rate.
- Rejected outside an open shift, and when accuracy exceeds the threshold.
- **This endpoint is versioned and transport-agnostic on purpose** — it is the first thing extracted to Go, and later moved to MQTT, behind an unchanged contract ([ADR-005](./01-mvp-scope.md#3-adr-005--mvp-deployment-topology)).
- **Emits no business event.** Only geofence transitions cross into the business plane.

### `POST /v1/drivers/me/sync` — offline reconciliation

> **As built (2026-10-19)** — supersedes the sketch below where they differ.
>
> **Request** `{ "deviceId": "pixel-7a", "knownRouteVersions": { "<routeId>": "<sha256>" }, "pendingEvents": [ … ] }`. At most 100 items. Each item is `{ idempotencyKey, type, shipmentId | addressId, payload }`; `type` is `DELIVERED` · `FAILED` · `RETURN_COMPLETED` (with `shipmentId`) or `ADDRESS_CORRECTED` (with `addressId`). `payload` is the body of the online command it replays, **without** its idempotency key (the item's key is the command's), and **must carry `occurredAt`** (device time; more than 5 minutes ahead of the server is refused, slightly ahead is clamped). `lastSyncAt` was dropped: route changes are detected by version, not by time.
>
> **Response `200`** `{ results, activeRoutes, routeUpdates, features, serverTime }`.
> - `results`: one per item, in order. `ACCEPTED` with `replayed` and `resultingStatus`, or `REJECTED` with `code`, `detail`, `action`.
> - `activeRoutes`: every PUBLISHED / IN_PROGRESS route the driver holds, with `version` = SHA-256 of the manifest the device would download. A local route not listed is stale.
> - `routeUpdates`: the full manifest, **only** for routes whose version the device did not send. An unchanged day costs nothing to re-sync.
> - `features`: every flag, so the app replaces rather than merges.
>
> **Action rules.** A refused `DELIVERED` or `RETURN_COMPLETED` (something that physically happened: a parcel and maybe cash changed hands) is always `ESCALATE_TO_DISPATCHER`, never discarded. Otherwise 403/404/409 → `DISCARD_AND_REFRESH`; 5xx/429/unexpected → `RETRY_LATER`; malformed or contradictory (400/422, a reused key, an unreadable item) → `ESCALATE_TO_DISPATCHER`. **Per-parcel order is kept:** once an item for a parcel or address is held back (retry or escalate), every later item for it in the batch is `HELD_BEHIND_EARLIER_ITEM` / `RETRY_LATER`, unexecuted.
>
> Each item runs through the same service, state machine, RLS scope and idempotency binding as the online route. `route:read` gates the call; each item is checked against its own command's permission. A non-driver, or a DRIVER login with no driver record, is `403`. Photos are not in the batch: they go through `POST /v1/media/presign` (§8) on their own queue, and a delivery cites the issued keys.

```json
{
  "deviceId": "a3f2...",
  "lastSyncAt": "2026-07-23T13:40:00Z",
  "pendingEvents": [
    { "idempotencyKey": "018f8c00-...", "type": "DELIVERED", "shipmentId": "018f7b22-...", "payload": { } },
    { "idempotencyKey": "018f8c01-...", "type": "FAILED",    "shipmentId": "018f7b25-...", "payload": { } }
  ]
}
```

**Response `200`**
```json
{
  "results": [
    { "idempotencyKey": "018f8c00-...", "status": "ACCEPTED", "shipmentId": "018f7b22-..." },
    { "idempotencyKey": "018f8c01-...", "status": "REJECTED", "code": "SHIPMENT_INVALID_TRANSITION",
      "detail": "Shipment was cancelled by dispatcher at 14:10.", "action": "DISCARD_AND_REFRESH" }
  ],
  "routeUpdates": [ { "routeId": "018f7f10-...", "version": 4, "changedStopIds": ["018f7f0a-..."] } ],
  "featureUpdates": { "POD_PHOTO_REQUIRED": true },
  "serverTime": "2026-07-23T14:02:03Z"
}
```

**Notes.** **Per-item results, never all-or-nothing.** One rejected event must not block the other nineteen. `action` tells the app exactly what to do — `DISCARD_AND_REFRESH`, `RETRY_LATER`, or `ESCALATE_TO_DISPATCHER` — instead of leaving it to guess. This is where offline-first is either real or theatre.

### `POST /v1/drivers/me/routes/{id}/start` · `/complete` — the driver runs their own route

Added 2026-10-19 (milestone 2). Permission **`route:drive`** (DRIVER; deliberately narrow: start and complete only, no planning, no re-assignment). `200 { "id", "status" }`. The route must be the caller's own: another driver's route is `404`, exactly like a missing one; a non-driver or a DRIVER login with no driver record is `403`. Start runs the same `RouteService.start` as dispatch: every leg in the driver's custody goes `OUT_FOR_DELIVERY`; the rest stay where they are and raise an exception (domain §3.9 rule 9). Complete is `422` while a stop is open.

**Stops settle themselves.** After each delivery, failure or return recorded through sync, every open stop (PENDING/ARRIVED) of an IN_PROGRESS route that serves the parcel is checked: once every parcel at the stop has an outcome, the stop becomes `COMPLETED` (at least one delivered) or `FAILED` (`failureReason: "NO_PARCEL_DELIVERED"`), and `stop.completed` is published. Without this a route could never be completed from the app.

### `POST /v1/addresses/{id}/corrections` — driver pin correction (2.10)

Permission `address:correct` (DRIVER, DISPATCHER, OWNER). Implemented 2026-10-19, migration 0051. A pin placed by staff is stored as `geocode_source = manual`; only a driver's is `driver_corrected` (2026-12-25).

```json
{
  "idempotencyKey": "018f8c10-...",
  "coordinates": { "lat": 34.7405, "lng": 10.7605 },
  "accuracyM": 6,
  "accessNotes": "Portail vert, 2e étage",
  "occurredAt": "2026-10-19T09:41:07Z"
}
```

**Response `201`**
```json
{
  "id": "019a0c2e-...", "addressId": "018f7e11-...", "status": "APPLIED",
  "from": { "lat": 34.74, "lng": 10.76 }, "to": { "lat": 34.7405, "lng": 10.7605 },
  "distanceMovedM": 71, "accuracyM": 6, "confidenceBefore": 1,
  "accessNotes": "Portail vert, 2e étage",
  "occurredAt": "2026-10-19T09:41:07.000Z", "recordedAt": "2026-10-19T09:52:30.114Z",
  "correctedByUserId": "...", "driverId": "...",
  "reviewedByUserId": null, "reviewedAt": null, "reviewNote": null,
  "address": { "rawInput": "...", "city": "Sfax" }
}
```

`status` is the outcome, decided in one transaction under the address row lock:

| Status | When | Effect on the address |
|---|---|---|
| `APPLIED` | Moved ≤ 2 km, or there was no pin | Pin moved, `geocode_source = driver_corrected`, confidence 1, `address.geocode_corrected` emitted, audited |
| `PENDING_REVIEW` | Moved > 2 km (docs/03 guard on `CorrectAddressGeocode`), unless staff replace a pin below the 0.7 dispatch floor: that one was a guess, and there is nothing to protect | None until a dispatcher decides |
| `SUPERSEDED` | `occurredAt` is not after the observation behind the current pin | None. A late offline sync never restores an older pin |

**Notes.**
- **Which address a driver may correct is RLS (0050)**: the origin or destination of a shipment they may read, a stop on their route, or a pickup assigned to them. Anything else, a colleague's included, is `404`.
- **`occurredAt` is device time and decides "newer".** More than 5 minutes ahead of the server is `400 VALIDATION_FAILED`; within that it is clamped to server time, so one phone with a wrong clock cannot outrank every later correction.
- **Idempotent on `idempotencyKey`.** The same caller and the same body returns the recorded outcome with `Idempotency-Replayed: true`, even after the parcel moved to someone else. Any other use of the key is `422 IDEMPOTENCY_KEY_REUSED`.
- `address` is `null` when the caller can no longer see the address.

### Review queue — `GET /v1/address-corrections` · `/count` · `/{id}` · `POST /{id}/approve` · `POST /{id}/reject`

Permission `address:review` (DISPATCHER, OWNER; never DRIVER). List filters: `status`, `addressId`; keyset pagination on `id`, oldest first. `/count` returns `{ "pending": 3 }` for the sidebar badge. Approve/reject take an optional body `{ "note": "..." }`.

- **Approve** applies the pin from the address *as it is now*. If a newer observation was applied while it waited, the correction becomes `SUPERSEDED` instead (with the reviewer recorded).
- **Reject** never touches the address; audited as `address.geocode_correction_rejected`.
- Repeating the same decision returns the row unchanged; a different decision is `409 CORRECTION_NOT_PENDING`.
- **Separation of duties:** the author of a correction cannot decide it (`403`), which matters for an OWNER, who holds both permissions.

---

## 6. Hub & Custody

### `/v1/manifests` — what moves between hubs

| Call | Needs | Does |
|---|---|---|
| `POST /v1/manifests` | `manifest:seal` | Opens one: `type` and its two ends |
| `POST /{id}/items` · `DELETE /{id}/items/{shipmentId}` | `manifest:seal` | Loads or takes off a parcel, while `OPEN`. Name it by `trackingNumber` or `shipmentId`, not both |
| `POST /{id}/seal` · `/{id}/dispatch` | `manifest:seal` | Freezes the contents; records the departure (`LINEHAUL` and `TRANSFER` only) |
| `POST /{id}/receive` · `/receive/batch` | `manifest:receive` | One scan, or up to 200 queued offline, each with its own verdict |
| `POST /{id}/finalise-receipt` | `manifest:receive` | Whatever was not scanned becomes `MISSING` |
| `POST /{id}/discrepancies/resolve` · `/{id}/reconcile` | `manifest:receive` | Explains one difference; closes the manifest |
| `GET /v1/manifests?status&type&fromHubId&toHubId` · `/{id}` · `/by-code/{code}` · `/{id}/items` · `/{id}/discrepancies` | `manifest:read` | Hubs, drivers and vehicles come with their names |

Finalise → `200`
```json
{ "manifestId": "018fa000-...", "expectedCount": 128, "scannedCount": 127, "discrepancyCount": 2,
  "missing": [ { "kind": "MISSING", "trackingNumber": "CTN-8K3M-92XQ", "shipmentId": "018f7b90-...",
                 "resolutionReason": null, "resolvedAt": null } ],
  "unexpected": [ { "kind": "UNEXPECTED", "trackingNumber": "CTN-1A2B-33CD", "...": "..." } ] }
```

**Notes.** Receipt is a **physical scan loop, not a bulk-confirm button**. Someone with a `hubScope` sees only manifests that leave or reach their hubs (`404` otherwise); only the sending hub fills and sends one, only the receiving hub receives it (`403`). Custody moves as each parcel is scanned in. A parcel received although nobody recorded its departure gets that departure written first, and an unexpected one is booked in at the receiving hub once somebody explains it. 🟥 Hotspot H2 (accountability) is unresolved.

### `POST /v1/hubs/{hubId}/inbound` · `/inbound/batch` — arrivals without a manifest

`{ "idempotencyKey": "...", "trackingNumber": "CTN-8K3M-92XQ" }` → `200` with `status` `ACCEPTED` or `REJECTED` and, when refused, a `code`: `SHIPMENT_NOT_FOUND`, `SHIPMENT_AT_ANOTHER_HUB` or `SHIPMENT_NOT_RECEIVABLE`. A refusal is not an error: the operator is unloading and keeps scanning.

**Emits.** `manifest.sealed` / `.dispatched` / `.received` / `.discrepancy_raised` / `.reconciled`

### `POST /v1/hubs/{hubId}/deactivate`

**Auth.** `hub:manage`. A hub closes empty: `HUB_HOLDS_PARCELS`, `HUB_HAS_OPEN_MANIFESTS` or `HUB_HOLDS_CASH` says what is left.

---

## 7. Finance

Every amount is a decimal **string** of minor units, because a JSON number loses precision and a `bigint` cannot be serialized at all. `date`, `from`, `to` and the settlement period are days on the **tenant's own calendar**.

### `GET /v1/finance/drivers/{id}/cash`

**Auth.** `cod:remit_receive`. `?currency` defaults to the tenant's.

```json
{
  "driverId": "018f7a99-...", "fullName": "Karim Trabelsi", "employeeCode": "D-014",
  "balance": { "amountMinor": "486500", "currency": "TND", "currencyExponent": 3 },
  "pendingMinor": "0",
  "carriedMinor": "500",
  "unremittedCollections": [
    { "shipmentId": "018f7b22-...", "trackingNumber": "CTN-8K3M-92XQ",
      "amountMinor": "12500", "collectedAt": "2026-07-23T14:02:11Z" }
  ],
  "unremittedCount": 27,
  "oldestCollectionAt": "2026-07-23T09:12:00Z",
  "remittanceOverdue": false
}
```
`pendingMinor` is declared and waiting to be counted. `carriedMinor` is what no parcel explains: an old shortage (positive) or surplus (negative). At most 200 collections are listed, oldest first; `unremittedCount` is always the full number. Overdue means older than the tenant's `remittanceSlaHours` (billing settings, 24 by default).

### `GET /v1/finance/me/cash` — the driver's own wallet

**Auth.** `cod:collect`. The driver is the login (I26); the request names nobody. `403` for a login that is no driver.

The shape above, plus:

```json
{
  "toHandOver": { "amountMinor": "486500", "currency": "TND", "currencyExponent": 3 },
  "handovers": [
    { "id": "018f7c31-...", "code": "RM-20260723-004", "status": "CONFIRMED",
      "expectedAmountMinor": "120000", "declaredAmountMinor": "120000",
      "countedAmountMinor": "120000", "submittedAt": "2026-07-23T17:40:00Z" }
  ],
  "hubs": [ { "id": "018f7b00-...", "name": "Tunis Centre" } ]
}
```
`toHandOver` is what a hub would expect now: held and not declared yet, never negative. Collections the ledger consumer has not reached are recorded first, exactly as a handover does, so the phone never shows less than the hub is about to expect. `hubs` lists the open ones, the driver's own first.

### `POST /v1/finance/drivers/{id}/cash-adjustments`

**Auth.** `ledger:adjust`, never the driver's own login. Writes off a difference; audited.

```json
{ "direction": "SHORTAGE", "amountMinor": "500", "reason": "Agreed with the driver", "idempotencyKey": "..." }
```
→ `200` with the body of `GET …/cash`. **Errors.** `422 ADJUSTMENT_EXCEEDS_DIFFERENCE` (more than `carriedMinor`).

### `POST /v1/finance/remittances`

**Auth.** `cod:collect` (Driver; Owner holds every permission). A driver may name only their own driver record in `driverId`; any other id, or a DRIVER login with no driver record, is `403 FORBIDDEN` and records nothing. The error says nothing about the named driver (domain §3.13 rule 12).

```json
{ "driverId": "018f7a99-...", "hubId": "018f7b00-...", "declaredAmountMinor": "486500", "currency": "TND",
  "idempotencyKey": "...", "notes": "..." }
```
→ `201`
```json
{ "id": "018fb000-...", "code": "RM-20260723-7F3A21", "status": "SUBMITTED",
  "driverId": "018f7a99-...", "driverName": "Karim Trabelsi", "driverCode": "D-014",
  "hubId": "018f7b00-...", "hubName": "Hub Tunis",
  "expectedAmountMinor": "486500", "declaredAmountMinor": "486500", "countedAmountMinor": null,
  "varianceMinor": "0", "varianceDirection": null,
  "currency": "TND", "currencyExponent": 3,
  "shipmentCount": 27, "shipmentIds": ["..."],
  "shipments": [ { "shipmentId": "...", "trackingNumber": "...", "amountMinor": "12500", "collectedAt": "...", "reversed": false } ],
  "recentVariances": { "count": 0, "netMinor": "0" } }
```
**Errors.** `422 NOTHING_TO_REMIT` · `422 OVER_REMITTANCE_REASON_REQUIRED` (declared above expected without `notes`) · `422 IDEMPOTENCY_KEY_REUSED`.

### `GET /v1/finance/remittances` · `/{id}`

**Auth.** `cod:remit_receive`, limited to the caller's hubs. Filters: `status` (or `OPEN`: submitted and disputed), `driverId`, `hubId`, `from`, `to`. `recentVariances` is this driver's counted differences over the last 30 days.

### `POST /v1/finance/remittances/{id}/confirm`

**Auth.** `cod:remit_receive` — **never** the driver whose cash it is.

```json
{ "countedAmountMinor": "486000", "varianceReason": "Short 500, driver acknowledged", "notes": "Repays next shift" }
```
→ `200`: the handover, plus
```json
{
  "status": "CONFIRMED",
  "countedAmountMinor": "486000",
  "varianceMinor": "-500",
  "varianceDirection": "SHORTAGE",
  "ledgerTransactionId": "018fb100-...",
  "driverBalanceAfter": { "amountMinor": "500", "currency": "TND", "currencyExponent": 3 }
}
```

**Notes.** **All three amounts appear in the response.** `-500` minor units on a 3-decimal currency is **0.500 TND**, not 5.00. `driverBalanceAfter` is `500` because the shortfall remains the driver's liability until repaid or written off — the ledger never silently absorbs a discrepancy.

**Emits.** `cod.cash_remitted`, `cod.variance_detected`
**Errors.** `422 VARIANCE_REASON_REQUIRED` · `409 REMITTANCE_NOT_SUBMITTED`

### `POST /v1/finance/remittances/{id}/dispute` · `/resolve`

Dispute (`cod:remit_receive`): `{ "reason": "...", "countedAmountMinor?": "480000" }`. Nothing is posted. Resolve (`ledger:adjust`): `{ "countedAmountMinor": "486000", "resolution": "..." }`; posts and answers exactly as a confirmation. **Errors.** `409 REMITTANCE_INVALID_TRANSITION`.

### `GET /v1/finance/cash-in-field`

**Auth.** `ledger:read`.

```json
{
  "total": { "amountMinor": "4820000", "currency": "TND", "currencyExponent": 3 },
  "owedToMerchants": { "amountMinor": "9130000", "currency": "TND", "currencyExponent": 3 },
  "byDriver": [ { "driverId": "018f7a99-...", "fullName": "Karim Trabelsi", "employeeCode": "D-014",
                  "amountMinor": "486500", "pendingMinor": "0", "carriedMinor": "0",
                  "oldestCollectionAt": "2026-07-23T09:12:00Z", "overdue": false } ],
  "asOf": "2026-07-23T18:30:00Z"
}
```
**Notes.** Read **synchronously from the ledger**, never from an eventually-consistent projection. This is money.

### `GET /v1/finance/reconciliation?date&currency`

**Auth.** `ledger:read`. `date` defaults to today.

```json
{
  "date": "2026-07-23", "currency": "TND", "currencyExponent": 3,
  "collectedMinor": "4820000", "collectedCount": 212,
  "remittedMinor": "4819500", "varianceMinor": "-500", "shortageMinor": "500", "surplusMinor": "0",
  "reversedMinor": "0", "outstandingMinor": "0", "outstandingCount": 0,
  "reconciled": false
}
```
`outstanding` is what was collected **on that day** and no hub has counted yet. `reconciled` is true when nothing is outstanding and the counts matched.

### Settlements — `GET` · `POST /v1/finance/settlements` · `GET /eligible` · `/{id}` · `/{id}/shipments` · `/{id}/payment-note` · `POST /{id}/approve` · `/mark-paid` · `/cancel`

| Route | Auth |
|---|---|
| `GET` list, one, `/shipments`, `/payment-note` | `settlement:read`. A merchant: their own, from `APPROVED` on |
| `GET /eligible`, `POST` (draft), `/cancel` | `settlement:draft` |
| `/approve` | `settlement:approve`, FINANCE or OWNER, never the drafter |
| `/mark-paid` | `settlement:mark_paid` |

`GET /eligible` lists who can be paid: `settleableMinor` (at a hub), `awaitingMinor` (collected, not counted yet), `recoverableMinor` (paid out, then refunded: comes off the next payment) and `oldestDay`.

Draft: `{ "merchantId", "periodFrom", "periodTo", "currency", "deliveryFeesMinor?" }`. Every other amount is computed.

**Errors.** `422 NOTHING_TO_SETTLE` · `422 SETTLEMENT_FEES_EXCEED_GROSS` · `409 SETTLEMENT_NOT_DRAFT` / `_NOT_APPROVED` / `_NOT_CANCELLABLE` · `409 SETTLEMENT_STALE`.

Approve is rejected with `403 FORBIDDEN` when the approver created the draft — separation of duties, enforced in the domain service, not the controller.

---

## 7b. Recipients

### `GET /v1/recipients` · `/{id}` · `PATCH /{id}` · `POST /{id}/block` · `/{id}/unblock`

`q` searches the name and the phone. The counters (`totalShipments`, `successfulDeliveries`, `failedDeliveries`) are counted from the parcels when asked for, never stored, so they cannot drift.

`block` needs a reason and is for the owner alone. A blocked phone refuses new parcels with `422 RECIPIENT_BLOCKED` on every way in: the desk, the merchant portal and CSV import. Parcels already on their way are still delivered. Both actions are in the audit log.

---

## 8. Media Upload

### `POST /v1/media/presign`
```json
{ "idempotencyKey": "018f8c20-...", "purpose": "POD_PHOTO", "shipmentId": "018f7b22-...", "contentType": "image/jpeg", "sizeBytes": 184320 }
```
→ `200`
```json
{ "objectKey": "tenant/018f7a00/pod/018f8a00/photo-1.jpg",
  "uploadUrl": "https://storage.../presigned...", "expiresIn": 900,
  "requiredHeaders": { "Content-Type": "image/jpeg" } }
```

**Notes.** Direct-to-storage upload. The API never proxies binaries. Keys are **tenant-prefixed** and the presigned URL is scoped to that prefix. Content type is allow-listed and magic-bytes verified server-side after upload.

**As built (2026-10-19).** Permission `shipment:deliver`; the parcel must be visible to the caller (RLS: a driver's own) and `OUT_FOR_DELIVERY`. The response is `201` and carries `id`, `status`, `uploadUrl`, `expiresIn` and `requiredHeaders` (`content-type` and `content-length` are signed: send exactly those). `purpose` is `POD_PHOTO` or `POD_SIGNATURE`; `contentType` `image/jpeg` or `image/png`; `sizeBytes` 1 to 10 MB. At most 1 signature and 5 photos per parcel, not counting rejected ones (`409 MEDIA_LIMIT_REACHED`); a parcel not out for delivery is `409 MEDIA_NOT_ACCEPTED`. A replayed key returns the same slot with a **fresh** URL while it still waits (`Idempotency-Replayed: true`), and `uploadUrl: null` once it was verified.

### `POST /v1/media/{id}/complete` · `GET /v1/media/{id}`

`complete` (`shipment:deliver`) is called by the app after the PUT succeeds. It reads the object back and verifies size, real type and the absence of EXIF/XMP, then runs the malware scan, and returns `AVAILABLE` or `REJECTED` with `rejectionReason` (`SIZE_MISMATCH` · `TYPE_MISMATCH` · `EXIF_PRESENT` · `MALWARE`). Nothing uploaded yet is `409 MEDIA_NOT_UPLOADED` and changes nothing; storage down is `503 STORAGE_UNAVAILABLE`; both are retryable. A decided slot is returned as it is. Upload and `complete` work after the parcel is `DELIVERED`: the delivery event usually syncs first.

`GET` (`shipment:read`, RLS-narrowed like the shipment) returns the artifact and a 5-minute `viewUrl` on the storage origin, only when `AVAILABLE`.

**Delivery binding.** `pod.signatureObjectKey` and `pod.photoObjectKeys` on `POST /v1/shipments/{id}/deliver` must be keys issued for that parcel, for the matching purpose, and not `REJECTED`: otherwise `422 POD_MEDIA_UNKNOWN`. A slot still pending upload is accepted (offline-first).

---

## 9. Public Tracking (unauthenticated)

### `GET /v1/track/{tenantSlug}/{trackingNumber}?token=...`

```json
{
  "trackingNumber": "CTN-8K3M-92XQ",
  "status": "OUT_FOR_DELIVERY",
  "statusLabel": { "ar": "قيد التوصيل", "fr": "En cours de livraison", "en": "Out for delivery" },
  "recipientFirstName": "Sonia",
  "destinationCity": "Ariana",
  "destinationMasked": "Rue de la Liberté, Imm. Y••••••, Apt ••",
  "etaFrom": "2026-07-23T14:10:00Z",
  "etaTo": "2026-07-23T14:40:00Z",
  "timeline": [
    { "type": "CREATED",          "occurredAt": "2026-07-22T09:14:03Z", "location": "Tunis" },
    { "type": "PICKED_UP",        "occurredAt": "2026-07-23T08:31:47Z", "location": "Tunis" },
    { "type": "OUT_FOR_DELIVERY", "occurredAt": "2026-07-23T13:05:00Z", "location": "Ariana" }
  ],
  "codAmountMinor": 12500, "currency": "TND", "currencyExponent": 3,
  "carrier": { "name": "Courier TN", "supportPhone": "+21671000000" },
  "canReschedule": false
}
```

**Notes — this is the most exposed endpoint in the system:**
- **Minimal PII by design.** First name only, masked address, **no phone number**, no other shipments, no driver identity.
- Token is unguessable, HMAC-verified, expiring, and scoped to **one** shipment. It is `<expiry>.<128-bit signature>`; the courier and the parcel it signs are in the path, which keeps the link short enough for one SMS.
- `statusLabel` is pre-localised into all three languages so the page renders correctly with no client-side dictionary.
- **Live driver position is not exposed at MVP** — it reveals a courier's whereabouts to anyone holding a link.
- Rate-limited harder than any authenticated endpoint. Gated by `TRACKING_PAGE_ENABLED`.

---

## 10. WebSocket (dispatcher)

**`wss://api.<domain>/v1/realtime`** — access token in the handshake (`Authorization: Bearer`). The socket is closed with `4401` when that token expires; reconnect with a new one. Needs `driver:location:read_live`.

**Client → server**
```json
{ "op": "subscribe", "channels": ["drivers:viewport"], "viewport": [10.10, 36.79, 10.28, 36.90] }
{ "op": "subscribe", "channels": ["route:018f7f10-...", "shipment:018f7b22-..."] }
```

**Server → client**
```json
{ "op": "positions", "ts": "2026-07-23T14:02:03Z",
  "drivers": [ { "id": "018f7a99-...", "lat": 36.8622, "lon": 10.1953, "hdg": 148, "spd": 5.1, "bat": 74 } ] }

{ "op": "shipment_updated", "shipment": { "id": "018f7b22-...", "trackingNumber": "SD-8K3M-92XQ", "status": "DELIVERED" } }

{ "op": "alert", "severity": "warning", "code": "MANIFEST_DISCREPANCY", "manifestId": "018f7a99-..." }
```

`shipment_updated` carries the parcel's present status, not the one of the event that caused it, and goes to every dispatcher of the tenant. The worker's `realtime` consumer sends both.

**Rules.** One coalesced `positions` frame per second per client (never one per driver) · viewport-scoped · server verifies tenant ownership of every subscription · under backpressure, drop superseded `positions` frames but **never** `shipment_updated` or `alert`.

---

## 11. Config (drives UI without a release)

### `GET /v1/config/bootstrap`
```json
{
  "features": { "COD_ENABLED": true, "SMS_ENABLED": true, "POD_PHOTO_REQUIRED": false },
  "failureReasons": [
    { "code": "CUSTOMER_UNAVAILABLE", "labels": { "ar": "العميل غير متوفر", "fr": "Client absent", "en": "Customer unavailable" }, "allowsReattempt": true },
    { "code": "INSUFFICIENT_CASH",    "labels": { "ar": "نقص في السيولة",   "fr": "Fonds insuffisants", "en": "Insufficient cash" }, "allowsReattempt": true },
    { "code": "CUSTOMER_REFUSED",     "labels": { "ar": "رفض العميل",       "fr": "Refus du client",    "en": "Customer refused" }, "allowsReattempt": false }
  ],
  "podTypes": ["SIGNATURE", "PHOTO", "OTP"],
  "currency": { "code": "TND", "exponent": 3, "symbol": "د.ت" },
  "timezone": "Africa/Tunis",
  "locales": ["ar", "fr", "en"],
  "weekendDays": [6, 7]
}
```

**Notes.** One call at app start supplies everything needed to render correctly. **Failure reasons are tenant-configured data, not a hardcoded enum** — a new reason code is a config change, not a release. `allowsReattempt` drives the app's flow directly.

---

### `GET /health` · `GET /ready` (unauthenticated)

`/health` says the process answers. `/ready` also asks PostgreSQL and Valkey, and answers `503` when either is gone: it is what the load balancer and the proxy ask, so an instance that cannot work gets no requests. Neither says why.

### `/v1/operating-config` — how the courier works

**Auth.** `tenant:update`. `GET` returns working hours, holidays, failure reasons and SLA templates. `PUT /working-hours`, `POST /holidays`, `PUT /failure-reasons/{code}` and `PUT /sla-templates/{serviceLevel}` replace one part, and take effect on the next attempt, promise or complaint deadline.

---

## 12. Contract Governance

| Practice | Rule |
|---|---|
| Source of truth | OpenAPI 3.1 **generated from Zod schemas** — spec cannot drift from implementation |
| Breaking-change gate | Automated spec diff in CI; breaking change without a version bump fails the build |
| Client types | TypeScript types generated from the spec, shared by dispatcher, admin, tracking page, and driver app |
| Sandbox | Seeded demo tenant with simulated driver movement |
| Field-level authz | Response shaping by role is part of the contract (see COD omission in §3), not an afterthought |

---

## 13. Open Items

| # | Item | Blocked on |
|---|---|---|
| AC1 | Confirm whether the tracking page should expose live driver position (privacy vs. customer expectation) | Product + H4 |
| AC2 | Confirm failure-reason taxonomy with a real Tunisian courier | MVP-O4 / DM5 |
| AC3 | Decide whether partial COD collection needs an API shape | H3 / DM3 |
| AC4 | Confirm driver token TTL of 1 hour against real connectivity in rural governorates | Field test |
| AC5 | Idempotency-key expiry: how long `shipment_command_keys` rows are kept, and the retention job that purges them. Must exceed the longest offline window of the driver app | Driver-app offline budget + retention jobs (S5) |
