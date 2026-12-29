var vimberAppearance = (function(exports) {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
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
		return raw !== "" && Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n)) ? { value: n } : { error: `需要 ${min} 到 ${max} 的${integer ? "整数" : "数字"}` };
	};
	var color = (raw) => {
		const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
		if (!m) return { error: "需要 #rrggbb 颜色" };
		return { value: "#" + (m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]).toLowerCase() };
	};
	var family = (raw) => {
		const value = (/family=(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(raw)?.slice(1).find(Boolean) ?? raw).replace(/^["']|["']$/g, "").trim();
		return value && !/[";{}<>\\]/.test(value) ? { value } : { error: "需要字体名" };
	};
	var KEYS = {
		motion: (raw) => ["auto", "off"].includes(raw) ? { value: raw } : { error: "可选 auto（跟随系统）或 off（关闭）" },
		background_opacity: number(0, 1),
		background_blur: number(0, 100, true),
		font_family: family,
		font_size: number(6, 72),
		window_padding_width: number(0, 200),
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
		padding: "window_padding_width"
	};
	var keyOf = (name) => Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;
	function parseValue(key, raw) {
		if (raw.trim() === "auto" && [
			"background_blur",
			"font_size",
			"window_padding_width",
			"selection_background"
		].includes(key)) return { value: void 0 };
		return Object.hasOwn(KEYS, key) ? KEYS[key](raw.trim()) : { error: "未知设置" };
	}
	/**
	* `lines` come from the file and everything it includes. A bad line keeps the
	* value that was in effect before. Included files are usually kitty themes, so
	* settings they have that we don't are skipped quietly.
	*/
	function parseConfig(lines, previous = {}, sources = {}) {
		const values = {}, errors = [];
		for (const { file, line, text, included, error } of lines) {
			const at = `${file} 第 ${line} 行`;
			if (error) {
				errors.push(`${at}：${error}`);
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
				errors.push(`${at}：${m[1]} ${parsed.error}`);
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
	var colors = [
		"黑",
		"红",
		"绿",
		"黄",
		"蓝",
		"品红",
		"青",
		"白"
	];
	var settings = [
		[
			"background_opacity",
			"窗口不透明度",
			String(ALPHAS[0]),
			"0–1，越小越透明，可填 0.01、0.65、0.99"
		],
		[
			"background_blur",
			"背景模糊",
			"auto",
			"整数 0–100，0 关闭，可试 8",
			"系统毛玻璃"
		],
		[
			"window_padding_width",
			"终端留白",
			"auto",
			"0–200 px，填写数字后四边相同，面板留白限制在 8–40 px",
			"上下 10 / 左右 14 px"
		],
		[
			"motion",
			"过渡动画",
			"auto",
			"auto 跟随系统的减弱动态效果偏好，off 关闭"
		],
		[
			"font_family",
			"字体",
			"Sarasa Mono SC",
			"内置窄体优先，缺字时依次回退到系统字体"
		],
		[
			"font_size",
			"字号",
			"auto",
			"6–72 px，填写数字后终端和只读视图共用",
			"终端 13 / 只读 14 px"
		],
		[
			"foreground",
			"文字颜色",
			"#dddddd",
			"浅色背景会自动调整界面文字"
		],
		[
			"background",
			"窗口底色",
			"#000000",
			"显式指定时面板和状态栏也跟随配色"
		],
		[
			"cursor",
			"光标颜色",
			"#fcfcfa",
			"终端光标与界面插入符"
		],
		[
			"cursor_text_color",
			"光标下文字",
			"#403e41",
			"指定窗口底色时默认跟随底色"
		],
		[
			"selection_background",
			"选区颜色",
			"auto",
			"指定颜色后终端选区使用 50% 不透明度",
			"终端 #fcfcfa 28% / 界面 #78dce8"
		],
		...DEFAULT_PALETTE.map((hex, i) => [
			"color" + i,
			"ANSI " + (i >= 8 ? "亮" : "") + colors[i % 8],
			hex,
			i > 0 && i < 7 ? "终端、预览和界面强调色" : "终端与预览"
		])
	].map(([id, label, value, detail, auto], i) => ({
		id,
		label,
		value,
		detail,
		auto,
		section: i < 4 ? "窗口" : i < 6 ? "字体" : i < 11 ? "配色" : "终端调色板",
		aliases: Object.keys(ALIASES).filter((k) => ALIASES[k] === id)
	}));
	var defaultValue = (field) => field.auto || field.value;
	function appearanceTemplate() {
		const lines = [
			"# Vimber · 外观 appearance.conf    快捷键见 keymaps.conf",
			"# 以下是内置默认值。去掉行首的 # 后修改，:w 保存生效，:wq 保存退出。",
			"# 重新注释可恢复之前的设置。此文件在 config 和其中的主题之后读取。",
			"# 在画布输入 :set opacity=0.65 临时试用，:set opacity? 查询，:set opacity& 撤销试用。",
			"# 不透明度未指定时沿用上次切换的预设。颜色可用 #rrggbb 或 #rgb。",
			"# :colorscheme 打开主题选择器，:colo config 恢复下方配色。可选主题文件放在 themes/*.conf。",
			"# 可在覆盖项之前引用 kitty 主题。相对路径以当前文件为准。",
			"# include ~/.config/kitty/kitty.conf"
		];
		let section;
		for (const field of settings) {
			if (section !== field.section) lines.push("", "# ── " + (section = field.section));
			const name = "# " + field.id + " " + field.value;
			lines.push(name.padEnd(36) + " # 默认 " + defaultValue(field) + " · " + field.label + "。" + field.detail);
		}
		return lines.join("\n") + "\n";
	}
	appearanceTemplate();
	// scripts/docs/appearance.mjs
	var limits = {
		background_opacity: "0–1",
		background_blur: "0–100",
		font_size: "6–72",
		window_padding_width: "0–200",
		motion: "auto / off"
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
				if (key === "background_blur") hint += t(" (integer)", "（整数）");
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
