/**
 * extractActionItems — LLM extraction of concrete action items from the email.
 */
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { fastModel } from "../models.js";

const ActionItemSchema = z.object({
  description: z.string().describe("Clear, actionable task description"),
  dueDate: z.string().describe("ISO date string if mentioned"),
  assignee: z.string().describe("Person responsible, if specified"),
  priority: z.enum(["high", "medium", "low"]),
});

const ExtractSchema = z.object({
  actionItems: z.array(ActionItemSchema),
  hasUrgentAction: z.boolean().describe("True if any action is time-critical"),
  emailSummary: z.string().describe("One sentence summary of what the email is about"),
});

const structuredModel = fastModel.withStructuredOutput(ExtractSchema, {
  method: "jsonSchema",
  strict: true,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const extractActionItemsNode = async (state: any) => {
  const { parsedEmail, priority } = state;
  const pe = parsedEmail ?? {};

  // Skip extraction for archived/newsletter emails
  if (priority === "archive") {
    return {
      phase: "extract-actions",
      actionItems: [],
      hasUrgentAction: false,
    };
  }

  const result = await structuredModel.invoke([
    new SystemMessage(
      "Extract concrete action items from this email.\n" +
      "An action item is something that requires a response, decision, or task completion.\n" +
      "Do not include vague mentions — only explicit requests or required follow-ups.\n" +
      "If there are no action items, return an empty array.",
    ),
    new HumanMessage(
      `Subject: ${pe.subject ?? ""}\nBody: ${pe.bodyText?.slice(0, 1200) ?? ""}`,
    ),
  ]);

  return {
    phase: "extract-actions",
    actionItems: result.actionItems,
    hasUrgentAction: result.hasUrgentAction,
  };
};
