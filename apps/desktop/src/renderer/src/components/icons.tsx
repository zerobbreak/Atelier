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

// Workspace icons, drawn on the same 20px grid as the artboards' tool strip.
export const MoveToolIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 3 L15 10 L10 11 L8 16 Z" />
  </Svg>
);
export const FrameToolIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3 V17 M14 3 V17 M3 6 H17 M3 14 H17" />
  </Svg>
);
export const ShapeToolIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4" y="4" width="12" height="12" rx="2" />
  </Svg>
);
export const TextToolIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 5 H15 M10 5 V16" />
  </Svg>
);
export const PenToolIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 16 L6 11 L13 4 L16 7 L9 14 Z" />
  </Svg>
);
export const ImageToolIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="4" width="14" height="12" rx="2" />
    <circle cx="8" cy="9" r="1.5" />
    <path d="M4 15 L9 11 L12 14 L14 12 L17 15" />
  </Svg>
);
export const CommentToolIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 5 H16 V13 H9 L5 16 V13 H4 Z" />
  </Svg>
);
export const HandToolIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 10 V5 a1 1 0 0 1 2 0 V9 M9 8 V4 a1 1 0 0 1 2 0 V9 M11 9 V5 a1 1 0 0 1 2 0 V11 M13 9 a1 1 0 0 1 2 0 V12 a5 5 0 0 1-5 5 H9 a4 4 0 0 1-3-1.5 L5 12" />
  </Svg>
);
export const SparkleIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 3 L11.5 8.5 L17 10 L11.5 11.5 L10 17 L8.5 11.5 L3 10 L8.5 8.5 Z" />
  </Svg>
);
export const SendIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M10 16 V4 M5 9 L10 4 L15 9" />
  </Svg>
);
export const UndoIcon = ({ size = 18, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M7 6 L3 10 L7 14 M3 10 H12 a4 4 0 0 1 0 8 H9" />
  </Svg>
);
export const RedoIcon = ({ size = 18, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M13 6 L17 10 L13 14 M17 10 H8 a4 4 0 0 0 0 8 H11" />
  </Svg>
);
export const MinusIcon = ({ size = 18, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M5 10 H15" />
  </Svg>
);
export const PlusSmallIcon = ({ size = 18, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M5 10 H15 M10 5 V15" />
  </Svg>
);
export const SearchIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <circle cx="9" cy="9" r="5" />
    <path d="M13 13 L16 16" />
  </Svg>
);
export const ChevronLeftIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M12 5 L7 10 L12 15" />
  </Svg>
);
export const ChevronRightIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M8 5 L13 10 L8 15" />
  </Svg>
);
export const ChevronDownSmallIcon = ({ size = 14, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M6 8 L10 12 L14 8" />
  </Svg>
);
export const SwapIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M4 7 H15 M12 4 L15 7 L12 10 M16 13 H5 M8 10 L5 13 L8 16" />
  </Svg>
);
export const CloseIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M5 5 L15 15 M15 5 L5 15" />
  </Svg>
);
export const BoardIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <rect x="4" y="4" width="12" height="12" rx="2" />
  </Svg>
);
export const ArtboardIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M6 3 V17 M14 3 V17 M3 6 H17 M3 14 H17" />
  </Svg>
);
export const TextLayerIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M5 5 H15 M10 5 V16" />
  </Svg>
);
export const ComponentLayerIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M10 3 L17 10 L10 17 L3 10 Z" />
  </Svg>
);
export const SlotLayerIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <rect x="4" y="4" width="12" height="12" rx="2" strokeDasharray="2.5 2.5" />
  </Svg>
);
export const EyeIcon = ({ size = 14, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M2 10 C5 5 15 5 18 10 C15 15 5 15 2 10 Z" />
    <circle cx="10" cy="10" r="2" />
  </Svg>
);
export const LockIcon = ({ size = 14, className }: IconProps) => (
  <Svg size={size} className={className}>
    <rect x="5" y="9" width="10" height="8" rx="2" />
    <path d="M7 9 V6 a3 3 0 0 1 6 0 V9" />
  </Svg>
);
export const CollapseAllIcon = ({ size = 16, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M6 8 L10 4 L14 8 M6 16 L10 12 L14 16" />
  </Svg>
);
/** The open and closed arrows of a tree row or a section heading. */
export const TwistyOpenIcon = ({ size = 14, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M7 8 L10 12 L13 8" />
  </Svg>
);
export const TwistyClosedIcon = ({ size = 14, className }: IconProps) => (
  <Svg size={size} className={className}>
    <path d="M8 7 L12 10 L8 13" />
  </Svg>
);
