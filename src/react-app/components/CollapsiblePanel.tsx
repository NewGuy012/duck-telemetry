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
	const headerLeftClass = `flex ${
		inlineHeader ? "flex-wrap sm:flex-nowrap flex-1" : "flex-wrap flex-auto"
	} items-center gap-x-2 min-w-0`;
	const headingContent = (
		<>
			<span className="inline-flex items-center gap-1.5 shrink-0">
				<Icon className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
				<span
					className="text-[10px] font-semibold uppercase tracking-wider"
					style={{ color: accentColor }}
				>
					{eyebrow}
				</span>
			</span>
			<h2
				id={titleId}
				className={`text-xs font-semibold text-slate-100 leading-snug ${
					clickableHeader ? "group-hover:text-white transition-colors" : ""
				}`}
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
			className={`${className} rounded-xl border border-slate-800/90 bg-slate-900/45 ${
				overflowVisible ? "" : "overflow-hidden"
			}`}
		>
			<div
				title={headerTitleAttr}
				className={`shrink-0 bg-slate-900/60 px-3.5 py-2 flex ${headerWrapClass} items-center justify-between gap-x-3 gap-y-1.5 select-none ${
					isOpen ? "border-b border-slate-800/80" : ""
				} ${overflowVisible ? (isOpen ? "rounded-t-xl" : "rounded-xl") : ""}`}
			>
				{clickableHeader ? (
					<button
						type="button"
						onClick={onToggleOpen}
						aria-expanded={isOpen}
						className={`${headerLeftClass} gap-y-1 text-left cursor-pointer group`}
					>
						{headingContent}
					</button>
				) : (
					<div className={`${headerLeftClass} gap-y-0.5`}>
						{headingContent}
					</div>
				)}

				<div
					className={`ml-auto flex ${headerWrapClass} items-center justify-end gap-1.5 shrink-0 max-w-full`}
				>
					{actions}
					<button
						type="button"
						onClick={onToggleOpen}
						aria-expanded={isOpen}
						aria-label={isOpen ? `Collapse ${toggleLabel}` : `Expand ${toggleLabel}`}
						className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-950/80 px-2 py-0.5 text-[10px] font-sans font-medium text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
					>
						<span>{isOpen ? "Hide" : "Show"}</span>
						<ChevronDown
							className={`h-3 w-3 transition-transform duration-150 ${
								isOpen ? "rotate-180" : ""
							}`}
						/>
					</button>
				</div>
			</div>

			{isOpen && children}
		</Tag>
	);
}
