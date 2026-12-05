import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import {
  EMPTY_EARLIER_HISTORY_CONTINUATION_BUDGET,
  nextEarlierHistoryContinuationBudget,
} from "@t3tools/client-runtime/state/thread-history-merge";
import {
  CanvasUrlResult,
  OrchestrationV2ThreadHistoryPage,
  type CanvasName,
  type CanvasSnapshot,
  type OrchestrationV2Subagent,
  type ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, T, useGT } from "gt-react";
import { Bot, LayoutDashboard, Maximize2Icon, Minimize2Icon, Plus, XIcon } from "lucide-react";
import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";

import { CanvasPanel } from "~/canvas/CanvasPanel";
import {
  canvasUrlNeedsMint,
  canvasUrlRenewalDelay,
  type MintedCanvasUrl,
  resolveCanvasUrl,
} from "~/canvas/canvasUrl";
import { usePreviewPanelInlineSize } from "~/hooks/usePreviewPanelInlineSize";
import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { PanelTabCloseButton } from "../ui/panel-tab-close-button";
import { RightPanelSheet } from "../RightPanelSheet";
import { PreviewPanelShell } from "../preview/PreviewPanelShell";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import type { MessagesTimelineHistoryControls } from "../chat/MessagesTimeline";
import { ReadOnlyThreadTimeline } from "../chat/ReadOnlyThreadTimeline";
import type { TimelineRow } from "../chat/timelineRowContext";
import { GuestHtmlRender } from "./GuestHtmlRender";
import {
  applyGuestStreamEvent,
  createGuestAttachmentUrls,
  guestAttachmentUrl,
  guestCanvasUrlEndpoint,
  guestHistoryUrl,
  guestStreamUrl,
  initialGuestStreamState,
  parseGuestStreamEvent,
} from "./guestStream.logic";
import { guestTurnItemSource } from "./guestTurnItemSource";

export type GuestPanelTab =
  | { readonly id: string; readonly kind: "subagent"; readonly threadId: ThreadId }
  | { readonly id: string; readonly kind: "canvas"; readonly name: CanvasName };

export const subagentTabId = (threadId: ThreadId) => `subagent:${threadId}`;
export const canvasTabId = (name: CanvasName) => `canvas:${name}`;

export interface GuestSubagentCatalogEntry {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly active: boolean;
}

const ACTIVE_SUBAGENT_STATUSES = new Set<string>(["running", "in_progress", "pending", "queued"]);

const decodeErrorBody = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }));
const decodeHistoryPage = Schema.decodeUnknownOption(
  Schema.toCodecJson(OrchestrationV2ThreadHistoryPage),
);
const decodeCanvasUrl = Schema.decodeUnknownOption(Schema.toCodecJson(CanvasUrlResult));

const openInNewTab = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

const openExpandedImage = (preview: ExpandedImagePreview) => {
  const src = preview.images[preview.index]?.src;
  if (src) openInNewTab(src);
};

async function fetchSubagentHistoryPage(
  shareId: string,
  threadId: ThreadId,
  cursor: string,
): Promise<OrchestrationV2ThreadHistoryPage | string> {
  const failed = m(msg("Could not load earlier turns. Try again."));
  try {
    const response = await fetch(guestHistoryUrl(shareId, cursor, threadId));
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      return Option.match(decodeErrorBody(json), {
        onNone: () => failed,
        onSome: ({ message }) => message,
      });
    }
    return Option.getOrElse(decodeHistoryPage(json), () => failed);
  } catch {
    return m(msg("Could not reach the server."));
  }
}

