import type { CanvasSnapshot, CanvasStatePatch } from "@t3tools/contracts";
import type { CanvasHostMessage } from "@t3tools/shared/canvas";
import { htmlRenderThemeFragment, htmlRenderThemeMessage } from "@t3tools/shared/htmlRender";
import { T, useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { mobileHtmlRenderTheme } from "../../lib/htmlRenderTheme";
import { uuidv4 } from "../../lib/uuid";
import { webViewDecelerationRate } from "../../lib/webViewDecelerationRate";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  acceptCanvasLink,
  type CanvasCallOutcome,
  type CanvasCallRequest,
  type CanvasEventInput,
  type CanvasLinkRequest,
  type CanvasLogInput,
  type CanvasSendOutcome,
  canvasFrameSrc,
  createCanvasBridge,
  createCanvasGestureGate,
  decodeCanvasMessage,
} from "./canvasBridge";
import { canvasRelayDocument } from "./canvasRelayDocument";

// User activation belongs to the screen, not to a frame, so all canvas frames share one gate.
const mobileGestureGate = createCanvasGestureGate();

interface RelayEnvelope {
  readonly secret: string;
  readonly active: boolean;
  readonly focused: boolean;
  readonly payload:
    | { readonly __t3CanvasRelay: "loaded" }
    | { readonly __t3CanvasRelay: "message"; readonly data: unknown };
}

function parseRelayEnvelope(raw: string): RelayEnvelope | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const candidate = parsed as Record<string, unknown>;
    if (typeof candidate.secret !== "string") return null;
    if (typeof candidate.active !== "boolean" || typeof candidate.focused !== "boolean") {
      return null;
    }
    const payload = candidate.payload;
    if (typeof payload !== "object" || payload === null) return null;
    const tag = (payload as Record<string, unknown>).__t3CanvasRelay;
    if (tag !== "loaded" && tag !== "message") return null;
    return parsed as RelayEnvelope;
  } catch {
    return null;
  }
}

export interface CanvasWebViewProps {
  readonly snapshot: CanvasSnapshot;
  readonly url: string;
  readonly onSetState: (patch: CanvasStatePatch) => void;
  readonly onEvent: (input: CanvasEventInput) => Promise<CanvasSendOutcome>;
  readonly onReady: () => void;
  readonly onCall: (input: CanvasCallRequest) => Promise<CanvasCallOutcome>;
  readonly onLog: (input: CanvasLogInput) => void;
  readonly onOpenLink: (link: CanvasLinkRequest) => void;
  readonly onTrustFunctions: (() => Promise<void>) | null;
}

export function CanvasWebView(props: CanvasWebViewProps) {
  const { snapshot } = props;
  return (
    <View className="flex-1">
      {snapshot.manifestIssue === undefined ? null : (
        <View className="flex-row items-start gap-2 border-b border-border bg-card px-4 py-2.5">
          <SymbolView
            name="exclamationmark.triangle"
            size={15}
            tintColorClassName="accent-warning"
          />
          <Text className="min-w-0 flex-1 text-xs leading-normal text-foreground-secondary">
            {snapshot.manifestIssue}
          </Text>
        </View>
      )}
      {snapshot.functionsBlocked === true && snapshot.functions.length > 0 ? (
        <CanvasFunctionsNotice
          functions={snapshot.functions}
          onTrustFunctions={props.onTrustFunctions}
        />
      ) : null}
      <CanvasRelayFrame
        key={`${snapshot.threadId}:${snapshot.name}:${snapshot.pageRevision}:${snapshot.functionsBlocked === true}`}
        {...props}
      />
    </View>
  );
}

function CanvasFunctionsNotice(props: {
  readonly functions: CanvasSnapshot["functions"];
  readonly onTrustFunctions: CanvasWebViewProps["onTrustFunctions"];
}) {
  const { functions, onTrustFunctions } = props;
  const [enabling, setEnabling] = useState(false);
  const gt = useGT();
  return (
    <View className="gap-2 border-b border-border bg-card px-4 py-3">
      <View className="flex-row items-center gap-2">
        <SymbolView name="exclamationmark.shield" size={16} tintColorClassName="accent-warning" />
        <Text className="flex-1 font-t3-medium text-xs text-foreground">
          <T>This canvas's functions are off</T>
        </Text>
        <Button
          label={enabling ? gt`Enabling…` : gt`Enable`}
          tone="primary"
          disabled={onTrustFunctions === null || enabling}
          onPress={() => {
            if (onTrustFunctions === null) return;
            setEnabling(true);
            void onTrustFunctions().finally(() => setEnabling(false));
          }}
        />
      </View>
      <Text className="text-xs leading-normal text-foreground-muted">
        {functions
          .map((declared) =>
            declared.kind === "read"
              ? `${declared.name} (${gt`read`})`
              : `${declared.name} (${gt`change`})`,
          )
          .join(" · ")}
      </Text>
    </View>
  );
}

