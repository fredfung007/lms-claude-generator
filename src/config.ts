import { createConfigSchematics } from "@lmstudio/sdk";

// This file contains the definition of configuration schematics for your plugin.

const providerOptions = [
  { value: "openai", displayName: "OpenAI" },
  { value: "anthropic", displayName: "Anthropic" },
  { value: "minimax", displayName: "MiniMax" },
] as const;

const openAIModels = [
  { value: "gpt-4.1-2025-04-14", displayName: "GPT-4.1" },
  { value: "gpt-4.1-mini-2025-04-14", displayName: "GPT-4.1 Mini" },
];

const anthropicModels = [
  { value: "claude-sonnet-4-20250514", displayName: "Claude Sonnet 4" },
  { value: "claude-opus-4-20250514", displayName: "Claude Opus 4" },
];

const minimaxModels = [
  { value: "M2-her", displayName: "M2-her" },
  { value: "M2.7", displayName: "M2.7" },
  { value: "M2.5", displayName: "M2.5" },
  { value: "M2.1", displayName: "M2.1" },
];

const allModels = [...openAIModels, ...anthropicModels, ...minimaxModels];

export const configSchematics = createConfigSchematics()
  .field(
    "provider",
    "select",
    {
      displayName: "Provider",
      subtitle: "Select your AI provider",
      options: [...providerOptions],
    },
    "openai",
  )
  .field(
    "model",
    "select",
    {
      displayName: "Model",
      subtitle: "Select the model to use for generation",
      options: [...allModels],
    },
    "gpt-4.1-2025-04-14",
  )
  .build();

export const globalConfigSchematics = createConfigSchematics()
  .field(
    "openaiApiKey",
    "string",
    {
      displayName: "OpenAI API Key",
      isProtected: true,
      placeholder: "sk-...",
    },
    "",
  )
  .field(
    "anthropicApiKey",
    "string",
    {
      displayName: "Anthropic API Key",
      isProtected: true,
      placeholder: "ant-...",
    },
    "",
  )
  .field(
    "minimaxApiKey",
    "string",
    {
      displayName: "MiniMax API Key",
      isProtected: true,
      placeholder: "mm-...",
    },
    "",
  )
  .field(
    "overrideBaseUrl",
    "string",
    {
      displayName: "(Optional) Override Base URL",
      subtitle: "Override the base URL for API calls. Leave empty to use provider defaults",
      placeholder: "https://api.example.com/v1",
    },
    "",
  )
  .build();
