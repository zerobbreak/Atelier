import { useEffect, useRef, type ReactNode } from "react";

/** An h1 that takes focus when it mounts, so a screen change is announced and keyboard focus is not lost. */
export function FocusHeading({ className = "", children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <h1 ref={ref} tabIndex={-1} className={`outline-none ${className}`}>
      {children}
    </h1>
  );
}