export function GuestRightPanel(props: {
  readonly shareId: string;
  readonly open: boolean;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly tabs: ReadonlyArray<GuestPanelTab>;
  readonly activeTabId: string | null;
  readonly subagents: ReadonlyArray<GuestSubagentCatalogEntry>;
  readonly canvases: ReadonlyMap<CanvasName, CanvasSnapshot>;
  readonly onSelectTab: (tabId: string) => void;
  readonly onCloseTab: (tabId: string) => void;
  readonly onOpenSubagent: (threadId: ThreadId) => void;
  readonly onOpenCanvas: (name: CanvasName) => void;
  readonly onDiscoverSubagents: (subagents: ReadonlyArray<OrchestrationV2Subagent>) => void;
  readonly onToggleMaximized: () => void;
  readonly onClosePanel: () => void;
}) {
  const gt = useGT();
  const inlineSize = usePreviewPanelInlineSize({
    enabled: !props.sheet && !props.maximized,
    container: props.workspaceLayoutElement,
    widthStorageKey: "t3code:guest-panel-width",
  });
  const activeTab = props.tabs.find((tab) => tab.id === props.activeTabId) ?? props.tabs[0] ?? null;
  const subagentByThreadId = new Map(
    props.subagents.map((entry) => [entry.threadId, entry] as const),
  );
  const availableCanvases = [...props.canvases.values()];

  const tabLabel = (tab: GuestPanelTab) => {
    if (tab.kind === "canvas") {
      return props.canvases.get(tab.name)?.title ?? tab.name;
    }
    return subagentByThreadId.get(tab.threadId)?.title ?? gt`Subagent`;
  };

  const panelInner = (
    <div className="flex size-full min-h-0 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
        <div
          role="tablist"
          aria-label={gt`Workspace tabs`}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
          {props.tabs.map((tab) => {
            const active = activeTab?.id === tab.id;
            const label = tabLabel(tab);
            const subagentActive =
              tab.kind === "subagent" && (subagentByThreadId.get(tab.threadId)?.active ?? false);
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => props.onSelectTab(tab.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    props.onSelectTab(tab.id);
                  }
                }}
                className={cn(
                  "group/tab flex h-7 max-w-48 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs transition-colors select-none",
                  active
                    ? "bg-accent text-foreground font-medium"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <PanelTabCloseButton
                  label={gt`Close ${{ label }}`}
                  onClick={() => props.onCloseTab(tab.id)}
                >
                  {tab.kind === "canvas" ? (
                    <LayoutDashboard className="size-3" />
                  ) : (
                    <span className="relative flex size-3 items-center justify-center">
                      <Bot className="size-3" />
                      {subagentActive ? (
                        <span className="absolute -end-0.5 -top-0.5 size-1.5 rounded-full bg-info" />
                      ) : null}
                    </span>
                  )}
                </PanelTabCloseButton>
                <span className="min-w-0 truncate">{label}</span>
              </div>
            );
          })}
          {availableCanvases.length > 0 || props.subagents.length > 0 ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Open subagent or canvas`}
                  />
                }
              >
                <Plus className="size-3.5" />
              </MenuTrigger>
              <MenuPopup align="start">
                {availableCanvases.length > 0 ? (
                  <MenuGroup>
                    <MenuGroupLabel>
                      <T>Canvases</T>
                    </MenuGroupLabel>
                    {availableCanvases.map((canvas) => (
                      <MenuItem key={canvas.name} onClick={() => props.onOpenCanvas(canvas.name)}>
                        <LayoutDashboard className="size-3.5" />
                        <span className="truncate">{canvas.title}</span>
                      </MenuItem>
                    ))}
                  </MenuGroup>
                ) : null}
                {availableCanvases.length > 0 && props.subagents.length > 0 ? (
                  <MenuSeparator />
                ) : null}
                {props.subagents.length > 0 ? (
                  <MenuGroup>
                    <MenuGroupLabel>
                      <T>Subagents</T>
                    </MenuGroupLabel>
                    {props.subagents.map((subagent) => (
                      <MenuItem
                        key={subagent.threadId}
                        onClick={() => props.onOpenSubagent(subagent.threadId)}
                      >
                        <Bot className="size-3.5" />
                        <span className="min-w-0 flex-1 truncate">{subagent.title}</span>
                        {subagent.active ? (
                          <span className="size-1.5 shrink-0 rounded-full bg-info" />
                        ) : null}
                      </MenuItem>
                    ))}
                  </MenuGroup>
                ) : null}
              </MenuPopup>
            </Menu>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {!props.sheet ? (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={props.maximized ? gt`Restore panel` : gt`Maximize panel`}
              onClick={props.onToggleMaximized}
            >
              {props.maximized ? (
                <Minimize2Icon className="size-3.5" />
              ) : (
                <Maximize2Icon className="size-3.5" />
              )}
            </Button>
          ) : null}
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Close panel`}
            onClick={props.onClosePanel}
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {activeTab === null ? (
          <div className="m-auto flex max-w-xs flex-col gap-1 p-6 text-center text-xs text-muted-foreground">
            <T>Select a subagent or canvas to view it here.</T>
          </div>
        ) : activeTab.kind === "subagent" ? (
          <GuestSubagentPane
            key={activeTab.threadId}
            shareId={props.shareId}
            threadId={activeTab.threadId}
            onOpenSubagent={props.onOpenSubagent}
            onDiscoverSubagents={props.onDiscoverSubagents}
          />
        ) : (
          <GuestCanvasPane
            key={activeTab.name}
            shareId={props.shareId}
            name={activeTab.name}
            snapshot={props.canvases.get(activeTab.name) ?? null}
          />
        )}
      </div>
    </div>
  );

  if (props.sheet) {
    return (
      <RightPanelSheet animationDurationMs={180} open={props.open} onClose={props.onClosePanel}>
        {panelInner}
      </RightPanelSheet>
    );
  }

  return (
    <PreviewPanelShell
      mode="inline"
      open={props.open}
      maximized={props.maximized}
      inlineSize={inlineSize}
      workspaceLabel={gt`Workspace panel`}
    >
      {panelInner}
    </PreviewPanelShell>
  );
}

