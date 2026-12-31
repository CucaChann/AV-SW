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

export default defineConfig(({ mode }) => {
  // `npm run build:site`: Light Studio alone, for any web host.
  const site = mode === "site";
  return {
    // Relative addresses, so the site also works in a subfolder such as GitHub Pages'.
    base: site ? "./" : "/",
    plugins: [react(), ...(site ? [studioIsHome] : [])],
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
      chunkSizeWarningLimit: 1400,
    },
    test: {
      // Lighting a whole room takes seconds, and longer where several tests share a slow computer.
      testTimeout: 30_000,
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
