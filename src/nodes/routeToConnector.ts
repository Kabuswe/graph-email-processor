/**
 * routeToConnector — determines routing action based on priority and email class.
 * Does not make LLM calls — pure rule-based routing.
 */

type RoutingAction = {
  connector: string;
  action: string;
  payload: Record<string, unknown>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const routeToConnectorNode = async (state: any) => {
  const { priority, emailClass, actionItems, draftReply, hasUrgentAction, parsedEmail } = state;
  const pe = parsedEmail ?? {};

  const actionsTaken: string[] = [];
  const routing: RoutingAction[] = [];

  // Archive low/newsletter emails
  if (priority === "archive" || emailClass === "newsletter") {
    routing.push({ connector: "email", action: "archive", payload: { threadId: pe.threadId } });
    actionsTaken.push("archived");
    return { phase: "route-connector", routing, actionsTaken };
  }

  // Label by priority
  routing.push({
    connector: "email",
    action: "label",
    payload: { threadId: pe.threadId, label: `priority/${priority}` },
  });
  actionsTaken.push(`labeled:${priority}`);

  // Create tasks for action items
  if (Array.isArray(actionItems) && actionItems.length > 0) {
    routing.push({
      connector: "tasks",
      action: "create_tasks",
      payload: {
        tasks: (actionItems as Array<Record<string, unknown>>).map(a => ({
          title: a.description,
          dueDate: a.dueDate,
          priority: a.priority,
        })),
      },
    });
    actionsTaken.push(`tasks_created:${(actionItems as unknown[]).length}`);
  }

  // If draft reply was composed, attach it to routing
  if (draftReply) {
    routing.push({
      connector: "email",
      action: "save_draft",
      payload: { threadId: pe.threadId, draft: draftReply },
    });
    actionsTaken.push("draft_saved");
  }

  // Escalate urgent items
  if (hasUrgentAction || priority === "urgent") {
    routing.push({
      connector: "notifications",
      action: "send_alert",
      payload: { message: `Urgent email: ${pe.subject}`, channel: "slack" },
    });
    actionsTaken.push("urgent_alert_sent");
  }

  return {
    phase: "route-connector",
    routing,
    actionsTaken,
  };
};
