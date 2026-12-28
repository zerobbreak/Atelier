import type { ReactNode } from "react";

type IconProps = { size?: number; className?: string };

function Svg({
  size = 20,
  className,
  viewBox = "0 0 20 20",
  strokeWidth = 1.6,
  children,
}: IconProps & { viewBox?: string; strokeWidth?: number; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

export const HomeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 10 L10 4 L17 10 V17 H12 V12 H8 V17 H3 Z" />
  </Svg>
);

export const GraphIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="4.5" cy="10" r="2" />
    <circle cx="15.5" cy="4.5" r="2" />
    <circle cx="15.5" cy="15.5" r="2" />
    <path d="M6.3 9 L13.7 5.4 M6.3 11 L13.7 14.6" />
  </Svg>
);

export const BoardsIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="3" width="6" height="14" rx="1.5" />
    <rect x="11" y="3" width="6" height="14" rx="1.5" />
  </Svg>
);

export const SkillsIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M11 2 L4 11 H9 L8 18 L16 8 H11 Z" />
  </Svg>
);

export const BrainIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 3 L17 7 L10 11 L3 7 Z M3 11 L10 15 L17 11" />
  </Svg>
);

export const RunIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="10" cy="10" r="7" />
    <path d="M8.5 7 L13 10 L8.5 13 Z" />
  </Svg>
);

export const CodeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 6 L3 10 L7 14 M13 6 L17 10 L13 14" />
  </Svg>
);

export const ChevronDownIcon = ({ size = 12, className }: IconProps) => (
  <Svg size={size} className={className} viewBox="0 0 12 12">
    <path d="M3 4.5 L6 7.5 L9 4.5" />
  </Svg>
);

export const CheckIcon = ({ size = 12, className }: IconProps) => (
  <Svg size={size} className={className} viewBox="0 0 12 12" strokeWidth={1.8}>
    <path d="M2.5 6.5 L5 9 L9.5 3.5" />
  </Svg>
);

export const WarnIcon = ({ size = 18, className }: IconProps) => (
  <Svg size={size} className={className} viewBox="0 0 18 18" strokeWidth={1.8}>
    <path d="M9 2 L16.5 15 H1.5 Z" />
    <path d="M9 7 V10.5 M9 12.8 V12.9" />
  </Svg>
);

export const PlusIcon = (p: IconProps) => (
  <Svg strokeWidth={2} {...p}>
    <path d="M10 4 V16 M4 10 H16" />
  </Svg>
);