const NATIVE_TOUCH_ACTIVATION_WINDOW_MS = 3_000;

function CanvasRelayFrame(props: CanvasWebViewProps) {
  const { snapshot, url } = props;
  const { themeId, themeAppearance, themeVariables, systemColorsActive } =
    useAppearancePreferences();
  const theme = mobileHtmlRenderTheme({
    themeId,
    appearance: themeAppearance,
    variables: themeVariables,
    systemColors: systemColorsActive,
    platform: Platform.OS,
  });
  const [relay] = useState(() => {
    const secret = uuidv4();
    const src = canvasFrameSrc(url, snapshot.pageRevision, htmlRenderThemeFragment(theme));
    const html = canvasRelayDocument(
      src,
      secret,
      themeVariables["--color-sheet-solid"] ?? "#0a0a0a",
    );
    return { secret, src, html };
  });
  const webViewRef = useRef<WebView<object>>(null);
  const bridgeRef = useRef(createCanvasBridge(snapshot.pageRevision, mobileGestureGate));
  // WebKit does not propagate userActivation from a cross-origin sandboxed iframe to its parent;
  // native touches on the WebView container attest genuine user taps without trusting page JS.
  const lastTouchAtRef = useRef<number>(0);
  const recordNativeTouch = () => {
    lastTouchAtRef.current = Date.now();
  };

  const postToFrame = useEffectEvent(
    (message: CanvasHostMessage | ReturnType<typeof htmlRenderThemeMessage>) => {
      const serialized = JSON.stringify(message).replace(/</g, "\\u003c");
      webViewRef.current?.injectJavaScript(
        `window.__t3CanvasPost&&window.__t3CanvasPost(${serialized});true;`,
      );
    },
  );

  const postTheme = useEffectEvent((nextTheme: typeof theme) => {
    postToFrame(htmlRenderThemeMessage(nextTheme));
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes theme updates into the live canvas iframe without reloading it
  useEffect(() => {
    postTheme(theme);
  }, [theme]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes live server state updates into the mounted canvas iframe
  useEffect(() => {
    const update = bridgeRef.current.stateUpdate(snapshot);
    if (update !== undefined) postToFrame(update);
  }, [snapshot]);

  const handleMessage = (event: WebViewMessageEvent) => {
    const envelope = parseRelayEnvelope(event.nativeEvent.data);
    if (envelope === null || envelope.secret !== relay.secret) return;
    if (envelope.payload.__t3CanvasRelay === "loaded") {
      postTheme(theme);
      return;
    }
    const data = envelope.payload.data;
    const now = Date.now();
    const nativeTouchActive = now - lastTouchAtRef.current < NATIVE_TOUCH_ACTIVATION_WINDOW_MS;
    const gesture = {
      active: envelope.active || nativeTouchActive,
      focused: envelope.focused || nativeTouchActive,
      now,
    };
    const link = acceptCanvasLink(data, relay.src);
    if (link !== undefined) {
      if (mobileGestureGate.take(gesture) === "accepted") props.onOpenLink(link);
      return;
    }
    const message = decodeCanvasMessage(data);
    if (message === undefined) return;
    const action = bridgeRef.current.receive(message, { snapshot, gesture });
    switch (action.type) {
      case "post":
        postToFrame(action.message);
        if (action.message.type === "init") props.onReady();
        return;
      case "setState":
        props.onSetState(action.patch);
        return;
      case "event":
        void props.onEvent(action.input).then((outcome) => {
          const receipt = action.settle(outcome);
          if (receipt !== undefined) postToFrame(receipt);
        });
        return;
      case "log":
        props.onLog(action.input);
        if (action.reply !== undefined) postToFrame(action.reply);
        return;
      case "copy":
        void tryCopyTextWithHaptic(action.text, { target: "canvas" });
        return;
      case "call": {
        const settle = (outcome: CanvasCallOutcome) => {
          const result = action.settle(outcome);
          if (result !== undefined) postToFrame(result);
        };
        void props.onCall(action.input).then(settle, (cause: unknown) =>
          settle({
            ok: false,
            reason: "function-failed",
            message: cause instanceof Error ? cause.message : String(cause),
          }),
        );
      }
    }
  };

  return (
    <View className="flex-1" onTouchStart={recordNativeTouch} onTouchEnd={recordNativeTouch}>
      <WebView<object>
        ref={webViewRef}
        source={{ html: relay.html, baseUrl: "about:blank" }}
        originWhitelist={["*"]}
        javaScriptEnabled
        domStorageEnabled
        allowsInlineMediaPlayback
        mixedContentMode="compatibility"
        decelerationRate={webViewDecelerationRate}
        onMessage={handleMessage}
        style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"] }}
      />
    </View>
  );
}
