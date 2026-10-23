import { loadDependencies } from "./node-runtime.mjs";
await loadDependencies(import.meta.url, ["parse5"]);
console.log("Node.js dependencies ready");
