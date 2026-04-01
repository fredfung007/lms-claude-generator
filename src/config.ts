import { createConfigSchematics } from "@lmstudio/sdk";

// This file contains the definition of configuration schematics for your plugin.

export const configSchematics = createConfigSchematics()
  .field(
    "provider",
    "select",
    {
      displayName: "Provider",
      subtitle: "Select your AI provider",
      options: [
        { value: "openai", displayName: "OpenAI" },
        { value: "anthropic", displayName: "Anthropic" },
        { value: "minimax", displayName: "MiniMax" },
      ],
    },
    "openai",
  )
  .scope("openai", (builder) =>
    builder.field(
      "model",
      "select",
      {
        displayName: "Model",
        subtitle: "Select the OpenAI model",
        options: [
          { value: "gpt-4.1-2025-04-14", displayName: "GPT-4.1" },
          { value: "gpt-4.1-mini-2025-04-14", displayName: "GPT-4.1 Mini" },
        ],
      },
      "gpt-4.1-2025-04-14",
    ),
  )
  .scope("anthropic", (builder) =>
    builder.field(
      "model",
      "select",
      {
        displayName: "Model",
        subtitle: "Select the Anthropic model",
        options: [
          { value: "claude-sonnet-4-20250514", displayName: "Claude Sonnet 4" },
          { value: "claude-opus-4-20250514", displayName: "Claude Opus 4" },
        ],
      },
      "claude-sonnet-4-20250514",
    ),
  )
  .scope("minimax", (builder) =>
    builder.field(
      "model",
      "select",
      {
        displayName: "Model",
        subtitle: "Select the MiniMax model",
        options: [
          { value: "MiniMax-M2.7", displayName: "MiniMax-M2.7" },
          { value: "MiniMax-M2.7-highspeed", displayName: "MiniMax-M2.7-highspeed" },
          { value: "MiniMax-M2.5", displayName: "MiniMax-M2.5" },
          { value: "MiniMax-M2.5-highspeed", displayName: "MiniMax-M2.5-highspeed" },
          { value: "MiniMax-M2.1", displayName: "MiniMax-M2.1" },
          { value: "MiniMax-M2.1-highspeed", displayName: "MiniMax-M2.1-highspeed" },
          { value: "MiniMax-M2", displayName: "MiniMax-M2" },
        ],
      },
      "MiniMax-M2.7",
    ),
  )
  .build();

export const globalConfigSchematics = createConfigSchematics()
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
  .scope("openai", (builder) =>
    builder.field(
      "apiKey",
      "string",
      {
        displayName: "OpenAI API Key",
        isProtected: true,
        placeholder: "sk-...",
      },
      "",
    ),
  )
  .scope("anthropic", (builder) =>
    builder.field(
      "apiKey",
      "string",
      {
        displayName: "Anthropic API Key",
        isProtected: true,
        placeholder: "ant-...",
      },
      "",
    ),
  )
  .scope("minimax", (builder) =>
    builder.field(
      "apiKey",
      "string",
      {
        displayName: "MiniMax API Key",
        isProtected: true,
        placeholder: "mm-...",
      },
      "",
    ),
  )
  .build();
