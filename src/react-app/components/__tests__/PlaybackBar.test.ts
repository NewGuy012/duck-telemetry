/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaybackBar } from "../PlaybackBar";

describe("PlaybackBar Component", () => {
	test("renders transport buttons, speed presets, duration, and slice indicator", () => {
		const html = renderToStaticMarkup(
			createElement(PlaybackBar, {
				timeline: {
					startIdx: 0,
					endIdx: 9,
					timesSec: new Float64Array([0, 5, 10, 15, 20, 25, 30, 35, 40, 45]),
					totalDurationSec: 45,
					isRealTime: true,
				},
				queryResult: null,
				xColumn: "bucket_s",
				xUnit: "s",
				accentColor: "#34d399",
				isPlaying: false,
				hasActiveCursor: false,
				speed: 1,
				loop: false,
				isSliced: true,
				onTogglePlay: () => {},
				onRestart: () => {},
				onStop: () => {},
				onSeekTime: () => {},
				onChangeSpeed: () => {},
				onToggleLoop: () => {},
			}),
		);

		expect(html).toContain("Play");
		expect(html).toContain("00:45.0");
		expect(html).toContain('role="slider"');
		expect(html).toContain("1×");
		expect(html).toContain("25×");
		expect(html).toContain("Slice");
	});
});
