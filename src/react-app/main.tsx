import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { DuckDBProvider } from "./db/DuckDBContext";

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<DuckDBProvider>
			<App />
		</DuckDBProvider>
	</StrictMode>,
);
