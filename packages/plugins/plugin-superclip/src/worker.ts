import { definePlugin, runWorker } from "@paperclipai/plugin-sdk";

const plugin = definePlugin({
  async setup(ctx) {
    ctx.data.register("appearance", async ({ companyId }) => {
      if (typeof companyId !== "string") return { balancedSmoke: false };
      const config = await ctx.config.get(companyId);
      return { balancedSmoke: config.balancedSmoke !== false };
    });
  },
});

export default plugin;
runWorker(plugin, import.meta.url);
