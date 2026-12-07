/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { Activity } from "lucide-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CollapsiblePanel } from "../CollapsiblePanel";
import { ControlBar } from "../ControlBar";

describe("Section Header & Description Rendering", () => {
	test("CollapsiblePanel renders section title without truncation or overflow clipping", () => {
		const html = renderToStaticMarkup(
			createElement(CollapsiblePanel, {
				titleId: "traces-section-title",
				eyebrow: "Time Series",
				title: "Telemetry Channels",
				icon: Activity,
				accentColor: "#34d399",
				isOpen: true,
				onToggleOpen: () => {},
				toggleLabel: "time series view",
			}),
		);

		expect(html).toContain("Time Series");
		expect(html).toContain("Telemetry Channels");
		expect(html).not.toContain("basis-40");
		expect(html).not.toMatch(/<h2[^>]*class="[^"]*truncate/);
	});

	test("ControlBar renders full dataset subtitle without truncation", () => {
		const subtitle = "50,000-row hilly drive cycle · Time-bucketed energy & regen";
		const html = renderToStaticMarkup(
			createElement(ControlBar, {
				subtitle,
				accentColor: "#34d399",
				controls: [
					{
						id: "bucketSeconds",
						label: "Downsample",
						min: 1,
						max: 30,
						step: 1,
						defaultValue: 5,
						unit: "s",
					},
				],
				values: { bucketSeconds: 5 },
				isOpen: true,
				onToggleOpen: () => {},
				onChange: () => {},
				onReset: () => {},
			}),
		);

		expect(html).toContain("50,000-row hilly drive cycle · Time-bucketed energy &amp; regen");
		expect(html).not.toMatch(/<p[^>]*class="[^"]*truncate/);
	});
});
