const fs = require("fs");
const path = require("path");
const previewMode = process.argv.includes("--preview");

const sourceFiles = [
  "index.html",
  "styles.css",
  "server-client.js",
  "server-portal.js",
  "app.js",
  "manifest.webmanifest",
  "sw.js"
];

const outDir = path.join(__dirname, "dist");
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "assets"), { recursive: true });

for (const file of sourceFiles) {
  const sourcePath = path.join(__dirname, file);
  const outputPath = path.join(outDir, file);
  if (file === "index.html" && previewMode) {
    const html = fs.readFileSync(sourcePath, "utf8");
    fs.writeFileSync(outputPath, html.replace(
      '    <script src="server-client.js"></script>',
      '    <script>window.SAMCOS_PREVIEW_MODE = true;</script>\n    <script src="server-client.js"></script>'
    ));
  } else {
    fs.copyFileSync(sourcePath, outputPath);
  }
}
fs.copyFileSync(
  path.join(__dirname, "assets", "samcos-icon.svg"),
  path.join(outDir, "assets", "samcos-icon.svg")
);

console.log(`Built ${previewMode ? "public preview" : "static MVP"} in ${path.relative(__dirname, outDir)}`);
