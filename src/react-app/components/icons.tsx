import { createElement, type ComponentType, type CSSProperties } from "react";

export interface IconProps {
	className?: string;
	style?: CSSProperties;
}

export type IconComponent = ComponentType<IconProps>;

type SvgNode =
	| string
	| readonly [
			"circle" | "ellipse" | "rect",
			Record<string, number | string>,
	  ];

function makeIcon(nodes: readonly SvgNode[]): IconComponent {
	return function SvgIcon({ className, style }: IconProps) {
		return (
			<svg
				xmlns="http://www.w3.org/2000/svg"
				width="24"
				height="24"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
				className={className}
				style={style}
			>
				{nodes.map((node, key) =>
					typeof node === "string"
						? createElement("path", { key, d: node })
						: createElement(node[0], { key, ...node[1] }),
				)}
			</svg>
		);
	};
}

const SHIELD_OUTLINE =
	"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z";
const SCAN_CORNERS: readonly SvgNode[] = [
	"M3 7V5a2 2 0 0 1 2-2h2",
	"M17 3h2a2 2 0 0 1 2 2v2",
	"M21 17v2a2 2 0 0 1-2 2h-2",
	"M7 21H5a2 2 0 0 1-2-2v-2",
];

export const Activity = makeIcon(["M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"]);
export const AlertTriangle = makeIcon(["m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3", "M12 9v4", "M12 17h.01"]);
export const ArrowUpDown = makeIcon(["m21 16-4 4-4-4", "M17 20V4", "m3 8 4-4 4 4", "M7 4v16"]);
export const BarChart = makeIcon(["M18 20V10", "M12 20V4", "M6 20v-6"]);
export const Check = makeIcon(["M20 6 9 17l-5-5"]);
export const ChevronDown = makeIcon(["m6 9 6 6 6-6"]);
export const ChevronRight = makeIcon(["m9 18 6-6-6-6"]);
export const Copy = makeIcon([["rect", { width: 14, height: 14, x: 8, y: 8, rx: 2, ry: 2 }], "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"]);
export const Cpu = makeIcon(["M12 20v2", "M12 2v2", "M17 20v2", "M17 2v2", "M2 12h2", "M2 17h2", "M2 7h2", "M20 12h2", "M20 17h2", "M20 7h2", "M7 20v2", "M7 2v2", ["rect", { x: 4, y: 4, width: 16, height: 16, rx: 2 }], ["rect", { x: 8, y: 8, width: 8, height: 8, rx: 1 }]]);
export const Crosshair = makeIcon([["circle", { cx: 12, cy: 12, r: 10 }], "M22 12h-4", "M6 12H2", "M12 6V2", "M12 22v-4"]);
export const Database = makeIcon([["ellipse", { cx: 12, cy: 5, rx: 9, ry: 3 }], "M3 5v14a9 3 0 0 0 18 0V5", "M3 12a9 3 0 0 0 18 0"]);
export const Filter = makeIcon(["M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z"]);
export const Focus = makeIcon([["circle", { cx: 12, cy: 12, r: 3 }], ...SCAN_CORNERS]);
export const Hand = makeIcon(["M18 11V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2", "M14 10V4a2 2 0 0 0-2-2 2 2 0 0 0-2 2v2", "M10 10.5V6a2 2 0 0 0-2-2 2 2 0 0 0-2 2v8", "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"]);
export const Info = makeIcon([["circle", { cx: 12, cy: 12, r: 10 }], "M12 16v-4", "M12 8h.01"]);
export const Layers = makeIcon(["m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z", "m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65", "m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"]);
export const ListFilter = makeIcon(["M2 5h20", "M6 12h12", "M9 19h6"]);
export const MapPin = makeIcon(["M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0", ["circle", { cx: 12, cy: 10, r: 3 }]]);
export const Moon = makeIcon(["M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"]);
export const Palette = makeIcon(["M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z", ["circle", { cx: 13.5, cy: 6.5, r: 0.5, fill: "currentColor" }], ["circle", { cx: 17.5, cy: 10.5, r: 0.5, fill: "currentColor" }], ["circle", { cx: 6.5, cy: 12.5, r: 0.5, fill: "currentColor" }], ["circle", { cx: 8.5, cy: 7.5, r: 0.5, fill: "currentColor" }]]);
export const Pause = makeIcon([["rect", { x: 14, y: 3, width: 5, height: 18, rx: 1 }], ["rect", { x: 5, y: 3, width: 5, height: 18, rx: 1 }]]);
export const Pencil = makeIcon(["M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z", "m15 5 4 4"]);
export const Play = makeIcon(["M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"]);
export const Repeat = makeIcon(["m17 2 4 4-4 4", "M3 11v-1a4 4 0 0 1 4-4h14", "m7 22-4-4 4-4", "M21 13v1a4 4 0 0 1-4 4H3"]);
export const RotateCcw = makeIcon(["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"]);
export const Scan = makeIcon(SCAN_CORNERS);
export const Settings = makeIcon(["M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915", ["circle", { cx: 12, cy: 12, r: 3 }]]);
export const ShieldAlert = makeIcon([SHIELD_OUTLINE, "M12 8v4", "M12 16h.01"]);
export const ShieldCheck = makeIcon([SHIELD_OUTLINE, "m9 12 2 2 4-4"]);
export const SkipBack = makeIcon(["M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z", "M3 20V4"]);
export const SlidersHorizontal = makeIcon(["M10 5H3", "M12 19H3", "M14 3v4", "M16 17v4", "M21 12h-9", "M21 19h-5", "M21 5h-7", "M8 10v4", "M8 12H3"]);
export const Sparkles = makeIcon(["M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"]);
export const Square = makeIcon([["rect", { width: 18, height: 18, x: 3, y: 3, rx: 1 }]]);
export const Sun = makeIcon([["circle", { cx: 12, cy: 12, r: 4 }], "M12 2v2", "M12 20v2", "m4.93 4.93 1.41 1.41", "m17.66 17.66 1.41 1.41", "M2 12h2", "M20 12h2", "m6.34 17.66-1.41 1.41", "m19.07 4.93-1.41 1.41"]);
export const TableIcon = makeIcon(["M12 3v18", ["rect", { width: 18, height: 18, x: 3, y: 3, rx: 1 }], "M3 9h18", "M3 15h18"]);
export const Terminal = makeIcon(["M12 19h8", "m4 17 6-6-6-6"]);
export const Type = makeIcon(["M12 4v16", "M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2", "M9 20h6"]);
export const X = makeIcon(["M18 6 6 18", "m6 6 12 12"]);
export const ZoomIn = makeIcon([["circle", { cx: 11, cy: 11, r: 8 }], "M21 21l-4.35-4.35", "M11 8v6", "M8 11h6"]);
export const ZoomOut = makeIcon([["circle", { cx: 11, cy: 11, r: 8 }], "M21 21l-4.35-4.35", "M8 11h6"]);
