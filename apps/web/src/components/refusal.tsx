import { apiErrorMessage } from "@/lib/api-errors";
import type { FormState } from "@/lib/form-state";
import type { Locale } from "@/lib/i18n";

/**
 * Why the server said no, in the reader's language, beside the button.
 *
 * A form whose inputs carry their own messages passes `inputsExplain`, so a
 * mistyped field is not reported twice.
 */
export function Refusal({
  state,
  locale,
  inputsExplain = false,
}: {
  state: FormState;
  locale: Locale;
  inputsExplain?: boolean;
}) {
  if (state.error === null || (inputsExplain && state.error === "validation")) {
    return null;
  }
  return (
    <p role="alert" className="max-w-prose text-sm font-medium text-red-700">
      {apiErrorMessage(state.error, locale)}
    </p>
  );
}
