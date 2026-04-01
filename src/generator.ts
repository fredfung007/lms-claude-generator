import { type Chat, type GeneratorController, type InferParsedConfig } from "@lmstudio/sdk";
import OpenAI from "openai";
import {
  type ChatCompletionMessageParam,
  type ChatCompletionMessageToolCall,
  type ChatCompletionTool,
  type ChatCompletionToolMessageParam,
} from "openai/resources/index";
import { configSchematics, globalConfigSchematics } from "./config";

/* -------------------------------------------------------------------------- */
/*                                   Types                                    */
/* -------------------------------------------------------------------------- */

type ToolCallState = {
  id: string;
  name: string | null;
  index: number;
  arguments: string;
};

/* -------------------------------------------------------------------------- */
/*                               Build helpers                                */
/* -------------------------------------------------------------------------- */

/** Build a pre-configured OpenAI client. */
function createOpenAI(
  globalConfig: InferParsedConfig<typeof globalConfigSchematics>,
  provider: string,
) {
  const overrideBaseUrl = globalConfig.get("overrideBaseUrl");

  // Use override URL if provided, otherwise use provider defaults
  let baseURL: string;
  let apiKey: string;

  if (provider === "minimax") {
    baseURL = overrideBaseUrl || "https://api.minimax.io/anthropic";
    apiKey = globalConfig.get("minimax.apiKey");
  } else if (provider === "openai") {
    baseURL = overrideBaseUrl || "https://api.openai.com/v1";
    apiKey = globalConfig.get("openai.apiKey");
  } else {
    // anthropic (default)
    baseURL = overrideBaseUrl || "https://api.anthropic.com/v1";
    apiKey = globalConfig.get("anthropic.apiKey");
  }

  return new OpenAI({
    apiKey,
    baseURL,
  });
}

/** Convert internal chat history to the format expected by OpenAI. */
function toOpenAIMessages(history: Chat): ChatCompletionMessageParam[] {
  const messages: ChatCompletionMessageParam[] = [];

  for (const message of history) {
    switch (message.getRole()) {
      case "system":
        messages.push({ role: "system", content: message.getText() });
        break;

      case "user":
        messages.push({ role: "user", content: message.getText() });
        break;

      case "assistant": {
        const toolCalls: ChatCompletionMessageToolCall[] = message
          .getToolCallRequests()
          .map(toolCall => ({
            id: toolCall.id ?? "",
            type: "function",
            function: {
              name: toolCall.name,
              arguments: JSON.stringify(toolCall.arguments ?? {}),
            },
          }));

        messages.push({
          role: "assistant",
          content: message.getText(),
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
        });
        break;
      }

      case "tool": {
        message.getToolCallResults().forEach(toolCallResult => {
          messages.push({
            role: "tool",
            tool_call_id: toolCallResult.toolCallId ?? "",
            content: toolCallResult.content,
          } as ChatCompletionToolMessageParam);
        });
        break;
      }
    }
  }

  return messages;
}

/** Convert LM Studio tool definitions to OpenAI function-tool descriptors. */
function toOpenAITools(ctl: GeneratorController): ChatCompletionTool[] | undefined {
  const tools = ctl.getToolDefinitions().map<ChatCompletionTool>(t => ({
    type: "function",
    function: {
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters ?? {},
    },
  }));
  return tools.length ? tools : undefined;
}

/* -------------------------------------------------------------------------- */
/*                            Stream-handling utils                           */
/* -------------------------------------------------------------------------- */

function wireAbort(ctl: GeneratorController, stream: { controller: AbortController }) {
  ctl.onAborted(() => {
    console.info("Generation aborted by user.");
    stream.controller.abort();
  });
}

