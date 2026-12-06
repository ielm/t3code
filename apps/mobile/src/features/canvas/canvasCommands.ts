import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { CanvasError, type CanvasCallResult } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import type { CanvasCallOutcome } from "./canvasBridge";

const isCanvasError = Schema.is(CanvasError);

export function canvasCommandFailure(cause: Cause.Cause<unknown>): {
  readonly reason: string;
  readonly message: string;
} {
  const error = Cause.squash(cause);
  if (isCanvasError(error)) return { reason: error.reason, message: error.message };
  return {
    reason: "function-failed",
    message:
      error instanceof Error && error.message.trim() !== ""
        ? error.message
        : m(msg("The environment request failed.")),
  };
}

export function canvasCallOutcome(
  result: AtomCommandResult<CanvasCallResult, unknown>,
): CanvasCallOutcome {
  return result._tag === "Success"
    ? { ok: true, value: result.value.value }
    : { ok: false, ...canvasCommandFailure(result.cause) };
}
