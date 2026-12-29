import type { ReactNode } from "react";
import { Rail } from "./Rail.tsx";

/** Rail (56px) + header (64px, on the page ground like the landing header) + scrolling main. Works from 1024px up. */
export function AppShell({
  homeCurrent,
  inactiveTitle,
  header,
  children,
}: {
  homeCurrent: boolean;
  inactiveTitle: string;
  header: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-w-[960px]">
      <Rail homeCurrent={homeCurrent} inactiveTitle={inactiveTitle} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-3 bg-ground px-8">{header}</header>
        <main className="flex-1 overflow-auto px-8 pt-6 pb-12">
          {children}
        </main>
      </div>
    </div>
  );
}
