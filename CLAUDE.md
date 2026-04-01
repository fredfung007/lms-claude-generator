# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This is an LM Studio plugin that implements an OpenAI-compatible API endpoint. It acts as a bridge, translating LM Studio's internal chat format and tool-calling mechanism into OpenAI's API format (both OpenAI and Anthropic are supported).

## Common Commands

```bash
npm run dev   # Run the plugin with LM Studio dev server
npm run push  # Push the plugin to LM Studio
```

## Architecture

The plugin has three main source files:

- **`src/index.ts`** - Plugin entry point. Registers config schematics and the generator with LM Studio's plugin context.
- **`src/config.ts`** - Defines two configuration schemas:
  - `configSchematics` - Per-instance model selection (claude-sonnet, claude-opus, gpt-4.1, gpt-4.1-mini)
  - `globalConfigSchematics` - Global API keys (OpenAI, Anthropic) and optional base URL override
- **`src/generator.ts`** - Core logic:
  - `createOpenAI()` - Creates an OpenAI client, auto-detecting the base URL based on model prefix (gpt-* → OpenAI, claude-* → Anthropic)
  - `toOpenAIMessages()` - Converts LM Studio's internal `Chat` history to OpenAI message format
  - `toOpenAITools()` - Converts LM Studio tool definitions to OpenAI function-tool descriptors
  - `consumeStream()` - Handles streaming responses, including text chunks and tool-call fragments

Model routing is determined by prefix: `gpt-*` models use OpenAI API, `claude-*` models use Anthropic API.

## Technical Notes

- Uses `openai` v5 npm package for API communication
- Supports streaming with proper tool-call fragmentation and reconstruction
- Abort handling is wired so user aborts in LM Studio cancel the underlying API request
- All API keys are protected (hidden) fields in the config schema
