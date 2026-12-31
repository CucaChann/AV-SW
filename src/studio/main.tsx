/** Light Studio as a website of its own. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StudioApp } from "./ui/StudioApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StudioApp base={`${import.meta.env.BASE_URL}studio/`} />
  </StrictMode>,
);
