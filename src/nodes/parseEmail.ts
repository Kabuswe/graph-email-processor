/**
 * parseEmail — parses raw email payload into structured fields.
 */
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import { fastModel } from "../models.js";

const EMAIL_CLASSES = ["original", "reply", "newsletter", "notification", "system"] as const;

const ParsedEmailSchema = z.object({
  subject: z.string(),
  fromName: z.string(),
  fromEmail: z.string(),
  toList: z.array(z.string()),
  bodyText: z.string().describe("Clean plain-text body, stripped of signatures/boilerplate"),
  hasAttachments: z.boolean(),
  threadId: z.string().describe("Email thread ID if this is part of a thread, or empty string if not"),
  emailClass: z.enum(EMAIL_CLASSES).describe("Classification of what kind of email this is"),
  isReply: z.boolean(),
  estimatedReadMinutes: z.number(),
});

const structuredModel = fastModel.withStructuredOutput(ParsedEmailSchema, {
  method: "jsonSchema",
  strict: true,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const parseEmailNode = async (state: any) => {
  // Accept either rawEmail (string) or emailPayload (structured object)
  let emailText: string;

  if (typeof state.rawEmail === "string" && state.rawEmail.trim()) {
    emailText = state.rawEmail as string;
  } else {
    const payload = state.emailPayload ?? {};
    emailText = [
      `From: ${payload.from ?? "unknown"}`,
      `To: ${Array.isArray(payload.to) ? payload.to.join(", ") : payload.to ?? ""}`,
      `Subject: ${payload.subject ?? ""}`,
      `Date: ${payload.date ?? ""}`,
      `Body:\n${payload.body ?? ""}`,
    ].join("\n");
  }

  const parsed = await structuredModel.invoke([
    new SystemMessage(
      "Parse this email into structured fields.\n" +
      "emailClass options: original=new message, reply=response to prior thread, newsletter=mass marketing, notification=automated system, system=server/error/receipt.\n" +
      "Strip out email signatures, unsubscribe footers, and HTML artifacts from bodyText.",
    ),
    new HumanMessage(emailText),
  ]);

  return {
    phase: "parse-email",
    parsedEmail: parsed,
    emailClass: parsed.emailClass,
  };
};