async function consumeStream(stream: AsyncIterable<any>, ctl: GeneratorController) {
  let current: ToolCallState | null = null;

  function maybeFlushCurrentToolCall() {
    if (current === null || current.name === null) {
      return;
    }
    ctl.toolCallGenerationEnded({
      type: "function",
      name: current.name,
      arguments: JSON.parse(current.arguments),
      id: current.id,
    });
    current = null;
  }

  for await (const chunk of stream) {
    console.info("Received chunk:", JSON.stringify(chunk));
    const delta = chunk.choices?.[0]?.delta as
      | {
          content?: string;
          tool_calls?: Array<{
            index: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        }
      | undefined;

    if (!delta) continue;

    /* Text streaming */
    if (delta.content) {
      ctl.fragmentGenerated(delta.content);
    }

    /* Tool-call streaming */
    for (const toolCall of delta.tool_calls ?? []) {
      if (toolCall.id !== undefined) {
        maybeFlushCurrentToolCall();
        current = { id: toolCall.id, name: null, index: toolCall.index, arguments: "" };
        ctl.toolCallGenerationStarted();
      }

      if (toolCall.function?.name && current) {
        current.name = toolCall.function.name;
        ctl.toolCallGenerationNameReceived(toolCall.function.name);
      }

      if (toolCall.function?.arguments && current) {
        current.arguments += toolCall.function.arguments;
        ctl.toolCallGenerationArgumentFragmentGenerated(toolCall.function.arguments);
      }
    }

    /* Finalize tool call */
    if (chunk.choices?.[0]?.finish_reason === "tool_calls" && current?.name) {
      maybeFlushCurrentToolCall();
    }
  }

  console.info("Generation completed.");
}

/* -------------------------------------------------------------------------- */
/*                            MiniMax handler                                  */
/* -------------------------------------------------------------------------- */

interface MiniMaxStreamChunk {
  type: "content_block_start" | "content_block_delta" | "message_delta" | "message_stop";
  index?: number;
  content_block?: {
    type: "thinking" | "text" | "tool_use";
    text?: string;
    thinking?: string;
    name?: string;
    input?: string;
  };
  delta?: {
    text?: string;
    thinking?: string;
    input?: string;
  };
  usage?: {
    output_tokens: number;
  };
}

interface MiniMaxToolResult {
  type: "tool_use" | "tool_result";
  name?: string;
  input?: string;
  content?: string;
  tool_call_id?: string;
}

async function* miniMaxStream(
  response: Response,
  ctl: GeneratorController,
): AsyncGenerator<void, void, unknown> {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("No response body");
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let currentToolCall: { name: string | null; id: string | null; input: string } | null = null;
  let inThinkingBlock = false;

  ctl.onAborted(() => {
    reader.cancel();
  });

  function flushToolCall() {
    if (currentToolCall && currentToolCall.name) {
      ctl.toolCallGenerationEnded({
        type: "function",
        name: currentToolCall.name,
        arguments: JSON.parse(currentToolCall.input || "{}"),
        id: currentToolCall.id || "",
      });
      currentToolCall = null;
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const data = line.slice(6);
          if (data === "[DONE]") {
            flushToolCall();
            console.info("MiniMax stream completed");
            return;
          }
          try {
            const chunk: MiniMaxStreamChunk = JSON.parse(data);

            if (chunk.type === "content_block_start") {
              if (chunk.content_block?.type === "tool_use") {
                currentToolCall = {
                  name: chunk.content_block.name || null,
                  id: null,
                  input: "",
                };
                ctl.toolCallGenerationStarted();
                if (chunk.content_block.name) {
                  ctl.toolCallGenerationNameReceived(chunk.content_block.name);
                }
              } else if (chunk.content_block?.type === "thinking") {
                // Start of thinking block - emit start tag
                inThinkingBlock = true;
                ctl.fragmentGenerated("<think>", { reasoningType: "reasoningStartTag" });
              } else if (chunk.content_block?.type === "text") {
                // Start of text block - if we were in thinking, end it
                if (inThinkingBlock) {
                  ctl.fragmentGenerated("</think>", { reasoningType: "reasoningEndTag" });
                  inThinkingBlock = false;
                }
              }
            } else if (chunk.type === "content_block_delta") {
              if (chunk.delta?.thinking) {
                // Thinking content
                ctl.fragmentGenerated(chunk.delta.thinking, { reasoningType: "reasoning" });
              } else if (chunk.delta?.text) {
                // Text content
                ctl.fragmentGenerated(chunk.delta.text);
              } else if (chunk.delta?.input && currentToolCall) {
                currentToolCall.input += chunk.delta.input;
                ctl.toolCallGenerationArgumentFragmentGenerated(chunk.delta.input);
              }
            }
          } catch (e) {
            console.warn("Failed to parse MiniMax chunk:", data);
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function generateMiniMax(
  ctl: GeneratorController,
  history: Chat,
  apiKey: string,
  model: string,
  overrideBaseUrl: string,
) {
  // Build messages in Anthropic format
  const messages: Array<{ role: string; content: string | Array<{ type: string; [key: string]: unknown }> }> = [];
  let systemPrompt: string | undefined;

  for (const message of history) {
    switch (message.getRole()) {
      case "system":
        systemPrompt = message.getText();
        break;
      case "user":
        messages.push({ role: "user", content: message.getText() });
        break;
      case "assistant": {
        const toolCalls = message.getToolCallRequests();
        if (toolCalls.length > 0) {
          const content = message.getText() || "";
          const toolCallBlocks = toolCalls.map(tc => ({
            type: "tool_use" as const,
            name: tc.name,
            input: JSON.stringify(tc.arguments ?? {}),
            id: tc.id ?? "",
          }));
          messages.push({ role: "assistant", content: [content, ...toolCallBlocks] });
        } else {
          messages.push({ role: "assistant", content: message.getText() });
        }
        break;
      }
      case "tool": {
        const results = message.getToolCallResults();
        for (const result of results) {
          messages.push({
            role: "user",
            content: [{
              type: "tool_result",
              tool_use_id: result.toolCallId ?? "",
              content: result.content,
            }],
          });
        }
        break;
      }
    }
  }

  const baseUrl = overrideBaseUrl || "https://api.minimax.io/anthropic";
  const url = `${baseUrl}/v1/messages`;

  const requestBody: Record<string, unknown> = {
    model,
    messages,
    stream: true,
    max_tokens: 4096,
  };

  if (systemPrompt) {
    requestBody.system = systemPrompt;
  }

  // Add tools if defined
  const tools = toOpenAITools(ctl);
  if (tools) {
    requestBody.tools = tools.map(t => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
    }));
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`MiniMax API error: ${response.status} - ${errorText}`);
  }

  for await (const _ of miniMaxStream(response, ctl)) {
    // consume the generator
  }
}

/* -------------------------------------------------------------------------- */
/*                                     API                                    */
/* -------------------------------------------------------------------------- */

export async function generate(ctl: GeneratorController, history: Chat) {
  const config = ctl.getPluginConfig(configSchematics);
  const provider = config.get("provider");
  const model = config.get(`${provider}.model`);
  const globalConfig = ctl.getGlobalPluginConfig(globalConfigSchematics);

  /* Handle MiniMax separately - it uses Anthropic's /v1/messages path */
  if (provider === "minimax") {
    const apiKey = globalConfig.get("minimax.apiKey");
    const overrideBaseUrl = globalConfig.get("overrideBaseUrl");
    await generateMiniMax(ctl, history, apiKey, model, overrideBaseUrl);
    return;
  }

  /* 1. Setup client & payload */
  const openai = createOpenAI(globalConfig, provider);
  const messages = toOpenAIMessages(history);
  const tools = toOpenAITools(ctl);

  /* 2. Kick off streaming completion */
  const stream = await openai.chat.completions.create({
    model: model,
    messages,
    tools,
    stream: true,
  });

  /* 3. Abort wiring & stream processing */
  wireAbort(ctl, stream as any);
  await consumeStream(stream as any, ctl);
}
