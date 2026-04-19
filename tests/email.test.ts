/**
 * tests/email.test.ts — integration test for graph-email-processor
 */
import "dotenv/config";
import { graph } from "../src/graph.js";

const TEST_CASES = [
  {
    name: "urgent client email",
    input: {
      rawEmail: `From: sarah.chen@enterprise-client.com
To: support@company.com
Subject: CRITICAL: Production system down - immediate assistance needed
Date: Mon, 10 Jun 2024 09:15:00 -0500

Hi Team,

Our production environment has been completely down since 8am this morning.
This is costing us approximately $50,000 per hour in lost revenue.

I need someone on a call within the next 30 minutes.
Please escalate this to your engineering team immediately.

Sarah Chen
VP of Technology, Enterprise Corp`,
      replyDraftEnabled: true,
    },
    validate: (r: Record<string, unknown>) =>
      r.priority === "urgent" &&
      Array.isArray(r.actionItems) && (r.actionItems as unknown[]).length > 0 &&
      typeof r.draftReply === "string" && (r.draftReply as string).length > 0,
  },
  {
    name: "newsletter email",
    input: {
      rawEmail: `From: newsletter@techdigest.io
To: user@company.com
Subject: Weekly Tech Digest — AI Tools, Frameworks, and News

Hi there,

Here's your weekly tech digest...

[5 articles about LLMs, developer tools, and industry news]

Unsubscribe | Manage Preferences`,
      replyDraftEnabled: false,
    },
    validate: (r: Record<string, unknown>) =>
      (r.priority === "low" || r.priority === "archive") &&
      r.emailClass === "newsletter",
  },
];

async function runTest(tc: (typeof TEST_CASES)[0]) {
  const config = { configurable: { thread_id: `test-${Date.now()}` } };
  const result = await graph.invoke(tc.input, config);

  const valid = tc.validate(result as Record<string, unknown>);
  const icon = valid ? "✅" : "⚠️";
  console.log(
    `${icon} [${tc.name}] priority=${result.priority} class=${result.emailClass} ` +
    `hasReply=${!!result.draftReply} actions=${(result.actionItems as unknown[])?.length ?? 0}`,
  );
  if (!valid) {
    console.log(`   result:`, JSON.stringify(result, null, 2).slice(0, 500));
  }
  return valid;
}

async function main() {
  console.log("\n=== graph-email-processor integration tests ===\n");
  const results = await Promise.all(TEST_CASES.map(runTest));
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  if (passed < results.length) process.exit(1);
}

main().catch(err => { console.error(err); process.exit(1); });
