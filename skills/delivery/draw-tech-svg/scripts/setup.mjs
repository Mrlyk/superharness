import { loadDependencies } from "./node-runtime.mjs";
await loadDependencies(import.meta.url, [
	"@xmldom/xmldom",
	"@resvg/resvg-js",
	"gifenc",
	"fontkit",
]);
console.log("Node.js dependencies ready");
