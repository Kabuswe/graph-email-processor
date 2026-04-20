/**
 * tests/email.test.ts -- vitest integration tests for graph-email-processor.
 * Makes real LLM calls via OpenRouter -- requires OPENROUTER_API_KEY in .env.
 */
import "dotenv/config";
import { describe, test, expect } from "vitest";
import { graph } from "../src/graph.js";

describe("graph-email-processor", () => {
  test("classifies urgent client email and drafts reply", async () => {
    const result = await graph.invoke(
      {
        rawEmail: [
          "From: sarah.chen@enterprise-client.com",
          "To: support@company.com",
          "Subject: CRITICAL: Production system down - immediate assistance needed",
          "Date: Mon, 20 Apr 2026 09:15:00 -0500",
          "",
          "Hi Team,",
          "",
          "Our production environment has been completely down since 8am this morning.",
          "This is costing us approximately $50,000 per hour in lost revenue.",
          "",
          "I need someone on a call within the next 30 minutes.",
          "Please escalate this to your engineering team immediately.",
          "",
          "Sarah Chen",
          "VP of Technology, Enterprise Corp",
        ].join("\n"),
        replyDraftEnabled: true,
        clientId: "test",
      },
      { configurable: { thread_id: "test-email-1-" + Date.now() } },
    );
    expect(result.phase).toBe("route-connector");
    expect(result.priority).toBe("urgent");
    expect(Array.isArray(result.actionItems)).toBe(true);
    expect((result.actionItems as unknown[]).length).toBeGreaterThan(0);
    expect(typeof result.draftReply).toBe("string");
    expect((result.draftReply as string).length).toBeGreaterThan(50);
    expect(Array.isArray(result.actionsTaken)).toBe(true);
    expect((result.actionsTaken as string[]).some((a) => a.includes("urgent") || a.includes("label"))).toBe(true);
  }, 120000);

  test("classifies newsletter email as low priority without draft", async () => {
    const result = await graph.invoke(
      {
        rawEmail: [
          "From: newsletter@techdigest.io",
          "To: user@company.com",
          "Subject: Weekly Tech Digest -- AI Tools, Frameworks, and News",
          "",
          "Hi there,",
          "",
          "Here is your weekly tech digest with 5 curated articles about LLMs, developer tools, and industry news.",
          "",
          "Unsubscribe | Manage Preferences",
        ].join("\n"),
        replyDraftEnabled: false,
        clientId: "test",
      },
      { configurable: { thread_id: "test-email-2-" + Date.now() } },
    );
    expect(result.phase).toBe("route-connector");
    expect(["low", "archive"]).toContain(result.priority);
    expect(result.emailClass).toBe("newsletter");
    expect(result.draftReply ?? "").toBe("");
  }, 90000);

  test("classifies normal business email and extracts action items", async () => {
    const result = await graph.invoke(
      {
        rawEmail: [
          "From: john.smith@partner.com",
          "To: team@company.com",
          "Subject: Q2 roadmap review - meeting request",
          "",
          "Hi,",
          "",
          "Could we schedule a 30-minute call next week to review the Q2 roadmap?",
          "I would like your input on the new API integration we are planning.",
          "Please confirm availability by Thursday.",
          "",
          "Thanks,",
          "John",
        ].join("\n"),
        replyDraftEnabled: false,
        clientId: "test",
      },
      { configurable: { thread_id: "test-email-3-" + Date.now() } },
    );
    expect(result.phase).toBe("route-connector");
    expect(["normal", "high"]).toContain(result.priority);
    expect(Array.isArray(result.actionItems)).toBe(true);
    expect((result.actionItems as unknown[]).length).toBeGreaterThan(0);
  }, 120000);
});