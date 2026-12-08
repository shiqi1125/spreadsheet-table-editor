import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const backend = process.env.BACKEND_URL ?? "http://localhost:8080";

// The dev server and `vite preview` both forward the REST API and the
// collaboration WebSocket to the Spring Boot server.
const proxy = {
  "/api": backend,
  "/ws": { target: backend.replace(/^http/, "ws"), ws: true },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy },
});
