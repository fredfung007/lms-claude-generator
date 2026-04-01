import { type Chat, type GeneratorController } from "@lmstudio/sdk";
import {
  type ChatCompletionTool,
} from "openai/resources/index";
import { configSchematics, globalConfigSchematics } from "./config";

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
  const model = config.get("model");
  const globalConfig = ctl.getGlobalPluginConfig(globalConfigSchematics);
  const apiKey = globalConfig.get("apiKey");
  const overrideBaseUrl = globalConfig.get("overrideBaseUrl");

  await generateMiniMax(ctl, history, apiKey, model, overrideBaseUrl);
}
