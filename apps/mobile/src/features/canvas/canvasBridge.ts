import type { CanvasEventDelivery, CanvasSnapshot, CanvasStatePatch } from "@t3tools/contracts";
import {
  CANVAS_BRIDGE_VERSION,
  type CanvasHostMessage,
  type CanvasPageMessage,
  decodeCanvasPageMessage,
} from "@t3tools/shared/canvas";
import { readHtmlRenderLinkRequest } from "@t3tools/shared/htmlRender";
import * as Option from "effect/Option";

const CANVAS_PAGE_REVISION_PARAM = "pageRevision";

export type CanvasCallOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string; readonly message: string };

export type CanvasSendOutcome =
  | { readonly ok: true; readonly delivery: CanvasEventDelivery }
  | { readonly ok: false; readonly reason: string; readonly message: string };

export interface CanvasEventInput {
  readonly event: string;
  readonly payload?: unknown;
  readonly pageRevision: number;
}

export interface CanvasCallRequest {
  readonly function: string;
  readonly args?: unknown;
  readonly gesture: boolean;
}

export interface CanvasLogInput {
  readonly level: "error" | "warning";
  readonly text: string;
}

export interface CanvasGestureSample {
  readonly active: boolean;
  readonly focused: boolean;
  readonly now: number;
}

export const CANVAS_GESTURE_REARM_MS = 1_000;

type CanvasGestureVerdict = "accepted" | "no-gesture" | "spent";

export function createCanvasGestureGate() {
  let acceptedAt: number | undefined;
  const observe = (sample: CanvasGestureSample): void => {
    if (!sample.active) acceptedAt = undefined;
  };
  return {
    observe,
    take(sample: CanvasGestureSample): CanvasGestureVerdict {
      observe(sample);
      if (!sample.active || !sample.focused) return "no-gesture";
      if (acceptedAt !== undefined && sample.now - acceptedAt < CANVAS_GESTURE_REARM_MS) {
        return "spent";
      }
      acceptedAt = sample.now;
      return "accepted";
    },
  };
}

const droppedEventText = (event: string, verdict: Exclude<CanvasGestureVerdict, "accepted">) =>
  verdict === "spent"
    ? `Event "${event}" was not sent: the same tap or key press already sent an event, ran a change function or opened a link.`
    : `Event "${event}" was not sent: canvas.send only works from the user's tap or key press in the canvas.`;

export type CanvasBridgeAction =
  | { readonly type: "post"; readonly message: CanvasHostMessage }
  | { readonly type: "setState"; readonly patch: CanvasStatePatch }
  | {
      readonly type: "event";
      readonly input: CanvasEventInput;
      readonly settle: (outcome: CanvasSendOutcome) => CanvasHostMessage | undefined;
    }
  | {
      readonly type: "call";
      readonly input: CanvasCallRequest;
      readonly settle: (outcome: CanvasCallOutcome) => CanvasHostMessage | undefined;
    }
  | { readonly type: "copy"; readonly text: string }
  | {
      readonly type: "log";
      readonly input: CanvasLogInput;
      readonly reply?: CanvasHostMessage;
    };

export function canvasFrameSrc(url: string, pageRevision: number, fragment = ""): string {
  const base = url.split("#", 1)[0] ?? "";
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}${CANVAS_PAGE_REVISION_PARAM}=${pageRevision}${fragment}`;
}

export function decodeCanvasMessage(data: unknown): CanvasPageMessage | undefined {
  return Option.getOrUndefined(decodeCanvasPageMessage(data));
}

export interface CanvasLinkRequest {
  readonly url: string;
}

export function acceptCanvasLink(data: unknown, frameUrl: string): CanvasLinkRequest | undefined {
  const request = readHtmlRenderLinkRequest(data);
  if (request === undefined || !URL.canParse(request.url)) return undefined;
  const link = new URL(request.url);
  const frame = URL.canParse(frameUrl) ? new URL(frameUrl) : null;
  const folder = frame?.pathname.slice(0, frame.pathname.lastIndexOf("/") + 1);
  if (link.origin === frame?.origin && folder !== undefined && link.pathname.startsWith(folder)) {
    return undefined;
  }
  return { url: request.url };
}

const stateMessage = (snapshot: CanvasSnapshot): CanvasHostMessage => ({
  t3canvas: CANVAS_BRIDGE_VERSION,
  type: "state",
  state: snapshot.state,
  stateRevision: snapshot.stateRevision,
});

export function createCanvasBridge(pageRevision: number, gate = createCanvasGestureGate()) {
  let page = 0;
  let postedStateRevision: number | undefined;

  return {
    receive(
      message: CanvasPageMessage,
      context: { readonly snapshot: CanvasSnapshot; readonly gesture: CanvasGestureSample },
    ): CanvasBridgeAction {
      gate.observe(context.gesture);
      switch (message.type) {
        case "ready": {
          page += 1;
          const { snapshot } = context;
          postedStateRevision = snapshot.stateRevision;
          return {
            type: "post",
            message: {
              t3canvas: CANVAS_BRIDGE_VERSION,
              type: "init",
              name: snapshot.name,
              title: snapshot.title,
              state: snapshot.state,
              stateRevision: snapshot.stateRevision,
              functions: snapshot.functions,
            },
          };
        }
        case "setState":
          return { type: "setState", patch: message.patch };
        case "event": {
          const sender = page;
          const { id } = message;
          const receipt = (outcome: CanvasSendOutcome): CanvasHostMessage | undefined =>
            id === undefined || sender !== page
              ? undefined
              : { t3canvas: CANVAS_BRIDGE_VERSION, type: "sendResult", id, ...outcome };
          const verdict = gate.take(context.gesture);
          if (verdict !== "accepted") {
            const text = droppedEventText(message.event, verdict);
            const reply = receipt({ ok: false, reason: verdict, message: text });
            return {
              type: "log",
              input: { level: "warning", text },
              ...(reply === undefined ? {} : { reply }),
            };
          }
          return {
            type: "event",
            input: {
              event: message.event,
              ...(message.payload === undefined ? {} : { payload: message.payload }),
              pageRevision,
            },
            settle: receipt,
          };
        }
        case "call": {
          const caller = page;
          const { id } = message;
          const read = context.snapshot.functions.some(
            (declared) => declared.name === message.function && declared.kind === "read",
          );
          return {
            type: "call",
            input: {
              function: message.function,
              ...(message.args === undefined ? {} : { args: message.args }),
              gesture: !read && gate.take(context.gesture) === "accepted",
            },
            settle: (outcome) =>
              caller === page
                ? { t3canvas: CANVAS_BRIDGE_VERSION, type: "callResult", id, ...outcome }
                : undefined,
          };
        }
        case "copy":
          return context.gesture.active && context.gesture.focused
            ? { type: "copy", text: message.text }
            : {
                type: "log",
                input: {
                  level: "warning",
                  // oxlint-disable-next-line t3code/no-untranslated-copy -- a diagnostic the agent reads
                  text: "Nothing was copied: canvas.copy only works from the user's tap or key press in the canvas.",
                },
              };
        case "log":
          return { type: "log", input: { level: message.level, text: message.text } };
      }
    },

    stateUpdate(snapshot: CanvasSnapshot): CanvasHostMessage | undefined {
      if (postedStateRevision === undefined || postedStateRevision === snapshot.stateRevision) {
        return undefined;
      }
      postedStateRevision = snapshot.stateRevision;
      return stateMessage(snapshot);
    },
  };
}
