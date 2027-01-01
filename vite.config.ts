import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/** Light Studio is the website's home page; the page of that name in the repository belongs to the desktop app. */
const studioIsHome: Plugin = {
  name: "studio-is-home",
  enforce: "post",
  generateBundle(_options, bundle) {
    const page = bundle["studio.html"];
    if (page) page.fileName = "index.html";
  },
};

/** The decoders for scanned pages come with pdf.js, but were written by others, who ask for their notices too. */
const DECODERS: Array<[name: string, file: string]> = [
  ["OpenJPEG, in pdfjs-dist", "LICENSE_OPENJPEG"],
  ["OpenJPEG for pdf.js", "LICENSE_PDFJS_OPENJPEG"],
  ["PDFium's JBig2 decoder, in pdfjs-dist", "LICENSE_JBIG2"],
  ["JBig2 for pdf.js", "LICENSE_PDFJS_JBIG2"],
];
const decoderLicenses: Plugin = {
  name: "decoder-licenses",
  generateBundle: {
    order: "post",
    handler(_options, bundle) {
      const notices = bundle["licenses.md"];
      if (notices?.type !== "asset" || !Object.keys(bundle).some((name) => /(openjpeg|jbig2).*\.wasm$/.test(name))) return;
      const text = (file: string) => readFileSync(fileURLToPath(new URL(`node_modules/pdfjs-dist/wasm/${file}`, import.meta.url)), "utf8").trim();
      notices.source = [String(notices.source).trimEnd(), ...DECODERS.map(([name, file]) => `## ${name}\n\n${text(file)}`), ""].join("\n\n");
    },
  },
};

export default defineConfig(({ mode }) => {
  // `npm run build:site`: Light Studio alone, for any web host.
  const site = mode === "site";
  return {
    // Relative addresses, so the site also works in a subfolder such as GitHub Pages'.
    base: site ? "./" : "/",
    plugins: [react(), decoderLicenses, ...(site ? [studioIsHome] : [])],
    clearScreen: false,
    build: {
      outDir: site ? "dist-site" : "dist",
      // The notices that three.js, React and the others ask to be passed on; the About dialog shows them.
      license: { fileName: "licenses.md" },
      rolldownOptions: {
        input: site ? ["studio.html"] : ["index.html", "studio.html"],
        output: {
          // The 3D engine and the product data change less often than the app, so browsers can keep them.
          codeSplitting: {
            groups: [
              { name: "three", test: /node_modules\/three\// },
              { name: "products", test: /data\/library\// },
            ],
          },
        },
      },
      // The product library is one large file.
      chunkSizeWarningLimit: 24000,
    },
    test: {
      // Going through every product or lighting a whole home takes long where several tests share a slow computer.
      testTimeout: 120_000,
    },
    server: {
      port: 5173,
      strictPort: true,
      watch: {
        ignored: ["**/src-tauri/**"],
      },
    },
  };
});
