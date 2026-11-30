import { spawn } from "child_process";
import { type McpServer, type XrayCost } from "../types.js";

const TIMEOUT_MS = 30000; // a first `npx -y` has to download the package
const MAX_PAGES = 20;

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "meshora", version: "1.2.0" } },
};
const READY = { jsonrpc: "2.0", method: "notifications/initialized" };

interface Reply {
  id?: number;
  error?: { message?: string };
  result?: { tools?: unknown[]; nextCursor?: string };
}

/**
 * The conversation that lists a server's tools: initialize, then tools/list page by page.
 * Give it each reply; it returns what to send next, or null once every page is in.
 */
function lister() {
  const tools: unknown[] = [];
  let page = 1;
  const next = (reply: Reply): object[] | null => {
    if (reply.error) throw new Error(reply.error.message || "The server refused the request");
    if (reply.id === 1) return [READY, { jsonrpc: "2.0", id: 2, method: "tools/list" }];
    tools.push(...(reply.result?.tools ?? []));
    const cursor = reply.result?.nextCursor;
    if (!cursor || page >= MAX_PAGES) return null;
    page++;
    return [{ jsonrpc: "2.0", id: reply.id! + 1, method: "tools/list", params: { cursor } }];
  };
  return { tools, next };
}

function listStdio(server: McpServer, timeoutMs: number): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    if (!server.command) return reject(new Error("No command specified"));
    const proc = spawn(server.command, server.args ?? [], {
      cwd: server.cwd,
      env: { ...process.env, ...server.env },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const { tools, next } = lister();
    let buffer = "";
    let done = false;
    const finish = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      proc.kill();
      if (err) reject(err);
      else resolve(tools);
    };
    const timer = setTimeout(() => finish(new Error("Timeout")), timeoutMs);
    const send = (messages: object[]) => { for (const m of messages) proc.stdin.write(JSON.stringify(m) + "\n"); };

    proc.on("error", finish);
    proc.on("close", (code) => finish(new Error(`It stopped before listing its tools (exit code ${code})`)));
    proc.stdin.on("error", () => {}); // a server that exits early gives EPIPE; "close" reports it
    proc.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      for (let nl = buffer.indexOf("\n"); nl >= 0; nl = buffer.indexOf("\n")) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        let reply: Reply;
        try {
          reply = JSON.parse(line);
        } catch {
          continue; // a log line on stdout
        }
        if (typeof reply?.id !== "number") continue; // a notification from the server
        try {
          const more = next(reply);
          if (more) send(more);
          else finish();
        } catch (err) {
          finish(err as Error);
        }
      }
    });
    send([INIT]);
  });
}

/** The JSON-RPC reply to `id` from an HTTP response, which may be plain JSON or an event stream. */
async function readReply(res: Response, id: number): Promise<Reply> {
  if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) return (await res.json()) as Reply;
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    text += decoder.decode(value, { stream: !done });
    const events = text.split(/\r?\n\r?\n/);
    text = done ? "" : events.pop()!;
    for (const event of events) {
      const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      try {
        const reply = JSON.parse(data) as Reply;
        if (reply.id === id) {
          await reader.cancel().catch(() => {}); // the stream may stay open for server messages
          return reply;
        }
      } catch {
        // a comment or a keep-alive
      }
    }
    if (done) throw new Error("The server closed the stream without answering");
  }
}

async function listHttp(server: McpServer, timeoutMs: number): Promise<unknown[]> {
  if (!server.url) throw new Error("No URL specified");
  if (server.transport === "sse") throw new Error("Servers on the older SSE transport can't be measured yet");
  const signal = AbortSignal.timeout(timeoutMs);
  let session: string | null = null;

  const post = async (message: { id?: number }): Promise<Reply | null> => {
    const res = await fetch(server.url!, {
      method: "POST",
      signal,
      headers: {
        ...server.headers,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(session ? { "Mcp-Session-Id": session } : {}),
      },
      body: JSON.stringify(message),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    session = res.headers.get("mcp-session-id") ?? session;
    if (message.id === undefined) {
      await res.body?.cancel().catch(() => {}); // a notification has no reply
      return null;
    }
    return readReply(res, message.id);
  };

  const { tools, next } = lister();
  let queue: object[] | null = [INIT];
  while (queue) {
    let reply: Reply | null = null;
    for (const message of queue) reply = (await post(message)) ?? reply;
    queue = next(reply!);
  }
  return tools;
}

/**
 * What a server's tools add to every conversation: it's asked for its tool list, and the
 * size of that list is turned into tokens at four characters each. An estimate: the real
 * count depends on the model and on how the editor presents the tools.
 * The server must already have its ${VAR} values filled in.
 */
export async function measureCost(server: McpServer, timeoutMs = TIMEOUT_MS): Promise<XrayCost> {
  try {
    const tools = await (server.transport === "stdio" ? listStdio(server, timeoutMs) : listHttp(server, timeoutMs));
    return { tools: tools.length, tokens: Math.ceil(JSON.stringify(tools).length / 4) };
  } catch (err) {
    const e = err as Error;
    return { error: e.name === "TimeoutError" ? "Timeout" : e.message };
  }
}
