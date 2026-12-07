import { WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const threadSharesListQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:auth:thread-shares-list",
  tag: WS_METHODS.threadSharesList,
  staleTimeMs: 15_000,
  idleTtlMs: 5 * 60_000,
});

export const threadShareUpsertCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:auth:thread-shares-upsert",
  tag: WS_METHODS.threadSharesUpsert,
});

export const threadShareRevokeCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:auth:thread-shares-revoke",
  tag: WS_METHODS.threadSharesRevoke,
});

export const threadSharePresenceQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:auth:thread-shares-presence",
  tag: WS_METHODS.threadSharesPresence,
  staleTimeMs: 8_000,
  refreshIntervalMs: 10_000,
  idleTtlMs: 2 * 60_000,
});
