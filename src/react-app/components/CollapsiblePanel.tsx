import type { CSSProperties, ReactNode } from "react";
import { ChevronDown, type IconComponent } from "./icons";

interface CollapsiblePanelProps {
	as?: "div" | "section";
	titleId: string;
	eyebrow: string;
	title: string;
	icon: IconComponent;
	accentColor: string;
	isOpen: boolean;
	onToggleOpen: () => void;
	toggleLabel: string;
	headerTitleAttr?: string;
	headerExtra?: ReactNode;
	actions?: ReactNode;
	clickableHeader?: boolean;
	inlineHeader?: boolean;
	overflowVisible?: boolean;
	className?: string;
	style?: CSSProperties;
	children?: ReactNode;
}

export function CollapsiblePanel({
	as = "div",
	titleId,
	eyebrow,
	title,
	icon: Icon,
	accentColor,
	isOpen,
	onToggleOpen,
	toggleLabel,
	headerTitleAttr,
	headerExtra,
	actions,
	clickableHeader = false,
	inlineHeader = false,
	overflowVisible = false,
	className = "flex-1 min-h-0 flex flex-col",
	style,
	children,
}: CollapsiblePanelProps) {
	const Tag = as;
	const headerWrapClass = inlineHeader ? "flex-nowrap" : "flex-wrap";
	const headerLeftClass = `flex ${inlineHeader ? "flex-wrap sm:flex-nowrap flex-1" : "flex-wrap flex-auto"} items-center gap-x-2 min-w-0`;
	const headingContent = (
		<>
			<span className="inline-flex items-center gap-1.5 shrink-0">
				<Icon className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
				<span className="text-[10px] font-mono font-semibold uppercase tracking-[0.14em]" style={{ color: accentColor }}>
					{eyebrow}
				</span>
			</span>
			<h2
				id={titleId}
				className={`text-xs font-semibold tracking-tight text-slate-100 leading-snug ${clickableHeader ? "group-hover:text-white transition-colors" : ""}`}
			>
				{title}
			</h2>
			{headerExtra}
		</>
	);

	return (
		<Tag
			aria-labelledby={as === "section" ? titleId : undefined}
			style={style}
			className={`${className} rounded-xs border border-slate-800 bg-slate-900/70 ${overflowVisible ? "" : "overflow-hidden"}`}
		>
			<div
				title={headerTitleAttr}
				style={{ borderLeftColor: accentColor }}
				className={`shrink-0 border-l-2 bg-slate-900 px-3 py-1.5 flex ${headerWrapClass} items-center justify-between gap-x-3 gap-y-1.5 select-none ${
					isOpen ? "border-b border-b-slate-800" : ""
				}`}
			>
				{clickableHeader ? (
					<button type="button" onClick={onToggleOpen} aria-expanded={isOpen} className={`${headerLeftClass} gap-y-1 text-left cursor-pointer group`}>
						{headingContent}
					</button>
				) : (
					<div className={`${headerLeftClass} gap-y-0.5`}>{headingContent}</div>
				)}

				<div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 shrink-0 max-w-full">
					{actions}
					<button
						type="button"
						onClick={onToggleOpen}
						aria-expanded={isOpen}
						aria-label={isOpen ? `Collapse ${toggleLabel}` : `Expand ${toggleLabel}`}
						className="inline-flex items-center gap-1 rounded-xs border border-slate-800 bg-slate-950 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
					>
						<span>{isOpen ? "Hide" : "Show"}</span>
						<ChevronDown className={`h-3 w-3 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`} />
					</button>
				</div>
			</div>

			{isOpen && children}
		</Tag>
	);
}
