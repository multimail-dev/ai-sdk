> [!NOTE]
> **Archived — Legacy MultiMail v1 Repository**
>
> Hosted MultiMail v1 has been sunset. Active development has moved to the open-source post-quantum MultiMail v2 and Layr0 stack under [`ghstparticle`](https://github.com/ghstparticle):
>
> - **[`ghstparticle/multimail`](https://github.com/ghstparticle/multimail)** — Post-quantum verifiable email for AI agents on Cloudflare Workers (`X-MM-Proof` v4 ML-DSA-65, Lean 4 verified).
> - **[`ghstparticle/layr0-core`](https://github.com/ghstparticle/layr0-core)** — Shared post-quantum agent identity, local key custody (`layr0 agent`), MCP server (`layr0_*` + `email_*`), and offline verifier (`curl -fsSL https://layr0.dev/install.sh | sh`).
> - **AI agent setup:** [https://layr0.dev/skill.md](https://layr0.dev/skill.md)

# @multimail/ai-sdk

MultiMail tools for the [Vercel AI SDK](https://sdk.vercel.ai). Give any AI agent the ability to send and read email through [MultiMail](https://multimail.dev).

## Installation

```bash
npm install @multimail/ai-sdk ai zod
```

Requires Node.js 24.7.0 or newer. The SDK talks to the MultiMail API over `node:https`, so it does not run on Edge or Cloudflare Workers runtimes.

## Quick Start

```typescript
import { generateText } from 'ai';
import { openai } from '@ai-sdk/openai';
import { createMultiMailTools } from '@multimail/ai-sdk';

const tools = createMultiMailTools(process.env.MULTIMAIL_API_KEY!);

const { text } = await generateText({
  model: openai('gpt-4o'),
  tools,
  maxSteps: 5,
  prompt: 'Check my inbox for unread emails and summarize them.',
});
```

### Streaming

```typescript
import { streamText } from 'ai';
import { anthropic } from '@ai-sdk/anthropic';
import { createMultiMailTools } from '@multimail/ai-sdk';

const tools = createMultiMailTools(process.env.MULTIMAIL_API_KEY!);

const result = streamText({
  model: anthropic('claude-sonnet-4-20250514'),
  tools,
  maxSteps: 5,
  prompt: 'Reply to the latest email from alice@example.com saying thanks.',
});

for await (const chunk of result.textStream) {
  process.stdout.write(chunk);
}
```

## Tools

| Tool | Description |
|------|-------------|
| `listMailboxes` | List all mailboxes on the account |
| `checkInbox` | List emails with filtering (status, sender, subject, direction, dates) |
| `readEmail` | Read full email content (markdown body, attachments, tags) |
| `sendEmail` | Send a new email with markdown body |
| `replyEmail` | Reply to an existing email (auto-threads) |
| `searchContacts` | Search contacts by name or email |
| `listPending` | List emails awaiting human approval |
| `decideEmail` | Approve or reject a pending email |
| `getThread` | Get all emails in a conversation thread |
| `tagEmail` | Add key-value tags to an email |

## Configuration

```typescript
const tools = createMultiMailTools('mm_live_...', {
  baseUrl: 'https://api-staging.multimail.dev', // optional: override API URL
});
```

`baseUrl` must use `https://`. Plain `http://` is accepted only for `localhost`, `127.0.0.1` and `[::1]` (local development and tests). Any other `http://` URL throws when `createMultiMailTools` is called.

## Transport Security

Every API call uses TLS 1.3 and offers a single key exchange: the hybrid post-quantum `X25519MLKEM768` group. A server that cannot negotiate it fails the handshake, and there is no fallback to classical X25519, P-256 or P-384. `api.multimail.dev` negotiates `X25519MLKEM768` today. Redirects are not followed, so your API key is never sent to another origin. The cryptography is Node's bundled OpenSSL (3.5 or newer, which ships ML-KEM).

## Oversight Modes

MultiMail enforces graduated trust through oversight modes. Depending on the mailbox configuration, outbound emails may require human approval before delivery. The `listPending` and `decideEmail` tools let agents participate in the approval workflow.

Learn more at [multimail.dev/docs](https://multimail.dev/docs).

## Compliance

MultiMail handles regulatory compliance at the infrastructure layer — no SDK-side code changes needed:

- **EU AI Act Article 50**: Every AI-sent email includes a cryptographically signed `ai_generated` disclosure in the `X-MultiMail-Identity` header
- **US State Laws**: Maine, New York, California, Illinois — AI disclosure built into email delivery
- **CAN-SPAM**: Unsubscribe headers and physical address footers on all outbound email
- **Formally Verified**: Lean 4 proofs of identity header tamper evidence

See [multimail.dev/use-cases/eu-ai-act-email-compliance](https://multimail.dev/use-cases/eu-ai-act-email-compliance) for details.

## License

MIT
