import { apiFetch } from "./api";

export interface FailureReason {
  readonly code: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly allowsReattempt: boolean;
  readonly fault: string;
  readonly displayOrder: number;
  readonly active: boolean;
}

interface ServicePromise {
  readonly serviceLevel: string;
  readonly deliveryHours: number;
  readonly reattemptDelayHours: number;
  readonly maxAttempts: number;
}

export interface OperatingSettings {
  readonly workingHours: readonly {
    /** 1 = Monday … 7 = Sunday. */
    readonly dayOfWeek: number;
    readonly opensAt: string;
    readonly closesAt: string;
    readonly isWorking: boolean;
  }[];
  readonly holidays: readonly { readonly day: string; readonly label: string }[];
  readonly failureReasons: readonly FailureReason[];
  readonly slaTemplates: readonly ServicePromise[];
}

export async function fetchOperatingSettings(): Promise<OperatingSettings> {
  return apiFetch<OperatingSettings>("/v1/operating-config");
}
