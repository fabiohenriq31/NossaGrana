import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./styles/app.css";
import "./styles/pages.css";
import "./styles/account.css";
import "./styles/home.css";
import "./styles/theme.css";
import "./styles/enviar.css";
// saiu versão nova com a página aberta: o arquivo antigo não existe mais
window.addEventListener("vite:preloadError", (event) => {
  const last = Number(sessionStorage.getItem("ng-reload"));
  if (!navigator.onLine || Date.now() - last < 60000) return;
  event.preventDefault();
  sessionStorage.setItem("ng-reload", String(Date.now()));
  window.location.reload();
});
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
