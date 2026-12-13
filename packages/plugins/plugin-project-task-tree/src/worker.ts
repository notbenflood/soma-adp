import { definePlugin, runWorker } from "@soma-adp/plugin-sdk";
const plugin = definePlugin({ async setup() {} });
export default plugin;
runWorker(plugin, import.meta.url);
