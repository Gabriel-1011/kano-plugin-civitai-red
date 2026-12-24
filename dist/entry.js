//#region kano-plugin-civitai-red
var i = "https://civitai.red";
var a = `${i}/api/v1`;
var allowedOrigins = new Set(["https://civitai.red", "https://civitai.com"]);
var o = {
	checkpoint: "Checkpoint",
	lora: "LORA",
	lycoris: "LoCon",
	vae: "VAE",
	embedding: "TextualInversion",
	hypernetwork: "Hypernetwork",
	controlnet: "Controlnet",
	upscaler: "Upscaler"
};
function s(e) {
	return e && typeof e == "object" && !Array.isArray(e) ? e : {};
}
function c(e) {
	return Array.isArray(e) ? e : [];
}
function l(e) {
	return typeof e == "string" ? e : "";
}
function u(e) {
	return typeof e == "number" && Number.isFinite(e) ? Math.max(0, e) : 0;
}
function d(e) {
	let t = typeof e == "number" ? String(e) : l(e);
	if (!/^\d+$/.test(t)) throw Error("Civitai 返回了无效的模型标识");
	return t;
}
function f(e) {
	return c(e).filter((e) => typeof e == "string");
}
function p(e) {
	return l(e).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?\s*>|<\/(?:p|div|h[1-6]|li)>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|apos|nbsp);/gi, (e) => ({
		"&amp;": "&",
		"&lt;": "<",
		"&gt;": ">",
		"&quot;": "\"",
		"&apos;": "'",
		"&nbsp;": " "
	})[e] || e).replace(/&#(x[0-9a-f]+|\d+);/gi, (e, t) => {
		let n = t.toLowerCase().startsWith("x") ? parseInt(t.slice(1), 16) : Number(t);
		return n > 0 && n <= 1114111 ? String.fromCodePoint(n) : "";
	}).replace(/\n{3,}/g, "\n\n").trim();
}
function m(e) {
	let t = l(e).replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, "").trim();
	if (t && /<[a-z][\s\S]*>/i.test(t)) return t;
}
function h(e) {
	try {
		let t = new URL(l(e));
		return t.protocol === "https:" && !t.username && !t.password ? t.href : "";
	} catch {
		return "";
	}
}
function g(e) {
	let t = h(e);
	if (!t) return "";
	let n = new URL(t);
	if (n.hostname === "image.civitai.com" || n.hostname === "image.civitai.red") {
		let e = n.pathname.split("/").filter(Boolean);
		e.length >= 4 && (n.pathname = `/${e[0]}/${e[1]}/anim=false,width=450,optimized=true/preview.jpeg`);
	}
	return n.href;
}
function _(e) {
	return [...new Set(c(e).filter((e) => {
		let t = s(e);
		return t.type !== "video" && !/\.(mp4|webm)(\?|$)/i.test(l(t.url));
	}).map((e) => g(s(e).url)).filter(Boolean))];
}
function v(e) {
	let t = s(e);
	return {
		id: d(t.id),
		name: l(t.name),
		size: u(t.sizeKB ?? t.sizeKb) * 1024,
		format: l(s(t.metadata).format) || l(t.type) || "未知格式",
		primary: t.primary === !0,
		downloadable: !!h(t.downloadUrl),
		sha256: l(s(t.hashes).SHA256) || void 0,
		metadata: s(t.metadata)
	};
}
function y(e) {
	let t = s(e), n = m(t.description);
	return {
		id: d(t.id),
		name: l(t.name) || "未命名版本",
		baseModel: l(t.baseModel),
		createdAt: l(t.publishedAt) || l(t.createdAt),
		changelog: p(t.description),
		...n ? { changelogHtml: n } : {},
		triggerWords: f(t.trainedWords),
		thumbnails: _(t.images),
		files: c(t.files).map(v).sort((e, t) => Number(!!t.primary) - Number(!!e.primary) || e.name.localeCompare(t.name))
	};
}
function b(e) {
	let t = s(e), n = d(t.id), r = c(t.modelVersions).map(y), a = Object.entries(o).find(([, e]) => e?.toLowerCase() === l(t.type).toLowerCase())?.[0], h = s(t.stats), g = m(t.description);
	return {
		id: n,
		name: l(t.name) || "未命名模型",
		author: l(s(t.creator).username) || "未知作者",
		description: p(t.description),
		...g ? {
			descriptionHtml: g,
			descriptionFormat: "html"
		} : {},
		type: a ?? "other",
		baseModel: r[0]?.baseModel || "未标注",
		tags: f(t.tags),
		thumbnails: [...new Set(r.flatMap((e) => e.thumbnails || []))].slice(0, 12),
		downloadCount: u(h.downloadCount),
		rating: u(h.rating),
		createdAt: l(t.createdAt) || r.at(-1)?.createdAt || "",
		updatedAt: l(t.updatedAt) || r[0]?.createdAt || "",
		pageUrl: `${i}/models/${n}`,
		availability: t.mode === "Archived" ? "此模型已归档，暂不提供下载" : t.mode === "TakenDown" ? "此模型已下架" : void 0,
		versions: r
	};
}
function x(e) {
	let t = new URL(`${a}/models`);
	t.searchParams.set("limit", String(Math.min(100, Math.max(1, e.limit)))), t.searchParams.set("nsfw", "true"), t.searchParams.set("primaryFileOnly", "true"), e.search.trim() && t.searchParams.set({
		name: "query",
		author: "username",
		tag: "tag"
	}[e.searchBy], e.search.trim());
	for (let n of e.types) o[n] && t.searchParams.append("types", o[n]);
	for (let n of e.baseModels) t.searchParams.append("baseModels", n);
	return e.sort && t.searchParams.set("sort", e.sort), e.period && t.searchParams.set("period", e.period), e.cursor?.startsWith("cursor:") ? t.searchParams.set("cursor", e.cursor.slice(7)) : e.cursor?.startsWith("page:") && t.searchParams.set("page", e.cursor.slice(5)), t.href;
}
function S(e) {
	if (e.nextCursor !== void 0 && e.nextCursor !== null && e.nextCursor !== "") return `cursor:${String(e.nextCursor)}`;
	if (!e.nextPage) return;
	let t = new URL(l(e.nextPage), i);
	if (!allowedOrigins.has(t.origin) || t.pathname !== "/api/v1/models") throw Error("Civitai 返回了无效的分页地址");
	let n = t.searchParams.get("cursor");
	if (n) return `cursor:${n}`;
	let r = t.searchParams.get("page");
	return r && /^\d+$/.test(r) ? `page:${r}` : void 0;
}
var C = {
	modelMarkets: [{
		id: "civitai",
		name: "Civitai Red",
		homepage: i,
		apiOrigins: ["https://civitai.red", "https://civitai.com"],
		capabilities: {
			types: Object.keys(o),
			baseModels: "MOSS Image,Anima,Anima Turbo,Krea 2,Krea 2 Turbo,Illustrious,NoobAI,Pony,Pony V7,ZImageTurbo,ZImageBase,Qwen,Qwen 2,Qwen 2.1,Qwen 2.1 Turbo,MiniMax H3,MiniMax H3 Image,Flux.2 D,Flux.2 Klein 4B,Flux.2 Klein 9B,Flux.3 Klein,Flux.1 D,Flux.1 S,Flux.1 Krea,Flux.1 Kontext,SDXL 1.0,SDXL Lightning,SDXL Turbo,SD 1.5,SD 2.1,SD 3.5 Medium,SD 3.5 Large,SD 3.5 Large Turbo,HiDream,Chroma,Hunyuan Video,Wan Video,Wan Video 1.3B t2v,Wan Video 14B t2v,Wan Video 14B i2v 480p,Wan Video 14B i2v 720p,Wan Video 2.2 T2V-A14B,Wan Video 2.2 I2V-A14B,Wan Video 2.2 TI2V-5B".split(","),
			searchBy: [
				"name",
				"author",
				"tag"
			],
			sorts: [
				{
					label: "下载最多",
					value: "Most Downloaded"
				},
				{
					label: "最新发布",
					value: "Newest"
				},
				{
					label: "评分最高",
					value: "Highest Rated"
				}
			],
			periods: [
				{
					label: "全部时间",
					value: "AllTime"
				},
				{
					label: "本月",
					value: "Month"
				},
				{
					label: "本周",
					value: "Week"
				},
				{
					label: "今天",
					value: "Day"
				}
			],
			apiKey: {
				label: "Civitai API Key",
				helpUrl: `${i}/user/account`
			}
		},
		async search(e, t) {
			let n = s(await t.http.getJson(x(e)));
			if (!Array.isArray(n.items)) throw Error("Civitai 返回了无效的模型列表");
			let r = s(n.metadata);
			return {
				items: n.items.map(b),
				nextCursor: S(r),
				total: typeof r.totalItems == "number" ? r.totalItems : void 0
			};
		},
		async getDetail(e, t) {
			return b(await t.http.getJson(`${a}/models/${d(e)}`));
		},
		async resolveDownload(e, t) {
			let n = s(await t.http.getJson(`${a}/model-versions/${d(e.versionId)}`));
			if (d(n.modelId) !== e.modelId) throw Error("文件所属模型已变更，请刷新详情");
			let r = c(n.files).find((t) => d(s(t).id) === e.fileId);
			if (!r || !h(s(r).downloadUrl)) throw Error("此文件已不可下载，请刷新详情或查看原站");
			let o = v(r), l = new URL(h(s(r).downloadUrl));
			if (!allowedOrigins.has(l.origin) || !l.pathname.startsWith("/api/download/models/")) throw Error("Civitai 返回了无效的文件下载地址");
			return l.searchParams.set("fileId", o.id), {
				url: await t.http.resolveDownload(l.href),
				filename: o.name,
				size: o.size
			};
		}
	}]
};
export { C as civitaiPlugin, C as default };
