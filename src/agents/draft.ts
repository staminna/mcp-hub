import { query, type PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { mkdir } from "fs/promises";
import { KNOWLEDGE_DIR, fileLines, readablePath, type StoredFile } from "./files.js";

/** What writing one draft may cost at most, in USD, and how many turns it may take. */
export const DRAFT_LIMITS = { usd: 0.5, maxTurns: 12 };

/** A draft that couldn't be written, for a reason the person can act on. */
export class DraftError extends Error {}

/**
 * Have Claude write an agent's "What it does" from knowledge base documents, for the person
 * to edit. Claude may only read those documents: any other tool call is refused, and nothing
 * is saved. Returns the text and what the call cost.
 */
export async function draftRole(name: string, notes: string, docs: StoredFile[]): Promise<{ instructions: string; costUsd: number }> {
  if (docs.length === 0) throw new DraftError("Tick at least one document to write from");
  const mayRead = new Set(docs.map((d) => readablePath(KNOWLEDGE_DIR, d)));
  const prompt = [
    `Write the role description for an AI agent called "${name.trim() || "Agent"}", which works in a team chat.`,
    `Read every one of these documents with the Read tool first:\n${fileLines(KNOWLEDGE_DIR, docs)}`,
    notes.trim() ? `The person's own notes on what it should do:\n${notes.trim()}` : "",
    "Then answer with the role description alone, no preface and no headings. Write it to the agent, as \"You ...\". " +
      "Say what it is responsible for, the facts, terms and rules from the documents it must work by, and how it should answer. " +
      "Keep what is specific in the documents and leave out filler. At most 250 words.",
  ].filter(Boolean).join("\n\n");

  const canUseTool = async (tool: string, input: Record<string, unknown>): Promise<PermissionResult> =>
    tool === "Read" && mayRead.has(String(input.file_path))
      ? { behavior: "allow", updatedInput: input }
      : { behavior: "deny", message: "Only read the documents you were given, then write the description." };

  await mkdir(KNOWLEDGE_DIR, { recursive: true });
  let instructions = "";
  let costUsd = 0;
  let problem = "";
  for await (const m of query({
    prompt,
    options: {
      cwd: KNOWLEDGE_DIR,
      systemPrompt: "You write short, concrete role descriptions for AI agents, from the documents you are given.",
      // Nothing of the person's own Claude setup: no settings, servers, skills or memory
      settingSources: [],
      strictMcpConfig: true,
      skills: [],
      settings: { disableClaudeAiConnectors: true, autoMemoryEnabled: false },
      mcpServers: {},
      maxTurns: DRAFT_LIMITS.maxTurns,
      maxBudgetUsd: DRAFT_LIMITS.usd,
      canUseTool,
    },
  })) {
    if (m.type !== "result") continue;
    if (typeof m.total_cost_usd === "number") costUsd = m.total_cost_usd;
    if (m.subtype === "success") instructions = m.result.trim();
    else problem = m.subtype === "error_max_budget_usd" ? `it reached its $${DRAFT_LIMITS.usd.toFixed(2)} cap` : m.subtype.replace(/_/g, " ");
  }
  if (!instructions) throw new DraftError(`Claude didn't write a description${problem ? `: ${problem}` : ""}. Try with fewer or shorter documents.`);
  return { instructions, costUsd };
}
