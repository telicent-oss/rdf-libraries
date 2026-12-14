import { resolve } from "path";
import { defineConfig, PluginOption } from "vite";
import dts from "vite-plugin-dts";

const dtsPlugin = dts({
  entryRoot: "src",
  include: ["src/**/*.ts"],
  exclude: ["src/**/*.test.ts", "src/__tests__/**", "src/**/*.d.ts"],
}) as unknown as PluginOption;

export default defineConfig({
  build: {
    minify: false,
    lib: {
      entry: {
        index: resolve(__dirname, "./src/index.ts"),
        schemas: resolve(__dirname, "./src/schemas.ts"),
      },
      formats: ["es", "cjs"],
      fileName: (format, entryName) =>
        `${entryName}.${format === "es" ? "mjs" : "cjs"}`,
    },
    rollupOptions: {
      external: [/^zod/],
    },
  },
  plugins: [dtsPlugin],
});
