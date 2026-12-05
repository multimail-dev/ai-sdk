import { z } from "zod";
import { assertAllowedUrl, multimailFetch, type MultimailFetchInit } from "./tls";

const DEFAULT_BASE_URL = "https://api.multimail.dev";

interface MultiMailOptions {
  /**
   * Override the API base URL (default: https://api.multimail.dev).
   * Must be https://; plain http:// is accepted only for localhost, 127.0.0.1 and [::1].
   */
  baseUrl?: string;
}

async function mmFetch(
  apiKey: string,
  baseUrl: string,
  path: string,
  options: MultimailFetchInit = {}
): Promise<unknown> {
  const res = await multimailFetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...options.headers,
    },
  });
  const body = await res.json();
  if (!res.ok) {
    const msg =
      typeof body === "object" && body !== null && "error" in body
        ? (body as { error: string }).error
        : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return body;
}

function makeTool<T extends z.ZodObject<z.ZodRawShape>>(
  description: string,
  parameters: T,
  execute: (args: z.infer<T>) => Promise<unknown>
) {
  return { description, parameters, execute };
}

/**
 * Creates a set of MultiMail tools compatible with the Vercel AI SDK.
 *
 * @param apiKey - Your MultiMail API key (mm_live_...)
 * @param options - Optional configuration
 * @returns An object containing all MultiMail tools
 *
 * @example
 * ```ts
 * import { createMultiMailTools } from '@multimail/ai-sdk';
 * import { generateText } from 'ai';
 * import { openai } from '@ai-sdk/openai';
 *
 * const tools = createMultiMailTools(process.env.MULTIMAIL_API_KEY!);
 * const { text } = await generateText({
 *   model: openai('gpt-4o'),
 *   tools,
 *   prompt: 'Check my inbox for new emails',
 * });
 * ```
 */
export function createMultiMailTools(
  apiKey: string,
  options?: MultiMailOptions
) {
  const baseUrl = (options?.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  assertAllowedUrl(baseUrl, "baseUrl");

  const api = (path: string, init?: MultimailFetchInit) =>
    mmFetch(apiKey, baseUrl, path, init);

  return {
    listMailboxes: makeTool(
      "List all mailboxes available on this MultiMail account. Call this first to discover mailbox IDs.",
      z.object({}),
      async () => api("/v1/mailboxes"),
    ),

    checkInbox: makeTool(
      "List emails in a mailbox. Supports filtering by direction and limit.",
      z.object({
        mailboxId: z.string().describe("The mailbox ID to check"),
        limit: z.number().int().min(1).max(100).optional().describe("Max emails to return (1-100, default 20)"),
        direction: z.enum(["inbound", "outbound"]).optional().describe("Filter by email direction"),
      }),
      async ({ mailboxId, limit, direction }) => {
        const qs = new URLSearchParams();
        if (limit) qs.set("limit", String(limit));
        if (direction) qs.set("direction", direction);
        const query = qs.toString();
        return api(`/v1/mailboxes/${mailboxId}/emails${query ? `?${query}` : ""}`);
      },
    ),

    readEmail: makeTool(
      "Read the full content of an email including markdown body, attachments metadata, and tags.",
      z.object({
        mailboxId: z.string().describe("The mailbox ID"),
        emailId: z.string().describe("The email ID to read"),
      }),
      async ({ mailboxId, emailId }) => api(`/v1/mailboxes/${mailboxId}/emails/${emailId}`),
    ),

    sendEmail: makeTool(
      "Send a new email. The body must be markdown. Subject to mailbox oversight mode (may require human approval).",
      z.object({
        mailboxId: z.string().describe("The mailbox ID to send from"),
        to: z.array(z.string()).describe("Recipient email addresses"),
        subject: z.string().describe("Email subject line"),
        markdown: z.string().describe("Email body in markdown format"),
        cc: z.array(z.string()).optional().describe("CC recipients"),
        bcc: z.array(z.string()).optional().describe("BCC recipients"),
      }),
      async ({ mailboxId, ...body }) =>
        api(`/v1/mailboxes/${mailboxId}/send`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
    ),

    replyEmail: makeTool(
      "Reply to an existing email. Automatically threads and sets recipients from the original message.",
      z.object({
        mailboxId: z.string().describe("The mailbox ID"),
        emailId: z.string().describe("The email ID to reply to"),
        markdown: z.string().describe("Reply body in markdown format"),
      }),
      async ({ mailboxId, emailId, ...body }) =>
        api(`/v1/mailboxes/${mailboxId}/reply/${emailId}`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
    ),

    searchContacts: makeTool(
      "Search contacts by name or email address.",
      z.object({
        q: z.string().optional().describe("Search query — matches against name and email"),
      }),
      async ({ q }) => {
        const qs = q ? `?q=${encodeURIComponent(q)}` : "";
        return api(`/v1/contacts${qs}`);
      },
    ),

    listPending: makeTool(
      "List emails awaiting human approval (oversight).",
      z.object({}),
      async () => api("/v1/oversight/pending"),
    ),

    decideEmail: makeTool(
      'Approve or reject a pending email. Action must be "approve" or "reject".',
      z.object({
        email_id: z.string().describe("The pending email ID"),
        action: z.enum(["approve", "reject"]).describe("Whether to approve or reject"),
        reason: z.string().optional().describe("Optional reason for the decision"),
      }),
      async (body) =>
        api("/v1/oversight/decide", { method: "POST", body: JSON.stringify(body) }),
    ),

    getThread: makeTool(
      "Get all emails in a conversation thread.",
      z.object({
        mailboxId: z.string().describe("The mailbox ID"),
        threadId: z.string().describe("The thread ID"),
      }),
      async ({ mailboxId, threadId }) =>
        api(`/v1/mailboxes/${mailboxId}/threads/${threadId}`),
    ),

    tagEmail: makeTool(
      "Add or update tags on an email. Tags are key-value pairs.",
      z.object({
        mailboxId: z.string().describe("The mailbox ID"),
        emailId: z.string().describe("The email ID to tag"),
        tags: z.record(z.string(), z.string()).describe("Key-value tag pairs"),
      }),
      async ({ mailboxId, emailId, tags }) =>
        api(`/v1/mailboxes/${mailboxId}/emails/${emailId}/tags`, {
          method: "PUT",
          body: JSON.stringify({ tags }),
        }),
    ),
  };
}

export type MultiMailTools = ReturnType<typeof createMultiMailTools>;
