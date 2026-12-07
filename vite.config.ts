import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";

const isBunRuntime = "Bun" in globalThis;

export default defineConfig(({ command, isPreview }) => ({
	plugins: [
		react(),
		tailwindcss(),
		// Keep @cloudflare/vite-plugin active for all builds, previews, and Node dev servers;
		// skip its Miniflare dev hook only when Vite dev runs directly inside Bun's runtime.
		...(command === "build" || isPreview || !isBunRuntime
			? [cloudflare()]
			: []),
	],
}));
