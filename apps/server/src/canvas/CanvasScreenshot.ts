import {
  CANVAS_DEFAULT_ENTRY,
  CanvasError,
  CanvasFunctionName,
  type CanvasName,
  type CanvasSnapshot,
  type ThreadId,
} from "@t3tools/contracts";
import { CANVAS_BRIDGE_VERSION, type CanvasHostMessage } from "@t3tools/shared/canvas";
import {
  HTML_RENDER_MEASURE_FONTS,
  htmlRenderTheme,
  htmlRenderThemeMessage,
} from "@t3tools/shared/htmlRender";
import {
  T3_CODE_DARK_THEME_COLORS,
  T3_CODE_LIGHT_THEME_COLORS,
  type ThemeAppearance,
} from "@t3tools/shared/themePalettes";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpServerResponse } from "effect/http";

import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import {
  HTML_PAGE_ORIGIN,
  type ConsoleMessage,
  type PageResource,
  type PageResourceHandler,
} from "../htmlRender/headlessChrome.ts";
import * as CanvasFunctions from "./CanvasFunctions.ts";
import * as CanvasHttp from "./CanvasHttp.ts";
import * as CanvasService from "./CanvasService.ts";
import * as CanvasStore from "./CanvasStore.ts";

/** A canvas fills its panel, so a capture is one fixed viewport, not the page's scroll height. */
export const CANVAS_SCREENSHOT_HEIGHT = 900;

// The preview browser reaches no local address. The capture answers this origin's requests itself,
// so the page loads its folder and the saved libraries through the same route the panel uses.
const FOLDER_ORIGIN = HTML_PAGE_ORIGIN;
const CALL_PATH = "/__canvas-call";
const QUIET_PATH = "/__canvas-quiet";
/** How long the page must make no request and send no message before it is captured. */
const QUIET_MS = 700;
const SETTLE_LIMIT_MS = 8_000;

export interface CanvasScreenshotResult {
  readonly mimeType: "image/png";
  /** Base64. */
  readonly data: string;
  readonly width: number;
  readonly height: number;
  readonly consoleMessages: ReadonlyArray<ConsoleMessage>;
}

export class CanvasScreenshot extends Context.Service<
  CanvasScreenshot,
  {
    /**
     * Renders the canvas as its panel shows it: the entry page with the runtime and kit, the
     * files and saved libraries it loads, the current state delivered over the bridge, its `read`
     * functions, and the app theme. Fails with `not-found` for a
     * missing canvas and `storage-failed` when the page cannot be rendered.
     */
    readonly capture: (input: {
      readonly threadId: ThreadId;
      readonly name: CanvasName;
      readonly width?: number | undefined;
      readonly appearance?: ThemeAppearance | undefined;
    }) => Effect.Effect<CanvasScreenshotResult, CanvasError>;
  }
>()("t3/canvas/CanvasScreenshot") {}

/** The message the panel answers a page's `ready` with. */
export function canvasInitMessage(snapshot: CanvasSnapshot): CanvasHostMessage {
  return {
    t3canvas: CANVAS_BRIDGE_VERSION,
    type: "init",
    name: snapshot.name,
    title: snapshot.title,
    state: snapshot.state,
    stateRevision: snapshot.stateRevision,
    functions: snapshot.functions,
  };
}

