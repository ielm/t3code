// Hosts the signed canvas page inside a sandboxed iframe so the page stays on an opaque origin
// while relaying postMessage traffic and user-activation state to React Native.
export function canvasRelayDocument(src: string, secret: string, backgroundColor: string): string {
  const scriptValue = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>html,body{margin:0;padding:0;height:100%;width:100%;overflow:hidden;background:${backgroundColor}}iframe{border:0;display:block;width:100%;height:100%}</style></head>
<body><script>(function(){
var frame=document.createElement("iframe"),secret=${scriptValue(secret)};
var send=function(payload){
  var u=navigator.userActivation;
  var active=!!(u&&u.isActive);
  var focused=document.activeElement===frame||document.hasFocus();
  window.ReactNativeWebView.postMessage(JSON.stringify({secret:secret,active:active,focused:focused,payload:payload}));
};
frame.addEventListener("load",function(){send({__t3CanvasRelay:"loaded"});});
window.addEventListener("message",function(e){
  if(e.source!==frame.contentWindow)return;
  send({__t3CanvasRelay:"message",data:e.data});
});
window.__t3CanvasPost=function(msg){
  if(frame.contentWindow){frame.contentWindow.postMessage(msg,"*");}
};
frame.setAttribute("sandbox","allow-scripts allow-forms allow-downloads");
frame.setAttribute("allow","fullscreen");
frame.setAttribute("referrerpolicy","no-referrer");
frame.src=${scriptValue(src)};
document.body.append(frame);
})();</script></body></html>`;
}
