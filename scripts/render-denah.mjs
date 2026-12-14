import {createRequire} from "node:module";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const {chromium} = require("playwright-core");

const candidates = [
  process.env.BROWSER_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

const executablePath = candidates.find((candidate) => fs.existsSync(candidate));
if (!executablePath) {
  throw new Error(
    "Browser Chromium/Edge tidak ditemukan. Set BROWSER_PATH untuk merender denah SVG ke PNG.",
  );
}

const denahDir = path.resolve(process.cwd(), "docs/assets/denah");
const svgFiles = fs
  .readdirSync(denahDir)
  .filter((name) => name.toLowerCase().endsWith(".svg"))
  .sort();

if (svgFiles.length === 0) {
  throw new Error(`Tidak ada berkas SVG ditemukan di ${denahDir}`);
}

function parseDimensions(svgText) {
  const widthMatch = svgText.match(/\bwidth="(\d+(?:\.\d+)?)"/);
  const heightMatch = svgText.match(/\bheight="(\d+(?:\.\d+)?)"/);
  if (widthMatch && heightMatch) {
    return {
      width: Math.round(Number(widthMatch[1])),
      height: Math.round(Number(heightMatch[1])),
    };
  }
  const viewBoxMatch = svgText.match(/\bviewBox="[^"]*?\s(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)"/);
  if (viewBoxMatch) {
    return {
      width: Math.round(Number(viewBoxMatch[1])),
      height: Math.round(Number(viewBoxMatch[2])),
    };
  }
  return {width: 1600, height: 1000};
}

const browser = await chromium.launch({executablePath, headless: true});
try {
  for (const svgFile of svgFiles) {
    const svgPath = path.join(denahDir, svgFile);
    const pngPath = path.join(denahDir, svgFile.replace(/\.svg$/i, ".png"));
    const svgText = fs.readFileSync(svgPath, "utf8");
    const {width, height} = parseDimensions(svgText);

    const page = await browser.newPage({
      viewport: {width, height},
      deviceScaleFactor: 1.5,
    });
    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: #f6f8fa; }
      svg { display: block; width: ${width}px; height: ${height}px; }
    </style>
  </head>
  <body>${svgText}</body>
</html>`;
    await page.setContent(html, {waitUntil: "load"});
    await page.screenshot({path: pngPath, type: "png"});
    await page.close();

    const sizeKb = (fs.statSync(pngPath).size / 1024).toFixed(1);
    console.log(
      `Rendered ${path.relative(process.cwd(), pngPath)} (${Math.round(width * 1.5)}x${Math.round(height * 1.5)}px, ${sizeKb} KB)`,
    );
  }
} finally {
  await browser.close();
}
