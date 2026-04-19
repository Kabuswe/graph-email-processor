/**
 * classifyPriority — LLM-based email priority and urgency classification.
 */
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { fastModel } from "../models.js";

const PRIORITY_LEVELS = ["urgent", "high", "normal", "low", "archive"] as const;

const PrioritySchema = z.object({
  priority: z.enum(PRIORITY_LEVELS),
  priorityReason: z.string().describe("Brief reason for this priority level"),
  hasDeadline: z.boolean(),
  deadlineDate: z.string().describe("Detected deadline or due date in ISO format, or empty string if none"),
  requiresHumanReply: z.boolean(),
});

const structuredModel = fastModel.withStructuredOutput(PrioritySchema, {
  method: "jsonSchema",
  strict: true,
});

const PRIORITY_GUIDE = `
Priority classification guide:
- urgent: requires response within hours, deadline today, legal/financial/security issue, explicit urgency
- high: requires response within 1-2 days, meeting request, client issue, direct question from senior stakeholder
- normal: routine communication, informational, response within a week is fine
- low: newsletters you want to keep, FYI forwards, no action needed but worth reading
- archive: newsletters/notifications you don't need, promotional, automated system emails
`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const classifyPriorityNode = async (state: any) => {
  const { parsedEmail, emailClass } = state;

  // Auto-archive certain classes
  if (emailClass === "newsletter" || emailClass === "notification") {
    return {
      phase: "classify-priority",
      priority: "low" as const,
      priorityReason: `Auto-classified as low: ${emailClass}`,
    };
  }

  const pe = parsedEmail ?? {};
  const emailText = [
    `From: ${pe.fromName ?? ""} <${pe.fromEmail ?? ""}>`,
    `Subject: ${pe.subject ?? ""}`,
    `Body: ${pe.bodyText?.slice(0, 800) ?? ""}`,
    `Email class: ${emailClass}`,
  ].join("\n");

  const result = await structuredModel.invoke([
    new SystemMessage(PRIORITY_GUIDE),
    new HumanMessage(`Classify the priority of this email:\n\n${emailText}`),
  ]);

  return {
    phase: "classify-priority",
    priority: result.priority,
    priorityReason: result.priorityReason,
  };
};
