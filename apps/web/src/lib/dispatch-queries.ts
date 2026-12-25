import { apiFetch, orNotFound } from "./api";
import { fetchDrivers, fetchHubs, fetchPage, fetchVehicles } from "./queries";
import type { PaginatedResult } from "./queries";

/** The dispatcher's day (docs/05 §4). Amounts are absent for whoever may not read them. */

interface Cod {
  readonly amountMinor: string;
  readonly currency: string;
  readonly currencyExponent: number;
}

export interface WaitingParcel {
  readonly legId: string;
  readonly legType: string;
  readonly shipmentId: string;
  readonly trackingNumber: string;
  readonly shipmentStatus: string;
  readonly merchantName: string;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly addressId: string | null;
  readonly street: string | null;
  readonly city: string | null;
  /** False: nowhere to drive to, so it cannot be planned yet. */
  readonly located: boolean;
  readonly needsReview: boolean;
  readonly parcelCount: number;
  readonly weightGrams: number;
  readonly attemptCount: number;
  readonly dueAt: string;
  readonly heldAt: {
    readonly type: "HUB" | "DRIVER";
    readonly id: string;
    readonly name: string;
  } | null;
  readonly cod?: Cod;
}

export async function fetchWorkQueue(
  cursor: string | undefined,
  filters: Readonly<Record<string, string>>,
): Promise<PaginatedResult<WaitingParcel>> {
  return fetchPage<WaitingParcel>("/v1/dispatch/work-queue", cursor, 50, filters);
}

export interface DispatchOverview {
  readonly ready: number;
  readonly notCollected: number;
  readonly inTransit: number;
  readonly addressesToCheck: number;
  readonly outWithoutRoute: number;
  readonly lateRoutes: number;
  readonly openExceptions: number;
}

export async function fetchDispatchOverview(): Promise<DispatchOverview> {
  return apiFetch<DispatchOverview>("/v1/dispatch/overview");
}

export interface DispatchException {
  readonly id: string;
  readonly kind: string;
  readonly shipmentId: string | null;
  readonly trackingNumber: string | null;
  readonly shipmentStatus: string | null;
  readonly routeId: string | null;
  readonly routeCode: string | null;
  readonly manifestId: string | null;
  readonly manifestCode: string | null;
  readonly driverName: string | null;
  readonly detail: Readonly<Record<string, unknown>>;
  readonly skipReason: string | null;
  readonly occurredAt: string;
  readonly resolvedAt: string | null;
  readonly resolution: string | null;
}

export async function fetchExceptions(
  status: "OPEN" | "RESOLVED",
  cursor?: string,
  limit = 50,
): Promise<PaginatedResult<DispatchException>> {
  return fetchPage<DispatchException>("/v1/dispatch/exceptions", cursor, limit, { status });
}

export interface RouteSummary {
  readonly id: string;
  readonly code: string;
  readonly status: string;
  readonly driverId: string | null;
  readonly driverName: string | null;
  readonly vehicleId: string | null;
  readonly vehiclePlate: string | null;
  readonly startHubId: string | null;
  readonly startHubName: string | null;
  readonly plannedDate: string;
  readonly plannedStartAt: string | null;
  readonly actualStartAt: string | null;
  readonly actualEndAt: string | null;
  /** Metres and seconds, null until the stops have been put in order. */
  readonly plannedDistanceM: number | null;
  readonly plannedDurationS: number | null;
  readonly actualDistanceM: number | null;
  readonly actualDurationS: number | null;
  readonly cancelReason: string | null;
  readonly progress: {
    readonly total: number;
    readonly completed: number;
    readonly failed: number;
    readonly skipped: number;
    readonly parcels: number;
  };
  readonly delayMinutes: number | null;
}

export async function fetchRoutes(
  filters: Readonly<Record<string, string>>,
  cursor?: string,
  limit = 50,
): Promise<PaginatedResult<RouteSummary>> {
  return fetchPage<RouteSummary>("/v1/routes", cursor, limit, filters);
}

export interface RouteDetail extends RouteSummary {
  readonly load: {
    readonly parcels: number;
    readonly weightGrams: number;
    readonly capacity: {
      readonly parcels: number | null;
      readonly weightGrams: number | null;
    } | null;
  };
}