function GuestSubagentPane(props: {
  readonly shareId: string;
  readonly threadId: ThreadId;
  readonly onOpenSubagent: (threadId: ThreadId) => void;
  readonly onDiscoverSubagents: (subagents: ReadonlyArray<OrchestrationV2Subagent>) => void;
}) {
  const { shareId, threadId } = props;
  const gt = useGT();
  const [stream, dispatch] = useReducer(applyGuestStreamEvent, initialGuestStreamState);
  const [rejected, setRejected] = useState(false);
  const [historyLoad, setHistoryLoad] = useState<{
    readonly cursor: string;
    readonly error: string | null;
  } | null>(null);
  const snapshotGenRef = useRef(0);
  const reportSubagents = useEffectEvent(props.onDiscoverSubagents);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens an EventSource stream for this subagent thread and closes it on cleanup
  useEffect(() => {
    const source = new EventSource(guestStreamUrl(shareId, threadId));
    source.addEventListener("message", (message) => {
      const event = parseGuestStreamEvent(message.data);
      if (event === null) return;
      if (event.type === "thread" && event.item.kind === "snapshot") {
        snapshotGenRef.current += 1;
        setHistoryLoad(null);
      }
      dispatch(event);
      if (event.type === "ended") source.close();
    });
    source.addEventListener("error", () => {
      if (source.readyState === EventSource.CLOSED) setRejected(true);
    });
    return () => {
      snapshotGenRef.current += 1;
      source.close();
    };
  }, [shareId, threadId]);

  const discoveredSubagents = stream.projection?.subagents;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notifies parent panel of nested subagents discovered in this subagent's projection
  useEffect(() => {
    if (discoveredSubagents && discoveredSubagents.length > 0) {
      reportSubagents(discoveredSubagents);
    }
  }, [discoveredSubagents]);

  const [attachmentUrls] = useState(() => createGuestAttachmentUrls(shareId, threadId));
  const [turnItemSource] = useState(() => guestTurnItemSource(shareId, threadId));
  const openFile = useStableCallback((file: { readonly id: string }) =>
    openInNewTab(guestAttachmentUrl(shareId, file.id, threadId)),
  );
  const renderHtmlRender = useStableCallback(
    (row: Extract<TimelineRow, { kind: "html-render" }>) => (
      <GuestHtmlRender
        itemId={row.id}
        reference={row.htmlRender}
        shareId={shareId}
        threadId={threadId}
      />
    ),
  );

  const historyCursor = stream.historyCursor;
  const currentLoad = historyLoad?.cursor === historyCursor ? historyLoad : null;
  const loadingHistory = currentLoad !== null && currentLoad.error === null;
  const historyError = currentLoad?.error ?? null;
  const loadEarlier = async () => {
    if (historyCursor === null || loadingHistory) return;
    const startGen = snapshotGenRef.current;
    let cursor = historyCursor;
    let continuationBudget = EMPTY_EARLIER_HISTORY_CONTINUATION_BUDGET;
    while (true) {
      const request = { cursor, error: null };
      setHistoryLoad(request);
      const result = await fetchSubagentHistoryPage(shareId, threadId, cursor);
      if (snapshotGenRef.current !== startGen) return;
      if (typeof result === "string") {
        setHistoryLoad((current) =>
          current === request ? { ...request, error: result } : current,
        );
        return;
      }
      if (result.hasMoreHistory && result.nextCursor === cursor) {
        const error = m(msg("Could not load earlier turns. Try again."));
        setHistoryLoad((current) => (current === request ? { ...request, error } : current));
        return;
      }
      dispatch({ type: "history-page", cursor, page: result });
      const nextBudget = nextEarlierHistoryContinuationBudget(result, continuationBudget);
      if (nextBudget === null || result.nextCursor === null) {
        setHistoryLoad((current) => (current === request ? null : current));
        return;
      }
      continuationBudget = nextBudget;
      cursor = result.nextCursor;
    }
  };
  const historyControls: MessagesTimelineHistoryControls | undefined =
    historyCursor === null
      ? undefined
      : {
          hasMoreHistory: true,
          loading: loadingHistory,
          error: historyError,
          onLoadEarlier: () => void loadEarlier(),
        };

  if (stream.ended || rejected) {
    return (
      <div className="m-auto flex max-w-xs flex-col gap-1 p-6 text-center text-xs text-muted-foreground">
        <T>This subagent is no longer available.</T>
      </div>
    );
  }
  if (stream.projection === null) {
    return (
      <div className="m-auto p-6 text-center text-xs text-muted-foreground">
        {gt`Loading subagent…`}
      </div>
    );
  }

  return (
    <ReadOnlyThreadTimeline
      threadKey={`guest-${shareId}-${threadId}`}
      projection={stream.projection}
      historyControls={historyControls}
      turnItemSource={turnItemSource}
      attachmentUrls={attachmentUrls}
      onImageExpand={openExpandedImage}
      onFileOpen={openFile}
      renderHtmlRender={renderHtmlRender}
      sideThreadsOpen
      onOpenThread={props.onOpenSubagent}
    >
      {() => null}
    </ReadOnlyThreadTimeline>
  );
}