// Plays the panel for one page load: answers the first `ready` with `init` and the theme, runs the
// page's function calls, and repeats its reported errors on the console the capture records. Only
// the first `ready`, because the frame's window outlives its document and a later one may not be
// the canvas's. `t3CanvasSettled` resolves once the page has been quiet, or at the limit.
const HOST_SCRIPT = `(function(){
var config=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(document.getElementById("t3-canvas-host").getAttribute("data-config")),function(c){return c.charCodeAt(0);})));
var frame=document.getElementById("canvas");
var answered=false,busy=0,started=Date.now(),last=started;
function post(message){frame.contentWindow.postMessage(message,"*");}
window.addEventListener("message",function(event){
var data=event.data;
if(event.source!==frame.contentWindow||!data||data.t3canvas!==config.init.t3canvas)return;
last=Date.now();
if(data.type==="ready"){if(answered)return;answered=true;post(config.init);post(config.theme);}
else if(data.type==="log"){if(data.level==="warning")console.warn(String(data.text));else console.error(String(data.text));}
else if(data.type==="call"){busy++;
fetch(config.call+"?request="+encodeURIComponent(JSON.stringify({function:data.function,args:data.args})))
.then(function(response){return response.json();})
.catch(function(){return {ok:false,reason:"function-failed",message:"The function could not be run."};})
.then(function(result){busy--;last=Date.now();result.t3canvas=config.init.t3canvas;result.type="callResult";result.id=data.id;post(result);});}
});
window.t3CanvasSettled=new Promise(function(resolve){
function check(){
var now=Date.now();
if(now-started>=config.limit)return resolve(true);
if(!answered||busy>0||now-last<config.quiet)return setTimeout(check,100);
fetch(config.quietUrl).then(function(response){return response.text();}).then(function(idle){
if(Number(idle)>=config.quiet)resolve(true);else setTimeout(check,100);
},function(){resolve(true);});
}
check();
});
frame.src=config.entry;
})();`;

/**
 * A page that hosts the canvas the way CanvasPanel does. The snapshot is carried as base64,
 * because the preview pipeline scans the page it is given for viewport units and local image
 * paths, and neither rule applies to a canvas's state.
 */
