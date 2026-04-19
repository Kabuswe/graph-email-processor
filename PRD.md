# graph-email-processor — Product Requirements Document

## Purpose
Single-purpose remote subgraph that processes an incoming email payload (from Gmail MCP or any mail connector). Parses sender, subject, body, and thread context; classifies priority using client-specific rules; extracts action items; optionally drafts a reply; and routes to `graph-connector-orchestrator` for any required follow-up actions. Called by `graph-daily-briefing` for inbox summarization and by the mail connector agent on new message events.

## Deployment
- Deployed on LangSmith Deployment as `emailProcessor`
- `langgraph.json`: `{ "graphs": { "emailProcessor": "./src/graph.ts:graph" } }`

## Pipeline
```
START → parseEmail → classifyPriority → extractActionItems → draftReply? → routeToConnector → END
```

### Node Responsibilities

**`parseEmail`**
- Extract: `sender`, `senderDomain`, `subject`, `bodyText` (strip HTML), `threadDepth`, `hasAttachments`, `receivedAt`
- Detect language; detect if this is a reply (thread), a newsletter, a notification, or an original message
- Output: `parsedEmail`, `emailClass: 'original' | 'reply' | 'newsletter' | 'notification' | 'system'`

**`classifyPriority`** (fastModel, structured output)
- Apply `clientConfig.priorityRules`: `{ alwaysPrioritize: string[], alwaysDeprioritize: string[], autoArchive: string[] }`
- Priority levels: `urgent | high | normal | low | archive`
- Signals: sender in `alwaysPrioritize` → `urgent`; newsletter → `low`; contains payment/deadline keywords → `high`
- Output: `priority`, `priorityReason`

**`extractActionItems`** (fastModel, structured output)
- Extract explicit action items: things the recipient needs to do
- Each item: `{ action: string, deadline?: string, assignee?: string, confidence: 0-1 }`
- Distinguish: items for the recipient vs. items mentioned that others will do
- Output: `actionItems[]`, `hasUrgentAction: boolean`

**`draftReply`** (reasoningModel, conditional)
- Only runs if `replyDraftEnabled === true` AND `priority >= 'high'` AND `emailClass === 'original'`
- Draft a contextually appropriate reply in the sender’s language
- Apply tone from `clientConfig.replyTone: 'formal' | 'professional' | 'casual'`
- Output: `draftReply: string`, `replyConfidence: number`

**`routeToConnector`**
- If `hasUrgentAction && clientConfig.slackAlertsEnabled`: call `graph-connector-orchestrator` with `connectorId: 'slack', action: 'post_message'`
- If `replyDraftEnabled && draftReply && clientConfig.autoReplyEnabled`: call `graph-connector-orchestrator` with `connectorId: 'gmail', action: 'send_email'`
- Otherwise: no-op (routing decisions logged to telemetry)
- Output: `routing: ConnectorRouting`, `actionsTaken: string[]`

## State Schema
```ts
{
  emailPayload: Record<string, any>; // raw from mail MCP
  clientId: string;
  clientConfig: ClientConfig;
  replyDraftEnabled: boolean;

  parsedEmail: object;
  emailClass: 'original' | 'reply' | 'newsletter' | 'notification' | 'system';
  priority: 'urgent' | 'high' | 'normal' | 'low' | 'archive';
  priorityReason: string;
  actionItems: ActionItem[];
  hasUrgentAction: boolean;
  draftReply?: string;
  replyConfidence?: number;
  routing: object;
  actionsTaken: string[];

  error?: string;
  phase: string;
}
```

## ClientConfig Fields Used
```ts
{
  priorityRules: {
    alwaysPrioritize: string[],   // sender emails/domains
    alwaysDeprioritize: string[], // newsletter domains
    autoArchive: string[]         // notification patterns
  };
  replyTone: 'formal' | 'professional' | 'casual';
  autoReplyEnabled: boolean;
  slackAlertsEnabled: boolean;
  slackChannelId?: string;
}
```

## Environment Variables
```
OPENROUTER_API_KEY=
CONNECTOR_ORCHESTRATOR_DEPLOYMENT_URL=
DYNAMODB_CLIENT_CONFIG_TABLE=kabatoshi-client-config
AWS_REGION=
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
LANGSMITH_API_KEY=
LANGSMITH_TRACING_V2=true
LANGSMITH_PROJECT=graph-email-processor
DATABASE_URL=
```

## Agent Instructions
1. `parseEmail` must handle both raw RFC 2822 format and pre-parsed JSON payloads from Gmail MCP
2. `classifyPriority` rules must be evaluated in order: explicit rules > keyword signals > default `normal`
3. `draftReply` node must be skipped (conditional edge from `extractActionItems`) when conditions not met — do not add delay
4. `routeToConnector` is a no-op orchestration node — it makes RemoteGraph calls but has no LLM involvement
5. Load `clientConfig` from DynamoDB at the start of `classifyPriority` — not from state input (prevents spoofing)
6. Add `src/stream.ts` for real-time streaming mode: yields events as each node completes (for SSE delivery to frontend)

## Acceptance Criteria
- Newsletter email correctly classified as `priority: 'low'`, zero action items
- Email from `alwaysPrioritize` sender classified as `priority: 'urgent'` regardless of content
- Payment deadline email generates action item with `deadline` field populated
- `replyDraftEnabled: false` never calls `draftReply` node (confirm via LangSmith trace)
- Slack alert sent for `hasUrgentAction: true` when `slackAlertsEnabled: true`
