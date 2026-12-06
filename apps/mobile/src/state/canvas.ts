import { useAtomValue } from "@effect/atom-react";
import { createCanvasEnvironmentAtoms } from "@t3tools/client-runtime/state/canvas";
import type { CanvasSnapshot, EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";

export const canvasEnvironment = createCanvasEnvironmentAtoms(connectionAtomRuntime);

const EMPTY_CANVASES: ReadonlyArray<CanvasSnapshot> = [];

const threadCanvasesAtom = Atom.family((key: string) => {
  const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
  const snapshots = canvasEnvironment.snapshots({ environmentId, input: { threadId } });
  return Atom.make((get) => {
    const result = get(snapshots);
    if (!AsyncResult.isSuccess(result)) {
      return { loaded: false, canvases: EMPTY_CANVASES } as const;
    }
    return {
      loaded: true,
      canvases: Array.from(result.value.values()),
    } as const;
  }).pipe(Atom.withLabel(`mobile-canvas-list:${key}`));
});

const threadCanvasCountAtom = Atom.family((key: string) => {
  const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
  const snapshots = canvasEnvironment.snapshots({ environmentId, input: { threadId } });
  return Atom.make((get) => {
    const result = get(snapshots);
    return AsyncResult.isSuccess(result) ? result.value.size : 0;
  }).pipe(Atom.withLabel(`mobile-canvas-count:${key}`));
});

const canvasSnapshotFamily = Atom.family((key: string) => {
  const [environmentId, threadId, name] = JSON.parse(key) as [EnvironmentId, ThreadId, string];
  const snapshots = canvasEnvironment.snapshots({ environmentId, input: { threadId } });
  return Atom.make((get) => {
    const result = get(snapshots);
    return AsyncResult.isSuccess(result) ? (result.value.get(name) ?? null) : null;
  }).pipe(Atom.withLabel(`mobile-canvas-snapshot:${key}`));
});

export const canvasSnapshotAtom = (threadRef: ScopedThreadRef, name: string) =>
  canvasSnapshotFamily(JSON.stringify([threadRef.environmentId, threadRef.threadId, name]));

export function useThreadCanvases(environmentId: EnvironmentId, threadId: ThreadId) {
  return useAtomValue(threadCanvasesAtom(JSON.stringify([environmentId, threadId])));
}

export function useThreadCanvasCount(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  enabled = true,
) {
  const count = useAtomValue(threadCanvasCountAtom(JSON.stringify([environmentId, threadId])));
  return enabled ? count : 0;
}
