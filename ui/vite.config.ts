import { defineConfig, transformWithEsbuild } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";
import { fileURLToPath, URL } from "node:url";

const genecodeOveSource = /[\\/]packages[\\/]genecode-ove[\\/]src[\\/].*\.js$/;
const teselagenUiBundle = /[\\/]node_modules[\\/]@teselagen[\\/]ui[\\/]index\.es\.js$/;
const blueprintToasterCompat = fileURLToPath(
  new URL("./src/vendor/blueprintToasterCompat.ts", import.meta.url),
);

export default defineConfig(({ mode }) => {
  const isMcpApp = mode === "mcp-app";

  return {
    server: { fs: { allow: [fileURLToPath(new URL(".", import.meta.url)), fileURLToPath(new URL("../examples", import.meta.url))] } },
    define: isMcpApp
      ? { "window.__GENECODE_MCP_APP__": "true" }
      : undefined,
    plugins: [
      {
        name: "genecode-ove-jsx-source",
        enforce: "pre",
        transform(code, id) {
          const cleanId = id.split("?", 1)[0] ?? id;
          if (!genecodeOveSource.test(cleanId)) return null;
          return transformWithEsbuild(code, cleanId, {
            loader: "jsx",
            jsx: "automatic",
          });
        },
      },
      {
        name: "genecode-teselagen-ui-react18-toaster",
        enforce: "pre",
        transform(code, id) {
          const cleanId = id.split("?", 1)[0] ?? id;
          if (!teselagenUiBundle.test(cleanId)) return null;
          const legacyCalls = code.match(/Toaster\.create\(/g)?.length ?? 0;
          if (legacyCalls !== 2) {
            throw new Error(
              `Expected two @teselagen/ui Toaster.create calls, found ${legacyCalls}`,
            );
          }
          return {
            code: [
              `import { createReact18BlueprintToaster as __genecodeCreateToaster } from ${JSON.stringify(blueprintToasterCompat)};`,
              code.replaceAll(
                "Toaster.create(",
                "__genecodeCreateToaster(Toaster, ",
              ),
            ].join("\n"),
            map: null,
          };
        },
      },
      ...(isMcpApp
        ? [
            {
              name: "genecode-mcp-app-marker",
              transformIndexHtml(html: string) {
                const bootstrap = `<script>window.__GENECODE_MCP_APP__=true;(function(){function mk(){var m=new Map();return{get length(){return m.size},clear:function(){m.clear()},getItem:function(k){return m.has(String(k))?m.get(String(k)):null},key:function(i){return Array.from(m.keys())[i]??null},removeItem:function(k){m.delete(String(k))},setItem:function(k,v){m.set(String(k),String(v))}}}["localStorage","sessionStorage"].forEach(function(n){try{void window[n]}catch(_){try{Object.defineProperty(window,n,{configurable:true,value:mk()})}catch(__){}}});function showBootErr(msg){var r=document.getElementById("root");if(r&&!r.firstElementChild){var pre=document.createElement("pre");pre.style.cssText="padding:16px;font:12px/1.5 monospace;color:#9a2b2b;white-space:pre-wrap";pre.textContent="GeneCode boot error: "+msg;r.appendChild(pre);}}window.addEventListener("error",function(e){showBootErr(e&&e.error&&e.error.stack?e.error.stack:(e&&e.message?e.message:String(e)));});window.addEventListener("unhandledrejection",function(e){var r=e&&e.reason;showBootErr(r&&r.stack?r.stack:String(r));});})();</script>`;
                return html.replace("<head>", "<head>" + bootstrap);
              },
            },
          ]
        : []),
      react(),
      ...(isMcpApp ? [viteSingleFile()] : []),
    ],
    resolve: {
      alias: [
        {
          find: /^@teselagen\/ove\/src\//,
          replacement: fileURLToPath(new URL("./packages/genecode-ove/src/", import.meta.url)),
        },
        {
          find: /^@teselagen\/ove$/,
          replacement: fileURLToPath(new URL("./packages/genecode-ove/src/index.js", import.meta.url)),
        },
        {
          find: "@hypnosphi/create-react-context",
          replacement: fileURLToPath(new URL("./src/vendor/createReactContext.ts", import.meta.url)),
        },
        {
          find: "is-mobile",
          replacement: fileURLToPath(new URL("./src/vendor/isMobile.ts", import.meta.url)),
        },
      ],
    },
    build: isMcpApp
      ? {
          outDir: "../server/genecode_mcp/ui_dist",
          emptyOutDir: true,
          copyPublicDir: false,
          assetsInlineLimit: 100_000_000,
          cssCodeSplit: false,
          rollupOptions: {
            input: fileURLToPath(new URL("./index.html", import.meta.url)),
            output: {
              inlineDynamicImports: true,
            },
          },
        }
      : {
          rollupOptions: {
            output: {
              manualChunks(id) {
                const clean = id.split("?", 1)[0] ?? id;
                if (!clean.includes("/node_modules/")) return undefined;
                if (clean.includes("@teselagen/bio-parsers")) return "parsers";
                if (clean.includes("@blueprintjs")) return "blueprint";
                if (clean.includes("/react-dom/") || /\/react\/(cjs\/)?/.test(clean)) {
                  return "react";
                }
                return undefined;
              },
            },
          },
        },
    assetsInclude: ["**/*.dna"],
    optimizeDeps: {
      include: [
        "@blueprintjs/core",
        "@blueprintjs/datetime",
        "@blueprintjs/select",
        "@hypnosphi/create-react-context",
        "deep-equal",
      ],
      exclude: ["@teselagen/ove", "@teselagen/ui"],
    },
    clearScreen: false,
    test: {
      environment: "jsdom",
      globals: true,
      include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    },
  };
});
