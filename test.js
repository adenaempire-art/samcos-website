const fs = require("fs");
const path = require("path");

const required = [
  "index.html",
  "styles.css",
  "server-client.js",
  "server-portal.js",
  "app.js",
  "manifest.webmanifest",
  "sw.js",
  "assets/samcos-icon.svg"
];

const missing = required.filter((file) => !fs.existsSync(path.join(__dirname, file)));
if (missing.length) {
  console.error(`Missing required files: ${missing.join(", ")}`);
  process.exit(1);
}

const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
const js = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
const build = fs.readFileSync(path.join(__dirname, "build.js"), "utf8");
const renderConfig = fs.readFileSync(path.join(__dirname, "render.yaml"), "utf8");

if (!html.includes("SAMCOS") || !html.includes("app.js") || !html.includes("manifest.webmanifest")) {
  console.error("index.html failed SAMCOS static integrity checks");
  process.exit(1);
}

if (!build.includes('process.argv.includes("--preview")') ||
    !renderConfig.includes("buildCommand: npm run build:preview") ||
    !renderConfig.includes("autoDeployTrigger: 'off'") ||
    !js.includes("window.SAMCOS_PREVIEW_MODE")) {
  console.error("Public preview deployment configuration is incomplete");
  process.exit(1);
}

for (const feature of ["publicPage", "memberPage", "adminPage", "membershipModal", "paymentModal", "solarPlanModal", "loanApplicationModal", "reviewPaymentModal", "reviewLoanModal", "reviewSolarModal"]) {
  if (!js.includes(`function ${feature}`)) {
    console.error(`Missing implementation: ${feature}`);
    process.exit(1);
  }
}

console.log("Static build integrity checks passed");
