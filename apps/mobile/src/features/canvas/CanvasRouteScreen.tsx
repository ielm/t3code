import { useAtomMount, useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  type CanvasLibraryEntry,
  type CanvasName,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { msg, T, useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { environmentCatalog } from "../../connection/catalog";
import { m } from "../../i18n/messages";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { canvasEnvironment, canvasSnapshotAtom, useThreadCanvases } from "../../state/canvas";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { canvasCallOutcome, canvasCommandFailure } from "./canvasCommands";
import {
  canvasClientOrigin,
  canvasUrlNeedsMint,
  canvasUrlRenewalDelay,
  type MintedCanvasUrl,
  resolveCanvasUrl,
} from "./canvasUrl";
import { CanvasWebView } from "./CanvasWebView";

type CanvasUrlState =
  | { readonly _tag: "Minted"; readonly minted: MintedCanvasUrl }
  | { readonly _tag: "Failed"; readonly message: string }
  | null;

type CanvasRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly canvasName?: string;
}>;

export function CanvasRouteScreen({ route }: CanvasRouteScreenProps) {
  const navigation = useNavigation();
  const { environmentId, threadId, canvasName } = route.params;
  return (
    <CanvasScreen
      environmentId={EnvironmentId.make(environmentId)}
      threadId={ThreadId.make(threadId)}
      initialCanvasName={canvasName}
      onClose={() => navigation.goBack()}
    />
  );
}

/**
 * Interactive canvas host for a thread, rendered either full-screen (`ThreadCanvas`) or inside the
 * iPad inspector (`onMaximize` provided).
 */
export function CanvasScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly initialCanvasName?: string | undefined;
  readonly onClose: () => void;
  readonly onMaximize?: ((canvasName?: string) => void) | undefined;
}) {
  const { environmentId, threadId, onClose, onMaximize } = props;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeVariables } = useAppearancePreferences();
  const { canvases, loaded } = useThreadCanvases(environmentId, threadId);
  const [selectedName, setSelectedName] = useState<string | null>(props.initialCanvasName ?? null);
  const [libraryEntries, setLibraryEntries] = useState<ReadonlyArray<CanvasLibraryEntry>>([]);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [openingLibraryKey, setOpeningLibraryKey] = useState<string | null>(null);

  const listLibrary = useAtomCommand(canvasEnvironment.libraryList, { reportFailure: false });
  const openLibraryCanvas = useAtomCommand(canvasEnvironment.libraryOpen, { reportFailure: false });
  const saveLibraryCanvas = useAtomCommand(canvasEnvironment.librarySave, { reportFailure: false });
  const canOpenLibrary = useAtomValue(canvasEnvironment.libraryOpen.permissionAtom(environmentId));
  const canSaveLibrary = useAtomValue(canvasEnvironment.librarySave.permissionAtom(environmentId));

  const activeCanvas =
    (selectedName !== null ? canvases.find((canvas) => canvas.name === selectedName) : undefined) ??
    canvases[0] ??
    null;

  const refreshLibrary = useEffectEvent(
    (targetEnvironmentId: EnvironmentId, targetThreadId: ThreadId) => {
      void listLibrary({
        environmentId: targetEnvironmentId,
        input: { threadId: targetThreadId },
      }).then((result) => {
        setLibraryLoaded(true);
        if (result._tag === "Success") {
          setLibraryEntries(result.value.entries);
        }
      });
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads saved and starter library canvases for this thread's launcher menu
  useEffect(() => {
    refreshLibrary(environmentId, threadId);
  }, [environmentId, threadId]);

  const handleOpenLibraryEntry = async (entry: CanvasLibraryEntry) => {
    const key = `${entry.scope}:${entry.name}`;
    setOpeningLibraryKey(key);
    const result = await openLibraryCanvas({
      environmentId,
      input: { threadId, scope: entry.scope, name: entry.name },
    });
    setOpeningLibraryKey(null);
    if (result._tag === "Success") {
      setSelectedName(result.value.name);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not open canvas`, canvasCommandFailure(result.cause).message);
    }
  };

  const handleSaveToLibrary = async (name: CanvasName, to: "personal" | "project") => {
    const result = await saveLibraryCanvas({
      environmentId,
      input: { threadId, name, to },
    });
    if (result._tag === "Success") {
      refreshLibrary(environmentId, threadId);
      Dialog.alert(
        gt`Canvas saved`,
        to === "project" ? gt`Saved to this project's library.` : gt`Saved to your library.`,
      );
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not save canvas`, canvasCommandFailure(result.cause).message);
    }
  };

  const launcherActions = [
    ...libraryEntries.map((entry) => ({
      id: `open:${entry.scope}:${entry.name}`,
      title: entry.title,
      subtitle: entry.scope === "project" ? gt`Project library` : gt`Saved`,
      disabled: !canOpenLibrary || openingLibraryKey !== null,
    })),
    ...(activeCanvas !== null && canSaveLibrary
      ? [
          {
            id: "save:user",
            title: gt`Save to my library`,
            image: "bookmark",
          },
          {
            id: "save:project",
            title: gt`Save to project library`,
            image: "folder.badge.plus",
          },
        ]
      : []),
  ];

  const handleLauncherAction = (actionId: string) => {
    if (actionId === "save:user" && activeCanvas !== null) {
      void handleSaveToLibrary(activeCanvas.name, "personal");
      return;
    }
    if (actionId === "save:project" && activeCanvas !== null) {
      void handleSaveToLibrary(activeCanvas.name, "project");
      return;
    }
    if (actionId.startsWith("open:")) {
      const rest = actionId.slice("open:".length);
      const sep = rest.indexOf(":");
      if (sep === -1) return;
      const scope = rest.slice(0, sep);
      const name = rest.slice(sep + 1);
      const entry = libraryEntries.find(
        (candidate) => candidate.scope === scope && candidate.name === name,
      );
      if (entry !== undefined) void handleOpenLibraryEntry(entry);
    }
  };

  const title = activeCanvas?.title ?? gt`Canvases`;

  return (
    <SafeAreaView
      edges={onMaximize ? [] : ["left", "right", "bottom"]}
      style={{
        flex: 1,
        backgroundColor: themeVariables["--color-sheet-solid"],
        paddingTop: onMaximize ? 0 : insets.top,
      }}
    >
      <View className="flex-row items-center gap-2 border-b border-border px-3 py-2">
        <ControlPill icon="xmark" accessibilityLabel={gt`Close canvas`} onPress={onClose} />
        <View className="min-w-0 flex-1">
          {canvases.length > 1 ? (
            <Menu
              accessible
              accessibilityLabel={gt`Switch canvas`}
              accessibilityRole="button"
              actions={canvases.map((canvas) => ({
                id: canvas.name,
                title: canvas.title,
                state: canvas.name === activeCanvas?.name ? "on" : "off",
              }))}
              onPressAction={({ nativeEvent }) => setSelectedName(nativeEvent.event)}
            >
              <View className="flex-row items-center gap-1.5 py-1">
                <SymbolView
                  name="square.grid.2x2"
                  size={14}
                  tintColorClassName="accent-foreground-muted"
                />
                <Text className="shrink font-t3-medium text-sm text-foreground" numberOfLines={1}>
                  {title}
                </Text>
                <Text className="text-xs text-foreground-muted">({canvases.length})</Text>
              </View>
            </Menu>
          ) : (
            <View className="flex-row items-center gap-1.5 py-1">
              <SymbolView
                name="square.grid.2x2"
                size={14}
                tintColorClassName="accent-foreground-muted"
              />
              <Text className="shrink font-t3-medium text-sm text-foreground" numberOfLines={1}>
                {title}
              </Text>
            </View>
          )}
        </View>
        {launcherActions.length > 0 ? (
          <Menu
            accessible
            accessibilityLabel={gt`Open or save canvas`}
            accessibilityRole="button"
            actions={launcherActions}
            onPressAction={({ nativeEvent }) => handleLauncherAction(nativeEvent.event)}
          >
            <ControlPill icon="plus" accessibilityLabel={gt`Open or save canvas`} />
          </Menu>
        ) : null}
        {onMaximize ? (
          <ControlPill
            icon="arrow.up.left.and.arrow.down.right"
            accessibilityLabel={gt`Maximize canvas`}
            onPress={() => onMaximize(activeCanvas?.name)}
          />
        ) : null}
      </View>

      {activeCanvas !== null ? (
        <CanvasSurfaceBody
          key={`${environmentId}:${threadId}:${activeCanvas.name}`}
          environmentId={environmentId}
          threadId={threadId}
          name={activeCanvas.name}
        />
      ) : !loaded && !libraryLoaded ? (
        <View className="flex-1 items-center justify-center">
          <AppActivityIndicator color={themeVariables["--color-icon"]} />
        </View>
      ) : libraryEntries.length > 0 ? (
        <ScrollView className="flex-1" contentContainerClassName="gap-3 p-4">
          <Text className="text-xs font-t3-medium uppercase tracking-wide text-foreground-muted">
            <T>Open a canvas</T>
          </Text>
          {libraryEntries.map((entry) => {
            const key = `${entry.scope}:${entry.name}`;
            const opening = openingLibraryKey === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="button"
                disabled={!canOpenLibrary || openingLibraryKey !== null}
                onPress={() => void handleOpenLibraryEntry(entry)}
                className="flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3.5 active:opacity-75"
              >
                <SymbolView
                  name="square.grid.2x2"
                  size={18}
                  tintColorClassName="accent-foreground"
                />
                <View className="min-w-0 flex-1">
                  <Text className="font-t3-medium text-sm text-foreground" numberOfLines={1}>
                    {entry.title}
                  </Text>
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {entry.scope === "project" ? gt`Project library` : gt`Saved library`}
                  </Text>
                </View>
                {opening ? (
                  <AppActivityIndicator color={themeVariables["--color-icon"]} />
                ) : (
                  <SymbolView name="plus" size={15} tintColorClassName="accent-foreground-muted" />
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <View className="flex-1 items-center justify-center px-6">
          <EmptyState
            title={gt`No canvases yet`}
            detail={gt`Ask the agent to open a canvas, or save one to your library on desktop.`}
          />
        </View>
      )}
    </SafeAreaView>
  );
}

function CanvasSurfaceBody(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly name: CanvasName;
}) {
  const { environmentId, threadId, name } = props;
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const snapshot = useAtomValue(canvasSnapshotAtom(threadRef, name));
  const connection = usePreparedConnection(environmentId);
  const origin = canvasClientOrigin(Option.getOrNull(connection)?.httpBaseUrl);
  const pageRevision = snapshot?.pageRevision ?? null;

  const mintUrl = useAtomCommand(canvasEnvironment.url, { reportFailure: false });
  const setState = useAtomCommand(canvasEnvironment.setState);
  const sendEvent = useAtomCommand(canvasEnvironment.sendEvent, { reportFailure: false });
  const call = useAtomCommand(canvasEnvironment.call, { reportFailure: false });
  const log = useAtomCommand(canvasEnvironment.log, { reportFailure: false });
  const trustFunctions = useAtomCommand(canvasEnvironment.trustFunctions, {
    reportFailure: false,
  });
  const canTrustFunctions = useAtomValue(
    canvasEnvironment.trustFunctions.permissionAtom(environmentId),
  );

  const [urlState, setUrlState] = useState<CanvasUrlState>(null);
  const minted = urlState?._tag === "Minted" ? urlState.minted : null;

  const settleUrl = useEffectEvent(
    (signedFor: string, result: Awaited<ReturnType<typeof mintUrl>>) => {
      if (signedFor !== origin || isAtomCommandInterrupted(result)) return;
      if (result._tag === "Failure") {
        const message = canvasCommandFailure(result.cause).message;
        setUrlState((current) =>
          current?._tag === "Minted" ? current : { _tag: "Failed", message },
        );
        return;
      }
      const url = resolveCanvasUrl(signedFor, result.value.url);
      setUrlState(
        url === null
          ? {
              _tag: "Failed",
              message: m(msg("The environment returned an unusable canvas address.")),
            }
          : {
              _tag: "Minted",
              minted: { origin: signedFor, url, expiresAt: Date.parse(result.value.expiresAt) },
            },
      );
    },
  );

  const mintIfNeeded = useEffectEvent((clientOrigin: string | null, revision: number | null) => {
    if (clientOrigin === null || revision === null) return;
    if (!canvasUrlNeedsMint(minted, clientOrigin, Date.now())) return;
    void mintUrl({ environmentId, input: { threadId, name, origin: clientOrigin } }).then(
      (result) => settleUrl(clientOrigin, result),
    );
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests a signed canvas URL when origin or page revision changes
  useEffect(() => mintIfNeeded(origin, pageRevision), [origin, pageRevision]);

  const sessionGeneration = environmentCatalog.sessionGenerationAtom(environmentId);
  useAtomMount(sessionGeneration);
  useAtomSubscribe(sessionGeneration, () => mintIfNeeded(origin, pageRevision));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renews signed canvas URLs before expiry
  useEffect(() => {
    if (minted === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      const delay = canvasUrlRenewalDelay(minted, Date.now());
      if (delay === null) return;
      timer = setTimeout(() => {
        mintIfNeeded(origin, pageRevision);
        arm();
      }, delay);
    };
    arm();
    return () => clearTimeout(timer);
  }, [minted, origin, pageRevision]);

  if (snapshot === null) {
    return (
      <View className="flex-1 items-center justify-center">
        <AppActivityIndicator color={themeVariables["--color-icon"]} />
      </View>
    );
  }
  const url = minted !== null && minted.origin === origin ? minted.url : null;
  if (url === null) {
    return (
      <View className="flex-1 items-center justify-center px-6">
        {urlState?._tag === "Failed" ? (
          <Text className="text-center text-sm text-foreground-muted">{urlState.message}</Text>
        ) : (
          <AppActivityIndicator color={themeVariables["--color-icon"]} />
        )}
      </View>
    );
  }

  const target = { threadId, name };
  return (
    <CanvasWebView
      key={url}
      snapshot={snapshot}
      url={url}
      onSetState={(patch) => void setState({ environmentId, input: { ...target, patch } })}
      onEvent={(input) =>
        sendEvent({ environmentId, input: { ...target, ...input } }).then((result) => {
          if (result._tag === "Success") return { ok: true, delivery: result.value.delivery };
          const failure = canvasCommandFailure(result.cause);
          if (!isAtomCommandInterrupted(result)) {
            Dialog.alert(gt`Canvas action not sent`, failure.message);
          }
          return { ok: false, ...failure };
        })
      }
      onReady={() =>
        void log({
          environmentId,
          input: { ...target, pageRevision: snapshot.pageRevision, level: "ready", text: "" },
        })
      }
      onCall={(input) =>
        call({ environmentId, input: { ...target, ...input } }).then(canvasCallOutcome)
      }
      onLog={(input) =>
        void log({
          environmentId,
          input: { ...target, pageRevision: snapshot.pageRevision, ...input },
        })
      }
      onOpenLink={({ url: linkUrl }) => void tryOpenExternalUrl(linkUrl)}
      onTrustFunctions={
        canTrustFunctions
          ? () =>
              trustFunctions({ environmentId, input: target }).then((result) => {
                if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
                Dialog.alert(
                  gt`Canvas functions not enabled`,
                  canvasCommandFailure(result.cause).message,
                );
              })
          : null
      }
    />
  );
}
