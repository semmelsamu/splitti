import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
    plugins: [
        react(),
        VitePWA({
            strategies: "injectManifest",
            srcDir: "src",
            filename: "sw.ts",
            injectRegister: false,
            manifest: false,
            injectManifest: {
                globPatterns: ["**/*.{js,css,html,svg,png,webmanifest}"],
            },
        }),
    ],
    build: {
        outDir: "../public",
        emptyOutDir: true,
    },
    server: {
        proxy: {
            "/api": "http://127.0.0.1:8000",
            "/up": "http://127.0.0.1:8000",
        },
    },
});
