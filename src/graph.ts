/**
 * graph-email-processor
 *
 * Pipeline: parseEmail → classifyPriority → extractActionItems → [draftReply?] → routeToConnector
 *
 * Input:  EmailProcessorInput  (emailPayload, clientId, replyDraftEnabled)
 * Output: EmailProcessorOutput (priority, actionItems[], draftReply?, routing, actionsTaken[])
 *
 * draftReply node is conditional: only runs if replyDraftEnabled && priority >= 'high' && emailClass === 'original'
 *
 * TODO: implement nodes under src/nodes/ per PRD.md
 * TODO: implement src/stream.ts for SSE streaming mode
 */

import { StateGraph, START, END, MemorySaver, StateSchema, UntrackedValue } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import pg from 'pg';
import { z } from 'zod';

function lastValue<T>(schema: z.ZodType<T, any, any>): UntrackedValue<T> {
  return schema as unknown as UntrackedValue<T>;
}

const PRIORITY_LEVELS = ['urgent', 'high', 'normal', 'low', 'archive'] as const;
const EMAIL_CLASSES   = ['original', 'reply', 'newsletter', 'notification', 'system'] as const;

const EmailState = new StateSchema({
  emailPayload:      lastValue(z.record(z.any()).default(() => ({}))),
  clientId:          lastValue(z.string().default('')),
  clientConfig:      lastValue(z.any().optional()),
  replyDraftEnabled: lastValue(z.boolean().default(false)),
  parsedEmail:       lastValue(z.any().optional()),
  emailClass:        lastValue(z.enum(EMAIL_CLASSES).default('original')),
  priority:          lastValue(z.enum(PRIORITY_LEVELS).default('normal')),
  priorityReason:    lastValue(z.string().default('')),
  actionItems:       lastValue(z.array(z.any()).default(() => [])),
  hasUrgentAction:   lastValue(z.boolean().default(false)),
  draftReply:        lastValue(z.string().optional()),
  replyConfidence:   lastValue(z.number().optional()),
  routing:           lastValue(z.any().default(() => ({}))),
  actionsTaken:      lastValue(z.array(z.string()).default(() => [])),
  error:             lastValue(z.string().optional()),
  phase:             lastValue(z.string().default('')),
});

const standardRetry = { maxAttempts: 3, initialInterval: 1000, backoffFactor: 2 };

// TODO: implement real nodes
const parseEmailNode          = async (s: any) => ({ phase: 'parse-email', parsedEmail: {}, emailClass: 'original' as const });
const classifyPriorityNode    = async (s: any) => ({ phase: 'classify-priority', priority: 'normal' as const, priorityReason: '' });
const extractActionItemsNode  = async (s: any) => ({ phase: 'extract-actions', actionItems: [], hasUrgentAction: false });
const draftReplyNode          = async (s: any) => ({ phase: 'draft-reply', draftReply: '', replyConfidence: 0 });
const routeToConnectorNode    = async (s: any) => ({ phase: 'route-connector', routing: {}, actionsTaken: [] });

const shouldDraftReply = (s: any): string =>
  s.replyDraftEnabled && ['urgent', 'high'].includes(s.priority) && s.emailClass === 'original'
    ? 'draftReply'
    : 'routeToConnector';

function assembleGraph(checkpointer?: MemorySaver) {
  const builder = new StateGraph(EmailState)
    .addNode('parseEmail',         parseEmailNode,         { retryPolicy: standardRetry })
    .addNode('classifyPriority',   classifyPriorityNode,   { retryPolicy: standardRetry })
    .addNode('extractActionItems', extractActionItemsNode, { retryPolicy: standardRetry })
    .addNode('draftReply',         draftReplyNode,         { retryPolicy: standardRetry })
    .addNode('routeToConnector',   routeToConnectorNode)
    .addEdge(START, 'parseEmail')
    .addEdge('parseEmail', 'classifyPriority')
    .addEdge('classifyPriority', 'extractActionItems')
    .addConditionalEdges('extractActionItems', shouldDraftReply, ['draftReply', 'routeToConnector'])
    .addEdge('draftReply', 'routeToConnector')
    .addEdge('routeToConnector', END);

  return checkpointer ? builder.compile({ checkpointer }) : builder.compile();
}

export const graph: any = assembleGraph(new MemorySaver());

export async function buildGraph(): Promise<any> {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const checkpointer = new PostgresSaver(pool);
  await checkpointer.setup();
  return assembleGraph(checkpointer as unknown as MemorySaver);
}
