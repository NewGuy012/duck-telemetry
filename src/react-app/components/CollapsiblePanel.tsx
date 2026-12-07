import type { ComponentType, CSSProperties, ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface CollapsiblePanelProps {
	as?: "div" | "section";
	titleId: string;
	eyebrow: string;
	title: string;
	icon: ComponentType<{ className?: string; style?: CSSProperties }>;
	accentColor: string;
	isOpen: boolean;
	onToggleOpen: () => void;
	toggleLabel: string;
	headerTitleAttr?: string;
	headerExtra?: ReactNode;
	actions?: ReactNode;
	clickableHeader?: boolean;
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
	overflowVisible = false,
	className = "flex-1 min-h-0 flex flex-col",
	style,
	children,
}: CollapsiblePanelProps) {
	const Tag = as;
	const headingContent = (
		<>
			<Icon className="h-3.5 w-3.5 shrink-0" style={{ color: accentColor }} />
			<span
				className="text-[10px] font-semibold uppercase tracking-wider shrink-0"
				style={{ color: accentColor }}
			>
				{eyebrow}
			</span>
			<h2
				id={titleId}
				className={`text-xs font-semibold text-slate-100 truncate ${
					clickableHeader ? "group-hover:text-white transition-colors shrink-0" : ""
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
				className={`shrink-0 bg-slate-900/60 px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 select-none ${
					isOpen ? "border-b border-slate-800/80" : ""
				} ${overflowVisible ? (isOpen ? "rounded-t-xl" : "rounded-xl") : ""}`}
			>
				{clickableHeader ? (
					<button
						type="button"
						onClick={onToggleOpen}
						aria-expanded={isOpen}
						className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer group"
					>
						{headingContent}
					</button>
				) : (
					<div className="flex items-center gap-2 min-w-0 flex-1 basis-40 overflow-hidden">
						{headingContent}
					</div>
				)}

				<div className="flex items-center gap-1.5 shrink-0">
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