type GuestCanvasUrlState =
  | { readonly _tag: "Minted"; readonly minted: MintedCanvasUrl }
  | { readonly _tag: "Failed"; readonly message: string }
  | null;

const noop = () => {};
const readOnlyCanvasOutcome = async () => ({
  ok: false as const,
  reason: "read-only",
  message: m(msg("Guests have read-only access to canvases.")),
});

function GuestCanvasPane(props: {
  readonly shareId: string;
  readonly name: CanvasName;
  readonly snapshot: CanvasSnapshot | null;
}) {
  const { shareId, name, snapshot } = props;
  const origin = typeof window === "undefined" ? null : window.location.origin;
  const pageRevision = snapshot?.pageRevision ?? null;
  const [urlState, setUrlState] = useState<GuestCanvasUrlState>(null);
  const minted = urlState?._tag === "Minted" ? urlState.minted : null;

  const mintIfNeeded = useEffectEvent((clientOrigin: string | null, revision: number | null) => {
    if (clientOrigin === null || revision === null) return;
    if (!canvasUrlNeedsMint(minted, clientOrigin, Date.now())) return;
    void fetch(guestCanvasUrlEndpoint(shareId, name))
      .then(async (response) => {
        if (!response.ok) {
          const json: unknown = await response.json().catch(() => null);
          const message = Option.match(decodeErrorBody(json), {
            onNone: () => m(msg("Could not load canvas.")),
            onSome: (body) => body.message,
          });
          setUrlState((current) =>
            current?._tag === "Minted" ? current : { _tag: "Failed", message },
          );
          return;
        }
        const parsed = decodeCanvasUrl(await response.json());
        if (Option.isNone(parsed)) {
          setUrlState({ _tag: "Failed", message: m(msg("Could not load canvas.")) });
          return;
        }
        const resolved = resolveCanvasUrl(clientOrigin, parsed.value.url);
        setUrlState(
          resolved === null
            ? { _tag: "Failed", message: m(msg("Could not load canvas.")) }
            : {
                _tag: "Minted",
                minted: {
                  origin: clientOrigin,
                  url: resolved,
                  expiresAt: Date.parse(parsed.value.expiresAt),
                },
              },
        );
      })
      .catch(() => {
        setUrlState((current) =>
          current?._tag === "Minted"
            ? current
            : { _tag: "Failed", message: m(msg("Could not reach the server.")) },
        );
      });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests a signed canvas URL when the page revision changes
  useEffect(() => mintIfNeeded(origin, pageRevision), [origin, pageRevision]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules signed canvas URL renewal ahead of expiry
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
      <div
        role="status"
        className="flex size-full min-h-0 items-center justify-center p-4 text-center text-muted-foreground text-xs"
      >
        <T>Loading canvas…</T>
      </div>
    );
  }
  const url = minted !== null && minted.origin === origin ? minted.url : null;
  if (url === null) {
    return (
      <div
        role="status"
        className="flex size-full min-h-0 items-center justify-center p-4 text-center text-muted-foreground text-xs"
      >
        {urlState?._tag === "Failed" ? urlState.message : <T>Loading canvas…</T>}
      </div>
    );
  }

  return (
    <CanvasPanel
      snapshot={snapshot}
      url={url}
      onSetState={noop}
      onEvent={readOnlyCanvasOutcome}
      onReady={noop}
      onCall={readOnlyCanvasOutcome}
      onLog={noop}
      onOpenLink={(link) => openInNewTab(link.url)}
      onTrustFunctions={null}
    />
  );
}

export function collectSubagentCatalogEntries(
  subagents: Iterable<OrchestrationV2Subagent>,
): ReadonlyArray<GuestSubagentCatalogEntry> {
  const byThreadId = new Map<ThreadId, GuestSubagentCatalogEntry>();
  for (const agent of subagents) {
    if (agent.childThreadId === null) continue;
    const title = formatSubagentDisplayTitle(agent.title ?? "") || m(msg("Subagent"));
    const active = ACTIVE_SUBAGENT_STATUSES.has(agent.status);
    byThreadId.set(agent.childThreadId, {
      threadId: agent.childThreadId,
      title,
      active,
    });
  }
  return [...byThreadId.values()];
}
