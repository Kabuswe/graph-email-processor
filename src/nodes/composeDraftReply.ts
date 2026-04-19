/**
 * composeDraftReply — LLM-generated professional draft reply.
 * Only runs when replyDraftEnabled && priority is urgent/high && emailClass is original.
 */
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { reasoningModel } from "../models.js";

const DraftSchema = z.object({
  subject: z.string().describe("Reply subject line (usually 'Re: <original subject>')"),
  body: z.string().describe("Full reply body, professional and concise"),
  confidence: z.number().min(0).max(1).describe("Confidence this reply is appropriate without human review"),
  tone: z.enum(["formal", "professional", "friendly"]),
});

const structuredModel = reasoningModel.withStructuredOutput(DraftSchema, {
  method: "jsonSchema",
  strict: true,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const composeDraftReplyNode = async (state: any) => {
  const { parsedEmail, actionItems, priority, clientConfig } = state;
  const pe = parsedEmail ?? {};

  const senderName = pe.fromName ?? "there";
  const actionContext = Array.isArray(actionItems) && actionItems.length > 0
    ? `\nAction items to address:\n${(actionItems as Array<Record<string, unknown>>).map(a => `- ${a.description}`).join("\n")}`
    : "";

  const configContext = clientConfig?.senderName
    ? `\nSign the reply as: ${clientConfig.senderName}`
    : "";

  const draft = await structuredModel.invoke([
    new SystemMessage(
      "You are a professional email assistant. Draft a concise, appropriate reply to the email below.\n" +
      "Be professional but personable. Acknowledge the sender's message and address each action item.\n" +
      "Do not include placeholder text like [NAME] — use actual names when available." +
      configContext,
    ),
    new HumanMessage(
      `From: ${senderName} <${pe.fromEmail ?? ""}>\n` +
      `Subject: ${pe.subject ?? ""}\n` +
      `Priority: ${priority}\n` +
      `Body:\n${pe.bodyText?.slice(0, 1500) ?? ""}` +
      actionContext,
    ),
  ]);

  return {
    phase: "draft-reply",
    draftReply: `Subject: ${draft.subject}\n\n${draft.body}`,
    replyConfidence: draft.confidence,
  };
};
