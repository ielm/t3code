import { useAtomValue } from "@effect/atom-react";
import {
  acceptManagedRelayEnvironmentGrant,
  acceptManagedRelaySharedThread,
  createManagedRelayQueryManager,
  declineManagedRelayEnvironmentGrant,
  declineManagedRelaySharedThread,
  deregisterManagedRelayEnvironment,
  ManagedRelay,
  managedRelaySessionAtom,
  readManagedRelaySnapshotState,
  updateManagedRelayAccountPreferences,
} from "@t3tools/client-runtime/relay";
import {
  createAtomCommandScheduler,
  createRuntimeCommand,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import type {
  RelayAccountPreferences,
  RelayClientEnvironmentRecord,
  RelayHostRequest,
  RelayListPeopleResponse,
  RelayListSharedThreadsResponse,
} from "@t3tools/contracts/relay";
import { AsyncResult, Atom } from "effect/reactivity";

import * as Runtime from "../../lib/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { relayEnvironmentDiscovery } from "../../state/relay";

const managedRelayAtomRuntime = Atom.runtime(Runtime.layer);

const managedRelayQueryManager = createManagedRelayQueryManager(managedRelayAtomRuntime, {
  onHostLinked: (registry) =>
    void runAtomCommand(registry, relayEnvironmentDiscovery.refreshAfterMutation, undefined),
});

const managedRelayMutationScheduler = createAtomCommandScheduler();

export const deregisterManagedRelayEnvironmentCommand = createRuntimeCommand(
  managedRelayAtomRuntime,
  {
    label: "mobile:managed-relay:deregister-environment",
    scheduler: managedRelayMutationScheduler,
    concurrency: {
      mode: "serial",
      key: (input: { readonly accountId: string; readonly environmentId: EnvironmentId }) =>
        input.accountId,
    },
    execute: (input, registry) => deregisterManagedRelayEnvironment(registry, input),
  },
);

export const updateManagedRelayAccountPreferencesCommand = createRuntimeCommand(
  managedRelayAtomRuntime,
  {
    label: "mobile:managed-relay:update-account-preferences",
    scheduler: managedRelayMutationScheduler,
    concurrency: {
      mode: "serial",
      key: (input: { readonly accountId: string }) => input.accountId,
    },
    execute: (
      input: { readonly accountId: string; readonly autoAcceptShares: boolean },
      registry,
    ) => updateManagedRelayAccountPreferences(registry, input),
  },
);

export const acceptManagedRelayEnvironmentGrantCommand = createRuntimeCommand(
  managedRelayAtomRuntime,
  {
    label: "mobile:managed-relay:accept-environment-grant",
    scheduler: managedRelayMutationScheduler,
    concurrency: {
      mode: "serial",
      key: (input: { readonly accountId: string }) => input.accountId,
    },
    execute: (input: { readonly accountId: string; readonly grantId: string }, registry) =>
      acceptManagedRelayEnvironmentGrant(registry, input),
  },
);

export const declineManagedRelayEnvironmentGrantCommand = createRuntimeCommand(
  managedRelayAtomRuntime,
  {
    label: "mobile:managed-relay:decline-environment-grant",
    scheduler: managedRelayMutationScheduler,
    concurrency: {
      mode: "serial",
      key: (input: { readonly accountId: string }) => input.accountId,
    },
    execute: (input: { readonly accountId: string; readonly grantId: string }, registry) =>
      declineManagedRelayEnvironmentGrant(registry, input),
  },
);

export const acceptManagedRelaySharedThreadCommand = createRuntimeCommand(managedRelayAtomRuntime, {
  label: "mobile:managed-relay:accept-shared-thread",
  scheduler: managedRelayMutationScheduler,
  concurrency: {
    mode: "serial",
    key: (input: { readonly accountId: string }) => input.accountId,
  },
  execute: (input: { readonly accountId: string; readonly shareId: string }, registry) =>
    acceptManagedRelaySharedThread(registry, input),
});

export const declineManagedRelaySharedThreadCommand = createRuntimeCommand(
  managedRelayAtomRuntime,
  {
    label: "mobile:managed-relay:decline-shared-thread",
    scheduler: managedRelayMutationScheduler,
    concurrency: {
      mode: "serial",
      key: (input: { readonly accountId: string }) => input.accountId,
    },
    execute: (input: { readonly accountId: string; readonly shareId: string }, registry) =>
      declineManagedRelaySharedThread(registry, input),
  },
);

const EMPTY_ENVIRONMENTS_ATOM = Atom.make(
  AsyncResult.success<ReadonlyArray<RelayClientEnvironmentRecord>>([]),
).pipe(Atom.keepAlive, Atom.withLabel("managed-relay:mobile:environments:null"));

const EMPTY_CATALOG_ATOM = Atom.make(
  AsyncResult.success<ManagedRelay.ManagedRelayEnvironmentsCatalog>({
    environments: [],
    shared: [],
    pendingInvites: [],
  }),
).pipe(Atom.keepAlive, Atom.withLabel("managed-relay:mobile:environments-catalog:null"));

const EMPTY_PEOPLE_ATOM = Atom.make(
  AsyncResult.success<RelayListPeopleResponse>({ circles: [], people: [] }),
).pipe(Atom.keepAlive, Atom.withLabel("managed-relay:mobile:people:null"));

const EMPTY_PREFERENCES_ATOM = Atom.make(
  AsyncResult.success<RelayAccountPreferences>({ autoAcceptShares: true }),
).pipe(Atom.keepAlive, Atom.withLabel("managed-relay:mobile:account-preferences:null"));

const EMPTY_SHARED_THREADS_ATOM = Atom.make(
  AsyncResult.success<RelayListSharedThreadsResponse>({ shared: [], pendingInvites: [] }),
).pipe(Atom.keepAlive, Atom.withLabel("managed-relay:mobile:shared-threads:null"));

export function useManagedRelaySharedThreads() {
  const session = useAtomValue(managedRelaySessionAtom);
  const accountId = session?.accountId ?? null;
  const atom = accountId
    ? managedRelayQueryManager.sharedThreadsAtom(accountId)
    : EMPTY_SHARED_THREADS_ATOM;
  const snapshot = readManagedRelaySnapshotState(useAtomValue(atom));
  const refresh = () => {
    if (accountId) {
      managedRelayQueryManager.refreshSharedThreads(appAtomRegistry, accountId);
    }
  };
  return { ...snapshot, accountId, refresh };
}

export function useManagedRelayEnvironmentsCatalog() {
  const session = useAtomValue(managedRelaySessionAtom);
  const accountId = session?.accountId ?? null;
  const atom = accountId
    ? managedRelayQueryManager.environmentsCatalogAtom(accountId)
    : EMPTY_CATALOG_ATOM;
  const snapshot = readManagedRelaySnapshotState(useAtomValue(atom));
  const refresh = () => {
    if (accountId) {
      managedRelayQueryManager.refreshEnvironments(appAtomRegistry, accountId);
    }
  };
  return { ...snapshot, accountId, refresh };
}

export function useManagedRelayPeople() {
  const session = useAtomValue(managedRelaySessionAtom);
  const accountId = session?.accountId ?? null;
  const atom = accountId ? managedRelayQueryManager.peopleAtom(accountId) : EMPTY_PEOPLE_ATOM;
  const snapshot = readManagedRelaySnapshotState(useAtomValue(atom));
  const refresh = () => {
    if (accountId) {
      managedRelayQueryManager.refreshPeople(appAtomRegistry, accountId);
    }
  };
  return { ...snapshot, accountId, refresh };
}

export function useManagedRelayAccountPreferences() {
  const session = useAtomValue(managedRelaySessionAtom);
  const accountId = session?.accountId ?? null;
  const atom = accountId
    ? managedRelayQueryManager.accountPreferencesAtom(accountId)
    : EMPTY_PREFERENCES_ATOM;
  const snapshot = readManagedRelaySnapshotState(useAtomValue(atom));
  const refresh = () => {
    if (accountId) {
      managedRelayQueryManager.refreshAccountPreferences(appAtomRegistry, accountId);
    }
  };
  return { ...snapshot, accountId, refresh };
}

export function useManagedRelayEnvironments() {
  const session = useAtomValue(managedRelaySessionAtom);
  const accountId = session?.accountId ?? null;
  const atom = accountId
    ? managedRelayQueryManager.environmentsAtom(accountId)
    : EMPTY_ENVIRONMENTS_ATOM;
  const result = useAtomValue(atom);
  const snapshot = readManagedRelaySnapshotState(result);
  const refresh = () => {
    if (accountId) {
      managedRelayQueryManager.refreshEnvironments(appAtomRegistry, accountId);
    }
  };

  return {
    ...snapshot,
    accountId,
    refresh,
  };
}

export function refreshManagedRelayEnvironments(): void {
  const session = appAtomRegistry.get(managedRelaySessionAtom);
  if (session) {
    managedRelayQueryManager.refreshEnvironments(appAtomRegistry, session.accountId);
  }
}

export const decideManagedRelayHostRequestCommand = createRuntimeCommand(managedRelayAtomRuntime, {
  label: "mobile:managed-relay:decide-host-request",
  scheduler: managedRelayMutationScheduler,
  concurrency: { mode: "serial", key: (input: { readonly accountId: string }) => input.accountId },
  execute: (input: Parameters<typeof managedRelayQueryManager.decideHostRequest>[1], registry) =>
    managedRelayQueryManager.decideHostRequest(registry, input),
});

const EMPTY_HOST_REQUESTS_ATOM = Atom.make(
  AsyncResult.success<ReadonlyArray<RelayHostRequest>>([]),
).pipe(Atom.keepAlive, Atom.withLabel("managed-relay:mobile:host-requests:null"));

/** Pending and approved machine requests. Polls while a component reads it. */
export function useManagedRelayHostRequests() {
  const accountId = useAtomValue(managedRelaySessionAtom)?.accountId ?? null;
  const atom = accountId
    ? managedRelayQueryManager.hostRequestsAtom(accountId)
    : EMPTY_HOST_REQUESTS_ATOM;
  const snapshot = readManagedRelaySnapshotState(useAtomValue(atom));
  const refresh = () => {
    if (accountId) managedRelayQueryManager.refreshHostRequests(appAtomRegistry, accountId);
  };
  return { ...snapshot, accountId, refresh };
}
