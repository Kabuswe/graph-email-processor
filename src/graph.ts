/**
 * graph-email-processor
 *
 * Pipeline: parseEmail â†’ classifyPriority â†’ extractActionItems â†’ [draftReply?] â†’ routeToConnector
 *
 * Input:  EmailProcessorInput  (emailPayload, clientId, replyDraftEnabled)
 * Output: EmailProcessorOutput (priority, actionItems[], draftReply?, routing, actionsTaken[])
 *
 * draftReply node is conditional: only runs if replyDraftEnabled && priority >= 'high' && emailClass === 'original'
 *
 * Implementation tracked in GitHub issues -- see repo Issues tab.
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
  rawEmail:          lastValue(z.string().default('')),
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

import { parseEmailNode }         from './nodes/parseEmail.js';
import { classifyPriorityNode }   from './nodes/classifyPriority.js';
import { extractActionItemsNode } from './nodes/extractActionItems.js';
import { composeDraftReplyNode }  from './nodes/composeDraftReply.js';
import { routeToConnectorNode }   from './nodes/routeToConnector.js';

const shouldDraftReply = (s: any): string =>
  s.replyDraftEnabled && ['urgent', 'high'].includes(s.priority) && s.emailClass === 'original'
    ? 'composeDraftReply'
    : 'routeToConnector';

function assembleGraph(checkpointer?: MemorySaver) {
  const builder = new StateGraph(EmailState)
    .addNode('parseEmail',         parseEmailNode,         { retryPolicy: standardRetry })
    .addNode('classifyPriority',   classifyPriorityNode,   { retryPolicy: standardRetry })
    .addNode('extractActionItems', extractActionItemsNode, { retryPolicy: standardRetry })
    .addNode('composeDraftReply',  composeDraftReplyNode,  { retryPolicy: standardRetry })
    .addNode('routeToConnector',   routeToConnectorNode)
    .addEdge(START, 'parseEmail')
    .addEdge('parseEmail', 'classifyPriority')
    .addEdge('classifyPriority', 'extractActionItems')
    .addConditionalEdges('extractActionItems', shouldDraftReply, ['composeDraftReply', 'routeToConnector'])
    .addEdge('composeDraftReply', 'routeToConnector')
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
