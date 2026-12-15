import path from "path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("recharts")) return "charts-vendor";
            if (id.includes("@codemirror") || id.includes("@uiw/react-codemirror")) {
              return "codemirror-vendor";
            }
            if (id.includes("@radix-ui")) return "radix-vendor";
            if (id.includes("lucide-react")) return "icons-vendor";
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
});
