import { WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const environmentGrantsListQuery = createEnvironmentRpcQueryAtomFamily(
  connectionAtomRuntime,
  {
    label: "environment-data:auth:environment-grants",
    tag: WS_METHODS.authListEnvironmentGrants,
    staleTimeMs: 15_000,
    idleTtlMs: 5 * 60_000,
  },
);

export const environmentGrantUpsertCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:auth:upsert-environment-grant",
  tag: WS_METHODS.authUpsertEnvironmentGrant,
});

export const environmentGrantRevokeCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:auth:revoke-environment-grant",
  tag: WS_METHODS.authRevokeEnvironmentGrant,
});

export const environmentAccessAuditLogCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:auth:list-access-audit-log",
  tag: WS_METHODS.authListAccessAuditLog,
});