export function canvasScreenshotHarness(input: {
  /** The entry page's URL under the capture origin. */
  readonly entryUrl: string;
  /** The folder prefix the frame may load from: the only place it can navigate. */
  readonly folderSource: string;
  readonly snapshot: CanvasSnapshot;
  readonly appearance: ThemeAppearance;
}): string {
  const theme = htmlRenderTheme(
    input.appearance === "light" ? T3_CODE_LIGHT_THEME_COLORS : T3_CODE_DARK_THEME_COLORS,
    input.appearance,
    HTML_RENDER_MEASURE_FONTS,
  );
  const config = Buffer.from(
    JSON.stringify({
      entry: input.entryUrl,
      call: CALL_PATH,
      quietUrl: QUIET_PATH,
      quiet: QUIET_MS,
      limit: SETTLE_LIMIT_MS,
      init: canvasInitMessage(input.snapshot),
      theme: htmlRenderThemeMessage(theme),
    }),
    "utf8",
  ).toString("base64");
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="frame-src ${input.folderSource}">`,
    `<style>html{height:${CANVAS_SCREENSHOT_HEIGHT}px;padding:0;overflow:hidden}body{height:100%}iframe{display:block;border:0;width:100%;height:100%;color-scheme:${input.appearance}}</style>`,
    "</head><body>",
    '<iframe id="canvas" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer"></iframe>',
    `<script id="t3-canvas-host" data-config="${config}">${HOST_SCRIPT}</script>`,
    "</body></html>",
  ].join("");
}

// Console text is clipped, so the address may end anywhere inside its token.
const FOLDER_ADDRESS = new RegExp(
  `${FOLDER_ORIGIN}${CanvasHttp.CANVAS_ROUTE_PREFIX}/[\\w.-]*(?:/|…|$)`.replaceAll(".", "\\."),
  "g",
);

const CallRequest = Schema.fromJsonString(
  Schema.Struct({ function: CanvasFunctionName, args: Schema.optional(Schema.Unknown) }),
);
const decodeCallRequest = Schema.decodeUnknownOption(CallRequest);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const jsonResource = (value: unknown): PageResource => ({
  status: 200,
  headers: { "content-type": "application/json" },
  body: new TextEncoder().encode(encodeJson(value)),
});

const make = Effect.gen(function* () {
  const canvasService = yield* CanvasService.CanvasService;
  const store = yield* CanvasStore.CanvasStore;
  const canvasHttp = yield* CanvasHttp.CanvasHttp;
  const htmlRender = yield* HtmlRender.HtmlRender;
  const functions = yield* CanvasFunctions.CanvasFunctions;

  const capture: CanvasScreenshot["Service"]["capture"] = Effect.fn("CanvasScreenshot.capture")(
    function* (input) {
      const target = { threadId: input.threadId, name: input.name };
      const { snapshot } = yield* canvasService.get(target);
      const folder = yield* store.get(target);
      const minted = yield* canvasHttp.mintUrl({ ...target, origin: FOLDER_ORIGIN });
      const folderPath = minted.url.slice(0, -CanvasHttp.CANVAS_WRAPPER_PATH.length);
      const folderSource = `${FOLDER_ORIGIN}${folderPath}`;
      const entry = folder.manifest?.entry ?? CANVAS_DEFAULT_ENTRY;
      const entryUrl = `${folderSource}${entry.split("/").map(encodeURIComponent).join("/")}`;

      let lastRequestAt = yield* Clock.currentTimeMillis;
      const serveFile = Effect.fnUntraced(function* (pathname: string) {
        lastRequestAt = yield* Clock.currentTimeMillis;
        const response = HttpServerResponse.toWeb(yield* canvasHttp.respond({ pathname }));
        const body = new Uint8Array(yield* Effect.promise(() => response.arrayBuffer()));
        lastRequestAt = yield* Clock.currentTimeMillis;
        return {
          status: response.status,
          // On a missing file too, or the console reports a cross-origin refusal instead of the 404.
          headers: { "access-control-allow-origin": "*", ...Object.fromEntries(response.headers) },
          body,
        };
      });
      // Only `read` functions run: a capture is never the user's click.
      const callFunction = (request: string | null) => {
        const call =
          request === null ? undefined : Option.getOrUndefined(decodeCallRequest(request));
        if (call === undefined) return Effect.succeed(null);
        return functions
          .call({ ...target, function: call.function, args: call.args, gesture: false })
          .pipe(
            Effect.match({
              onSuccess: (value) => jsonResource({ ok: true, value }),
              onFailure: (error) =>
                jsonResource({
                  ok: false,
                  reason: error.reason,
                  message: error.detail ?? error.message,
                }),
            }),
          );
      };
      const serve: PageResourceHandler = (url) => {
        if (url.pathname === CALL_PATH) return callFunction(url.searchParams.get("request"));
        if (url.pathname === QUIET_PATH) {
          return Clock.currentTimeMillis.pipe(
            Effect.map((now): PageResource => ({
              status: 200,
              headers: { "content-type": "text/plain" },
              body: new TextEncoder().encode(String(now - lastRequestAt)),
            })),
          );
        }
        return serveFile(url.pathname);
      };

      if ((yield* serveFile(new URL(entryUrl).pathname)).status !== 200) {
        return yield* new CanvasError({
          reason: "storage-failed",
          canvas: input.name,
          detail: "The canvas entry page could not be read.",
        });
      }

      const preview = yield* htmlRender
        .preview({
          html: canvasScreenshotHarness({
            entryUrl,
            folderSource,
            snapshot,
            appearance: input.appearance ?? "dark",
          }),
          width: input.width,
          appearance: input.appearance,
          localImages: false,
          serve,
          settleExpression: "window.t3CanvasSettled",
        })
        .pipe(
          Effect.mapError(
            (cause) => new CanvasError({ reason: "storage-failed", canvas: input.name, cause }),
          ),
        );
      return {
        mimeType: "image/png",
        data: preview.png,
        width: preview.width,
        height: preview.capturedHeight,
        // The folder's address carries its access token, which no one reading the console needs.
        consoleMessages: preview.consoleMessages.map((message) => ({
          ...message,
          text: message.text.replace(FOLDER_ADDRESS, "./"),
        })),
      };
    },
  );

  return CanvasScreenshot.of({ capture });
});

export const layer = Layer.effect(CanvasScreenshot, make);
