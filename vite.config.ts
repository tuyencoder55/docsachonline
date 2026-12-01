import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

// Tự động sao chép dữ liệu sách tĩnh (books.json, chapters/, covers/, pdf/, check.html, web-config.js) vào dist/ khi build trên Vercel
function copyStaticLibraryPlugin(): Plugin {
  const staticTargets = ["books.json", "chapters", "covers", "pdf", "check.html", "web-config.js"];
  return {
    name: "copy-static-library",
    closeBundle() {
      const rootDir = process.cwd();
      const outDir = path.resolve(rootDir, "dist");
      for (const item of staticTargets) {
        const srcPath = path.resolve(rootDir, item);
        if (!fs.existsSync(srcPath)) continue;
        const destPath = path.resolve(outDir, item);
        fs.cpSync(srcPath, destPath, { recursive: true });
      }
    }
  };
}

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 8000
  },
  build: {
    outDir: "dist",
    emptyOutDir: true
  },
  plugins: [copyStaticLibraryPlugin()]
});
