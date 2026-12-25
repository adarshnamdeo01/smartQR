import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { startInitialPublicPrefetch } from "./api";
import App from "./App";
import "./styles.css";

startInitialPublicPrefetch();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode><BrowserRouter><App /></BrowserRouter></React.StrictMode>
);
