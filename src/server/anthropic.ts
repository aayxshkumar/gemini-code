/**
 * Anthropic Messages API (what Claude Code speaks) mapped onto the same
 * internal request the OpenAI route uses.
 *
 * Pure conversion, no I/O. Shapes follow a real Claude Code request captured
 * against a local listener: system as an array of text blocks, `system` role
 * messages inside the conversation, tool_use / tool_result blocks, and
 * cache_control markers on blocks (which mean nothing here and are dropped).
 */
import type { ChatMessage, ChatRequest, ContentPart, ToolCall, ToolChoice, ToolSpec } from "./protocol.js";
import { DEFAULT_MODEL_ALIAS, MODELS } from "../driver/models.js";
import { randomBytes } from "node:crypto";

type Block = Record<string, unknown> & { type?: string };

export interface AnthropicRequest {
  model?: string;
  system?: string | Block[];
  messages: { role: string; content: string | Block[] }[];
  tools?: (Block & { name?: string; description?: string; input_schema?: unknown })[];
  tool_choice?: { type: "auto" | "any" | "tool" | "none"; name?: string };
  stream?: boolean;
  max_tokens?: number;
}

export function validateAnthropic(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return "Request body must be a JSON object.";
  const req = body as AnthropicRequest;
  if (!Array.isArray(req.messages) || req.messages.length === 0) return "messages: must be a non-empty array.";
  for (const [i, m] of req.messages.entries()) {
    if (!m || !["user", "assistant", "system"].includes(m.role)) return `messages.${i}.role: must be user, assistant or system.`;
  }
  const last = req.messages[req.messages.length - 1];
  if (last.role === "assistant") return "Prefilling the assistant turn isn't supported by the Gemini web UI.";
  return undefined;
}

/** Model family from a Claude model name: opus is the heavy one, haiku the light one. */
export function aliasForClaudeModel(model: string | undefined): string {
  const m = (model ?? "").toLowerCase();
  if (m.includes("opus")) return "pro";
  if (m.includes("haiku")) return "fastest";
  // Sonnet, Fable and anything else: the default model.
  const named = MODELS.find((x) => x.aliases.includes(m));
  return named ? named.aliases[0] : DEFAULT_MODEL_ALIAS;
}

function blocksOf(content: string | Block[] | undefined): Block[] {
  if (content == null) return [];
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
}

function textOfBlocks(blocks: Block[]): string {
  return blocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("\n");
}

function imageUrl(block: Block): string | undefined {
  const src = block.source as { type?: string; media_type?: string; data?: string; url?: string } | undefined;
  if (!src) return undefined;
  if (src.type === "base64" && src.data) return `data:${src.media_type ?? "image/png"};base64,${src.data}`;
  if (src.type === "url" && src.url) return src.url;
  return undefined;
}

function toolResultText(block: Block): string {
  const c = block.content as string | Block[] | undefined;
  const text = typeof c === "string" ? c : textOfBlocks(blocksOf(c));
  const images = typeof c === "string" || !c ? 0 : c.filter((b) => b.type === "image").length;
  const note = images ? `\n[${images} image${images > 1 ? "s" : ""} returned, not shown]` : "";
  return (block.is_error ? "Error: " : "") + text + note;
}

/** Anthropic request -> the internal (OpenAI-shaped) request. */
export function fromAnthropic(req: AnthropicRequest): ChatRequest {
  const messages: ChatMessage[] = [];

  const system = textOfBlocks(blocksOf(req.system));
  if (system.trim()) messages.push({ role: "system", content: system });

  for (const m of req.messages) {
    const blocks = blocksOf(m.content);

    if (m.role === "system") {
      messages.push({ role: "system", content: textOfBlocks(blocks) });
      continue;
    }

    if (m.role === "assistant") {
      const calls: ToolCall[] = blocks
        .filter((b) => b.type === "tool_use")
        .map((b) => ({
          id: String(b.id),
          type: "function" as const,
          function: { name: String(b.name), arguments: JSON.stringify(b.input ?? {}) },
        }));
      // thinking / redacted_thinking blocks are the model's own scratch work
      // and were never produced here; drop them.
      const text = textOfBlocks(blocks);
      messages.push({ role: "assistant", content: calls.length && !text ? null : text, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }

    // user: tool results first (they answer the previous assistant turn),
    // then whatever the user said alongside them.
    for (const b of blocks.filter((x) => x.type === "tool_result")) {
      messages.push({ role: "tool", tool_call_id: String(b.tool_use_id), content: toolResultText(b) });
    }
    const parts: ContentPart[] = [];
    for (const b of blocks) {
      if (b.type === "text" && typeof b.text === "string") parts.push({ type: "text", text: b.text });
      else if (b.type === "image") {
        const url = imageUrl(b);
        if (url) parts.push({ type: "image_url", image_url: { url } });
      }
    }
    if (parts.length) messages.push({ role: "user", content: parts });
  }

  const tools: ToolSpec[] = (req.tools ?? [])
    // Server-side tools (web search etc.) have a `type` and no schema; they
    // run on Anthropic's side and can't be offered to Gemini.
    .filter((t) => typeof t.name === "string" && t.input_schema)
    .map((t) => ({
      type: "function",
      function: { name: t.name as string, description: t.description, parameters: t.input_schema },
    }));

  let tool_choice: ToolChoice | undefined;
  const tc = req.tool_choice;
  if (tc?.type === "any") tool_choice = "required";
  else if (tc?.type === "none") tool_choice = "none";
  else if (tc?.type === "tool" && tc.name) tool_choice = { type: "function", function: { name: tc.name } };

  return { model: req.model, messages, tools: tools.length ? tools : undefined, tool_choice, stream: req.stream };
}

export function anthropicId(prefix: "msg" | "toolu"): string {
  return `${prefix}_${randomBytes(12).toString("hex")}`;
}

export interface AnthropicContent {
  type: "text" | "tool_use";
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
}

/** The reply as Anthropic content blocks. */
export function toAnthropicContent(markdown: string, calls: ToolCall[] | undefined): AnthropicContent[] {
  if (!calls?.length) return [{ type: "text", text: markdown }];
  return calls.map((c) => {
    let input: unknown = {};
    try {
      input = JSON.parse(c.function.arguments);
    } catch {
      input = { _raw: c.function.arguments };
    }
    return { type: "tool_use", id: c.id, name: c.function.name, input };
  });
}

export function anthropicMessage(opts: {
  id: string;
  model: string;
  content: AnthropicContent[];
  inputTokens: number;
  outputTokens: number;
}) {
  const usesTools = opts.content.some((b) => b.type === "tool_use");
  return {
    id: opts.id,
    type: "message",
    role: "assistant",
    model: opts.model,
    content: opts.content,
    stop_reason: usesTools ? "tool_use" : "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: opts.inputTokens,
      output_tokens: opts.outputTokens,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  };
}
