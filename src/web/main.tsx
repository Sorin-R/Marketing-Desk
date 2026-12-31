import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { Toasts } from "./ui.tsx";
import { startLook } from "./look.ts";
import "./styles.css";
import "./pages.css";
import "./chat.css";
import "./metrics.css";
import "./competitors.css";
import "./editor.css";
import "./look.css";
import "./agent.css";
import "./help/help.css";

startLook();

createRoot(document.getElementById("root")!).render(<Toasts><App /></Toasts>);
