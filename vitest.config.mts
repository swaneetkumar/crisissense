import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    include: ["src/tests/**/*.test.ts", "src/tests/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      reportsDirectory: "./coverage",
      reporter: ["text", "text-summary", "html", "json-summary"],
      include: [
        "src/agents/**/*.ts",
        "src/app/api/**/*.ts",
        "src/components/**/*.tsx",
        "src/lib/**/*.ts",
        "src/prompts/**/*.ts",
        "src/schemas/**/*.ts",
      ],
      exclude: [
        "src/tests/**",
        "**/*.d.ts",
      ],
      thresholds: {
        statements: 80,
        branches: 70,
        functions: 80,
        lines: 80,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "server-only": path.resolve(
        import.meta.dirname,
        "./node_modules/server-only/empty.js"
      ),
    },
  },
});
