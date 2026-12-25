import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import type { ZodError } from "zod";

import { ApiError } from "./api";
import { FIELD_FOR_ERROR } from "./api-errors";
import { INITIAL_STATE, fieldErrorsFrom } from "./form-state";
import type { FormState } from "./form-state";
import { toLocale } from "./i18n";

/** What the person typed was refused before anything was sent. */
export function invalid(error: ZodError): FormState {
  return { error: "validation", fieldErrors: fieldErrorsFrom(error) };
}

/**
 * Sends one command for a form, and turns a refusal into something the form shows.
 *
 * Some refusals name an input: a taken plate number is a problem with that box,
 * not with the request, so it is attached there (`FIELD_FOR_ERROR`). A server
 * that never answered is reported as such, because the command may have gone
 * through and sending it again blindly is how a payment is made twice.
 */
export async function runCommand(
  locale: string,
  command: () => Promise<unknown>,
): Promise<FormState> {
  try {
    await command();
  } catch (error) {
    // Next signals a redirect by throwing; it must reach Next, not the form.
    unstable_rethrow(error);
    if (error instanceof ApiError) {
      return refused(error);
    }
    if (neverAnswered(error)) {
      return { error: "UNAVAILABLE", fieldErrors: {} };
    }
    throw error;
  }
  // The whole console: a command changes its own page, the lists that show the
  // same thing, and the counts in the sidebar.
  revalidatePath(`/${toLocale(locale)}`, "layout");
  return INITIAL_STATE;
}

export function refused(error: ApiError): FormState {
  const field = FIELD_FOR_ERROR[error.code];
  return field !== undefined && Object.keys(error.fieldErrors).length === 0
    ? { error: error.code, fieldErrors: { [field]: error.code } }
    : { error: error.code, fieldErrors: error.fieldErrors };
}

/** `fetch` fails with a TypeError when nothing answers, and a TimeoutError when it is too slow. */
function neverAnswered(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError");
}
