const fs = require("fs");
const path = require("path");
const previewMode = process.argv.includes("--preview");

const sourceFiles = [
  "index.html",
  "styles.css",
  "server-client.js",
  "server-portal.js",
  "server-staff-admin.js",
  "app.js",
  "manifest.webmanifest",
  "sw.js"
];
if (previewMode) sourceFiles.splice(sourceFiles.indexOf("app.js"), 0, "workflow-store.js");

const outDir = path.join(__dirname, "dist");
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "assets"), { recursive: true });

for (const file of sourceFiles) {
  const sourcePath = path.join(__dirname, file);
  const outputPath = path.join(outDir, file);
  if (file === "index.html" && previewMode) {
    let html = fs.readFileSync(sourcePath, "utf8");
    html = html.replace(
      '    <script src="server-client.js"></script>',
      '    <script>window.SAMCOS_PREVIEW_MODE = true;</script>\n    <script src="server-client.js"></script>'
    );
    html = html.replace(
      '    <script src="app.js"></script>',
      '    <script src="workflow-store.js"></script>\n    <script src="app.js"></script>'
    );
    fs.writeFileSync(outputPath, html);
  } else {
    fs.copyFileSync(sourcePath, outputPath);
  }
}
fs.copyFileSync(
  path.join(__dirname, "assets", "samcos-icon.svg"),
  path.join(outDir, "assets", "samcos-icon.svg")
);

console.log(`Built ${previewMode ? "public preview" : "static MVP"} in ${path.relative(__dirname, outDir)}`);
