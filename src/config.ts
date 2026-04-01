import { createConfigSchematics } from "@lmstudio/sdk";

// This file contains the definition of configuration schematics for your plugin.

export const configSchematics = createConfigSchematics()
  .field(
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
  )
  .build();

export const globalConfigSchematics = createConfigSchematics()
  .field(
    "apiKey",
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
      subtitle: "Override the base URL for API calls. Leave empty to use default",
      placeholder: "https://api.minimax.io/anthropic",
    },
    "",
  )
  .build();
