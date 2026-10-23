/* 将整段文本作为浏览器页面求值脚本；返回观察结果，不替代业务操作断言。 */
(() => {
	const visible = (element) =>
		Boolean(
			element.getClientRects().length && element.getBoundingClientRect().width,
		);
	const textElements = [
		...document.querySelectorAll(
			"p,th,td,summary,code,button,input,select,textarea,.toc a,.source-note,.fine,.meta-strip",
		),
	].filter(visible);
	const smallText = textElements
		.filter(
			(element) => Number.parseFloat(getComputedStyle(element).fontSize) < 15,
		)
		.map((element) => ({
			tag: element.tagName,
			text: element.textContent.trim().slice(0, 60),
			size: getComputedStyle(element).fontSize,
		}));
	const diagrams = [...document.querySelectorAll("svg")]
		.filter(visible)
		.map((svg) => {
			const labels = [...svg.querySelectorAll("text,foreignObject *")].filter(
				(text) =>
					text.textContent.trim() &&
					(text.tagName.toLowerCase() === "text" ||
						[...text.childNodes].some(
							(node) => node.nodeType === 3 && node.textContent.trim(),
						)),
			);
			const sizes = labels.map((text) => {
				const matrix =
					text.getScreenCTM?.() ||
					text.closest("foreignObject")?.getScreenCTM();
				return matrix
					? Number.parseFloat(getComputedStyle(text).fontSize) *
							Math.hypot(matrix.a, matrix.b)
					: Number.POSITIVE_INFINITY;
			});
			return {
				id: svg.id,
				minimumTextPx: sizes.length ? Math.min(...sizes) : null,
			};
		});
	const focused = document.querySelector("dialog[open] [data-lesson]");
	const core = focused
		? [
				...focused.querySelectorAll(
					"[data-lesson-input],[data-lesson-diagram],[data-lesson-result],[data-lesson-step-controls]",
				),
			].map((element) => {
				const rect = element.getBoundingClientRect();
				return {
					area: [...element.attributes].find((attribute) =>
						attribute.name.startsWith("data-lesson-"),
					)?.name,
					top: rect.top,
					bottom: rect.bottom,
					right: rect.right,
					withinViewport:
						rect.left >= 0 &&
						rect.top >= 0 &&
						rect.right <= innerWidth + 1 &&
						rect.bottom <= innerHeight + 1,
					horizontalOverflow: element.scrollWidth > element.clientWidth + 1,
				};
			})
		: [];
	return {
		viewport: { width: innerWidth, height: innerHeight },
		pageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
		bodyFont: getComputedStyle(document.body).fontSize,
		smallText,
		diagrams,
		focusedCore: core,
		passed:
			smallText.length === 0 &&
			!diagrams.some(
				(item) => item.minimumTextPx !== null && item.minimumTextPx < 14.95,
			) &&
			document.documentElement.scrollWidth <= innerWidth + 1 &&
			core.every((item) => item.withinViewport && !item.horizontalOverflow),
	};
})();
