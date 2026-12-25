import { apiFetch, orNotFound } from "./api";

export interface DriverDetail {
  readonly id: string;
  readonly userId: string | null;
  readonly employeeCode: string;
  readonly fullName: string;
  readonly phone: string;
  /** Whether it is on file. The number itself never leaves the API here. */
  readonly hasNationalId: boolean;
  readonly hasLicence: boolean;
  readonly licenceExpiryAt: string | null;
  /** PENDING | ACTIVE | INACTIVE | SUSPENDED. */
  readonly status: string;
  readonly employmentType: string;
  readonly homeHubId: string | null;
  readonly defaultVehicleId: string | null;
  readonly locale: string;
  readonly appVersion: string | null;
}

export interface VehicleDetail {
  readonly id: string;
  readonly plateNumber: string;
  readonly type: string;
  readonly make: string | null;
  readonly model: string | null;
  readonly year: number | null;
  readonly capacityWeightGrams: number;
  readonly capacityVolumeCm3: number;
  readonly capacityParcels: number;
  /** ACTIVE | MAINTENANCE | INACTIVE. */
  readonly status: string;
  readonly homeHubId: string | null;
  readonly insuranceExpiryAt: string | null;
  readonly inspectionExpiryAt: string | null;
}

export async function fetchDriver(id: string): Promise<DriverDetail> {
  return orNotFound(apiFetch<DriverDetail>(`/v1/drivers/${encodeURIComponent(id)}`));
}

export async function fetchVehicle(id: string): Promise<VehicleDetail> {
  return orNotFound(apiFetch<VehicleDetail>(`/v1/vehicles/${encodeURIComponent(id)}`));
}
