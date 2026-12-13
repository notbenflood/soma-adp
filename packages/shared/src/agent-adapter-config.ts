// Remove retired settings at config boundaries. They have no runtime effect.
export function stripRetiredAgentPromptSettings(config: Record<string, unknown>): Record<string, unknown> {
  const { promptTemplate: _prompt, bootstrapPromptTemplate: _bootstrap, ...rest } = config;
  return rest;
}
