// Only the local preview injects fixtures. Chrome loads extension/ directly.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const files = new Map([
  ["/", ["../extension/popup.html", "text/html"]],
  ["/popup.css", ["../extension/popup.css", "text/css"]],
  ["/popup.js", ["../extension/popup.js", "text/javascript"]],
  ["/domains.js", ["../extension/domains.js", "text/javascript"]],
  ["/pro.js", ["../extension/pro.js", "text/javascript"]],
  ["/policy.js", ["../extension/policy.js", "text/javascript"]],
  ["/theme.js", ["../extension/theme.js", "text/javascript"]],
  ["/icon48.png", ["../extension/icon48.png", "image/png"]],
  ["/optimization.html", ["../extension/optimization.html", "text/html"]],
  ["/pages.css", ["../extension/pages.css", "text/css"]],
  ["/rules.js", ["../extension/rules.js", "text/javascript"]],
  ["/backup.js", ["../extension/backup.js", "text/javascript"]],
  ["/preview.css", ["preview.css", "text/css"]],
  ["/fixtures.js", ["fixtures.js", "text/javascript"]],
]);

createServer(async (request, response) => {
  const route = request.url.split("?")[0];
  if (!files.has(route)) return response.writeHead(404).end();
  const [path, type] = files.get(route);
  try {
    let body = await readFile(new URL(path, import.meta.url));
    if (route === "/" || route === "/optimization.html") {
      body = body.toString()
        .replace("</head>", `<link rel="stylesheet" href="preview.css">
          <link rel="icon" href="icon48.png"><script src="fixtures.js"></script></head>`);
      if (route === "/") {
        body = body.replace("</main>", "</main><footer>Extension preview · Sample data</footer>");
      }
    }
    response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(body);
  } catch {
    response.writeHead(500).end("Preview unavailable");
  }
}).listen(43173, "127.0.0.1");
