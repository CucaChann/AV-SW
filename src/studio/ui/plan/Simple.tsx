/** Screens with little on them, around the plan editor. */
import type { ReactNode } from "react";
import { IconButton } from "../controls";
import { arrive } from "./arrive";

export function Simple({ title, onBack, children }: { title: string; onBack(): void; children: ReactNode }) {
  return (
    <section className="pl-steps pl-simple" aria-label="Floor plan">
      <header className="st-topbar pl-top">
        <IconButton icon="back" label="Back" onClick={onBack} />
        <h1 ref={arrive} tabIndex={-1} key={title}>
          {title}
        </h1>
      </header>
      {children}
    </section>
  );
}

export const Problem = ({ text, children }: { text: string; children: ReactNode }) => (
  <div className="pl-busy">
    <p className="st-problem" role="alert">
      {text}
    </p>
    <div className="pl-buttons">{children}</div>
  </div>
);
