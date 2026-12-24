import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { watchTyping } from "./lib/part";
import "./styles/app.css";
import "./styles/pages.css";
import "./styles/account.css";
import "./styles/home.css";
import "./styles/theme.css";
import "./styles/enviar.css";
watchTyping();
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