export async function fetchRoute(id: string): Promise<RouteDetail> {
  return orNotFound(apiFetch<RouteDetail>(`/v1/routes/${encodeURIComponent(id)}`));
}

export interface RouteStop {
  readonly id: string;
  readonly sequence: number;
  readonly type: string;
  readonly status: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly plannedArrivalAt: string | null;
  readonly actualArrivalAt: string | null;
  readonly actualDepartureAt: string | null;
  readonly failureReason: string | null;
  readonly address: {
    readonly line1: string | null;
    readonly city: string | null;
    readonly accessNotes: string | null;
  } | null;
  readonly shipments: readonly {
    readonly shipmentId: string;
    readonly trackingNumber: string;
    readonly recipientName: string;
    readonly recipientPhone: string;
    readonly parcelCount: number;
    readonly status: string;
    readonly cod?: Cod;
  }[];
}

export interface RouteManifest {
  readonly summary: { readonly codExpected?: readonly Cod[] };
  readonly stops: readonly RouteStop[];
}

export async function fetchRouteManifest(id: string): Promise<RouteManifest> {
  return orNotFound(apiFetch<RouteManifest>(`/v1/routes/${encodeURIComponent(id)}/manifest`));
}

/** A draft some parcels could join, with the reasons to choose it or not. */
export interface RouteSuggestion {
  readonly routeId: string;
  readonly code: string;
  readonly driverName: string | null;
  readonly vehiclePlate: string | null;
  readonly detourM: number;
  readonly stopsBefore: number;
  readonly stopsAfter: number;
  readonly fits: boolean;
  readonly parcels: { readonly planned: number; readonly capacity: number | null };
  readonly deliveriesInArea: number;
}

export interface Choice {
  readonly value: string;
  readonly label: string;
}

/** Who can drive, with what, from where: only what can work today. */
/** Where everything of the day is, for the live map. */
export interface DispatchMap {
  readonly hubs: readonly {
    readonly id: string;
    readonly name: string;
    readonly lat: number;
    readonly lng: number;
  }[];
  readonly waiting: readonly {
    readonly shipmentId: string;
    readonly trackingNumber: string;
    readonly needsReview: boolean;
    readonly lat: number;
    readonly lng: number;
  }[];
  readonly stops: readonly {
    readonly id: string;
    readonly routeId: string;
    readonly routeCode: string;
    readonly driverName: string | null;
    readonly sequence: number;
    readonly status: string;
    readonly lat: number;
    readonly lng: number;
  }[];
  readonly truncated: boolean;
}

/** A driver's latest position. `bat` is a percentage; `at` when it was measured. */
export interface LivePosition {
  readonly driverId: string;
  readonly lat: number;
  readonly lon: number;
  readonly hdg: number | null;
  readonly bat: number | null;
  readonly at: string;
}

export async function fetchDispatchMap(plannedDate: string): Promise<DispatchMap> {
  return apiFetch<DispatchMap>(`/v1/dispatch/map?plannedDate=${plannedDate}`);
}

/** Every driver online, and when the list was made. */
export interface LivePositions {
  readonly at: string;
  readonly positions: readonly LivePosition[];
}

export async function fetchLivePositions(): Promise<LivePositions> {
  // Before asking: a move during the request is newer than this list.
  const at = new Date().toISOString();
  const { data } = await apiFetch<{ data: readonly LivePosition[] }>("/v1/drivers/positions/live");
  return { at, positions: data };
}

export async function fetchRouteChoices(): Promise<{
  readonly drivers: readonly Choice[];
  readonly vehicles: readonly Choice[];
  readonly hubs: readonly Choice[];
}> {
  const [drivers, vehicles, hubs] = await Promise.all([
    fetchDrivers(null, 200, "ACTIVE"),
    fetchVehicles(null, 200, "ACTIVE"),
    fetchHubs(),
  ]);
  return {
    drivers: drivers.data.map((d) => ({ value: d.id, label: `${d.fullName} (${d.employeeCode})` })),
    vehicles: vehicles.data.map((v) => ({ value: v.id, label: v.plateNumber })),
    hubs: hubs.data
      .filter((hub) => hub.status === "ACTIVE")
      .map((hub) => ({ value: hub.id, label: hub.name })),
  };
}
