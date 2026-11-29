// Classic script. Gives the Tailwind browser build the canvas theme (theme.css, next to this file)
// and keeps the `dark` class on <html> in step with the app. Load it before tailwind.js.
(function () {
  var style = document.createElement("style");
  style.type = "text/tailwindcss";
  var url = new URL("theme.css", document.currentScript.src);
  try {
    // Synchronous so the first Tailwind build already has the theme: no unstyled frame.
    var request = new XMLHttpRequest();
    request.open("GET", url, false);
    request.send();
    style.textContent = request.responseText;
  } catch (error) {
    fetch(url).then(function (response) { return response.text(); }).then(function (css) { style.textContent = css; });
  }
  // First in <head>, so its @import lines precede any text/tailwindcss style the page adds.
  document.head.prepend(style);

  var root = document.documentElement;
  function sync() {
    root.classList.toggle("dark", getComputedStyle(root).colorScheme === "dark");
  }
  sync();
  new MutationObserver(sync).observe(document.getElementById("t3-theme") || document.head, {
    childList: true, characterData: true, subtree: true,
  });
})();
