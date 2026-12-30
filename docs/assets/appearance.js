var vimberAppearance = (function(exports) {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	// app/src/zh-CN.js
	var zh_CN_default = {};
	var normalizeLanguage = (value) => value === "zh-CN" ? "zh-CN" : "en";
	var language$1 = normalizeLanguage(typeof process !== "undefined" ? process.env?.VIMBER_LANGUAGE : void 0);
	var labels = /* @__PURE__ */ new Set();
	function localize(build) {
		labels.add(build);
		build();
		return () => labels.delete(build);
	}
	function translator(zh) {
		return (message, ...values) => {
			return substitute(language$1 === "zh-CN" && Object.hasOwn(zh, message) ? zh[message] : message, values);
		};
	}
	function substitute(text, values) {
		return values.length ? text.replace(/\{(\d+)\}/g, (token, i) => i < values.length ? String(values[i]) : token) : text;
	}
	typeof process !== "undefined" && process.env?.VIMBER_LANGUAGE;
	// app/src/i18n.js
	localize(() => void 0);
	var tr = translator(zh_CN_default);
	// app/src/ansi.js
	var DEFAULT_PALETTE = Object.freeze([
		"#403e41",
		"#ff6188",
		"#a9dc76",
		"#ffd866",
		"#fc9867",
		"#ab9df2",
		"#78dce8",
		"#fcfcfa",
		"#727072",
		"#ff6188",
		"#a9dc76",
		"#ffd866",
		"#fc9867",
		"#ab9df2",
		"#78dce8",
		"#fcfcfa"
	]);
	[...DEFAULT_PALETTE];
	// app/src/config.js
	var number = (min, max, integer) => (raw) => {
		const n = Number(raw);
		return raw !== "" && Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n)) ? { value: n } : { error: tr("Expected {2} from {0} to {1}", min, max, integer ? tr("an integer") : tr("a number")) };
	};
	var color = (raw) => {
		const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
		if (!m) return { error: tr("Expected a #rrggbb color") };
		return { value: "#" + (m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]).toLowerCase() };
	};
	var family = (raw) => {
		const value = (/family=(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(raw)?.slice(1).find(Boolean) ?? raw).replace(/^["']|["']$/g, "").trim();
		return value && !/[";{}<>\\]/.test(value) ? { value } : { error: tr("Expected a font name") };
	};
	var KEYS = {
		motion: (raw) => ["auto", "off"].includes(raw) ? { value: raw } : { error: tr("Use auto (follow system) or off") },
		gpu_acceleration: (raw) => ["on", "off"].includes(raw) ? { value: raw } : { error: tr("Use on or off") },
		background_opacity: number(0, 1),
		background_blur: number(0, 100, true),
		font_family: family,
		font_size: number(6, 72),
		window_padding_width: number(0, 200),
		sidebar_width: number(200, 480, true),
		foreground: color,
		background: color,
		cursor: color,
		cursor_text_color: color,
		selection_background: color,
		...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`color${i}`, color]))
	};
	var ALIASES = {
		opacity: "background_opacity",
		transparent: "background_opacity",
		blur: "background_blur",
		font: "font_family",
		size: "font_size",
		padding: "window_padding_width",
		gpu: "gpu_acceleration"
	};
	var keyOf = (name) => Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;
	function parseValue(key, raw) {
		if (raw.trim() === "auto" && [
			"background_blur",
			"font_size",
			"window_padding_width",
			"selection_background"
		].includes(key)) return { value: void 0 };
		return Object.hasOwn(KEYS, key) ? KEYS[key](raw.trim()) : { error: tr("Unknown setting") };
	}
	/**
	* `lines` come from the file and everything it includes. A bad line keeps the
	* value that was in effect before. Included files are usually kitty themes, so
	* settings they have that we don't are skipped quietly.
	*/
	function parseConfig(lines, previous = {}, sources = {}) {
		const values = {}, errors = [];
		for (const { file, line, text, included, error } of lines) {
			const at = tr("{0} line {1}", file, line);
			if (error) {
				errors.push(tr("{0}: {1}", at, error));
				continue;
			}
			const m = /^\s*([^\s#]+)(?:\s+(.*?))?\s*$/.exec(text);
			if (!m) continue;
			const key = keyOf(m[1]), raw = (m[2] ?? "").replace(/\s+#(?:\s.*)?$/, "");
			if (included && (!Object.hasOwn(KEYS, key) || raw === "none")) continue;
			const parsed = parseValue(key, raw);
			if (!parsed.error) {
				if (parsed.value === void 0) delete values[key];
				else values[key] = parsed.value;
				sources[key] = {
					file,
					line,
					included
				};
			} else {
				errors.push(tr("{0}: {1} {2}", at, m[1], parsed.error));
				if (Object.hasOwn(previous, key)) values[key] = previous[key];
			}
		}
		return {
			values,
			errors
		};
	}
	var ALPHAS = [
		.5,
		.3,
		.75,
		1
	];
	var colors;
	localize(() => {
		colors = [
			tr("Black"),
			tr("Red"),
			tr("Green"),
			tr("Yellow"),
			tr("Blue"),
			tr("Magenta"),
			tr("Cyan"),
			tr("White")
		];
	});
	var fields;
	var settings;
	localize(() => {
		fields = [
			[
				"background_opacity",
				tr("Window opacity"),
				String(ALPHAS[0]),
				tr("0–1. Lower values are more transparent. Try 0.01, 0.65 or 0.99.")
			],
			[
				"background_blur",
				tr("Background blur"),
				"auto",
				tr("Integer from 0 to 100. Use 0 to disable, or try 8."),
				tr("System material")
			],
			[
				"window_padding_width",
				tr("Terminal padding"),
				"auto",
				tr("0–200 px on all sides. Panel padding is limited to 8–40 px."),
				tr("10 px vertical / 14 px horizontal")
			],
			[
				"sidebar_width",
				tr("Sidebar width"),
				"250",
				tr("200–480 px, whole numbers. Narrow windows reserve 600 px for the canvas.")
			],
			[
				"motion",
				tr("Transitions"),
				"auto",
				tr("auto follows Reduce Motion. off disables transitions.")
			],
			[
				"gpu_acceleration",
				tr("GPU acceleration"),
				"on",
				tr("on draws terminals with the GPU and uses less CPU. Falls back automatically if the GPU is unavailable. off always uses standard rendering.")
			],
			[
				"font_family",
				tr("Font"),
				"Sarasa Mono SC",
				tr("Uses the bundled narrow font first, with system fonts for missing glyphs.")
			],
			[
				"font_size",
				tr("Font size"),
				"auto",
				tr("6–72 px. A custom size applies to the terminal and reader."),
				tr("Terminal 13 / reader 14 px")
			],
			[
				"foreground",
				tr("Text color"),
				"#dddddd",
				tr("Interface text adjusts automatically on light backgrounds")
			],
			[
				"background",
				tr("Window background"),
				"#000000",
				tr("When specified, panels and the status bar use this color too")
			],
			[
				"cursor",
				tr("Cursor color"),
				"#fcfcfa",
				tr("Terminal cursor and text caret")
			],
			[
				"cursor_text_color",
				tr("Text under cursor"),
				"#403e41",
				tr("Matches the window background when specified")
			],
			[
				"selection_background",
				tr("Selection color"),
				"auto",
				tr("Custom terminal selections use 50% opacity"),
				tr("Terminal #fcfcfa 28% / UI #78dce8")
			],
			...DEFAULT_PALETTE.map((hex, i) => [
				"color" + i,
				"ANSI " + (i >= 8 ? tr("Bright ") : "") + colors[i % 8],
				hex,
				i > 0 && i < 7 ? tr("Terminal, previews and interface accents") : tr("Terminal and previews")
			])
		];
		settings = fields.map(([id, label, value, detail, auto], i) => ({
			id,
			label,
			value,
			detail,
			auto,
			section: i < 6 ? tr("Window") : i < 8 ? tr("Font") : i < 13 ? tr("Colors") : tr("Terminal palette"),
			aliases: Object.keys(ALIASES).filter((k) => ALIASES[k] === id)
		}));
	});
	var defaultValue = (field) => field.auto || field.value;
	function appearanceTemplate() {
		const lines = [
			tr("# Vimber · Appearance in appearance.conf    Shortcuts in keymaps.conf"),
			tr("# These are built-in defaults. Remove the leading # to edit, :w to apply, :wq to save and quit."),
			tr("# Comment a line again to restore earlier settings. This file loads after config and any themes included there."),
			tr("# On the canvas, try :set opacity=0.65, inspect with :set opacity? or reset with :set opacity&."),
			tr("# If opacity is unset, Vimber uses your last preset. Use #rrggbb or #rgb colors."),
			tr("# :colorscheme opens the theme picker. :colo config restores the colors below. Place optional themes in themes/*.conf."),
			tr("# Include kitty themes before overrides. Relative paths start from this file’s directory."),
			"# include ~/.config/kitty/kitty.conf"
		];
		let section;
		for (const field of settings) {
			if (section !== field.section) lines.push("", "# ── " + (section = field.section));
			const name = "# " + field.id + " " + field.value;
			lines.push(name.padEnd(36) + ` ${tr("# Default")} ` + defaultValue(field) + " · " + field.label + tr(".") + field.detail);
		}
		return lines.join("\n") + "\n";
	}
	localize(() => {
		appearanceTemplate();
	});
	// scripts/docs/appearance.mjs
	var limits = {
		background_opacity: "0–1",
		background_blur: "0–100",
		font_size: "6–72",
		sidebar_width: "200–480",
		window_padding_width: "0–200",
		motion: "auto / off",
		gpu_acceleration: "on / off"
	};
	function inspect(source, chinese = false) {
		const t = (en, zh) => chinese ? zh : en;
		const seen = /* @__PURE__ */ new Map();
		const issues = [];
		let count = 0;
		for (const [index, text] of source.split(/\r?\n/).entries()) {
			const name = text.match(/^\s*([^\s#]+)/)?.[1];
			if (!name) continue;
			const line = index + 1;
			const key = keyOf(name);
			const note = (message) => issues.push(t("Line " + line + " · ", "第 " + line + " 行 · ") + message);
			if (name === "include") note(t("Check included files on your Mac.", "请在 Mac 上检查引用文件。"));
			else if (!Object.hasOwn(KEYS, key)) note(t("Unknown setting. Check the name in the table.", "没有这个设置，请核对下表中的名称。"));
			else if (parseConfig([{
				text,
				line,
				file: "appearance.conf"
			}]).errors.length) {
				let hint = limits[key] || "#rgb / #rrggbb";
				if (key === "font_family") hint = t("font family name", "字体名");
				if (key === "background_blur" || key === "sidebar_width") hint += t(" (integer)", "（整数）");
				if ([
					"background_blur",
					"font_size",
					"window_padding_width",
					"selection_background"
				].includes(key)) hint += " / auto";
				note(key + " · " + t("Use ", "可填 ") + hint);
			} else {
				if (seen.has(key)) note(t("Overrides line " + seen.get(key), "覆盖了第 " + seen.get(key) + " 行"));
				seen.set(key, line);
				count++;
			}
		}
		return {
			count,
			issues
		};
	}
	exports.inspect = inspect;
	return exports;
})({});
