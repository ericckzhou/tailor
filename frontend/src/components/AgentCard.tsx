import { api } from "../api/endpoints";
import { PairingCard } from "./ExtensionCard";

/** Connect an agent such as Hermes: a token that reaches only the calls it needs, or cut it off. */
export function AgentCard() {
  return (
    <PairingCard
      id="agent-title"
      title="Agent"
      load={api.agent}
      pair={api.pairAgent}
      unpair={api.unpairAgent}
      connectLabel="Connect agent"
      pasteHint="Give it to the agent now. It isn't kept anywhere you can see it again."
      renewHint="A new token stops the old one working, so the agent needs the new one."
    >
      <p className="hint">
        An agent such as Hermes can use this token to queue jobs, read their prep, and stage applications. It can't
        approve, confirm or record a submission, remove a job, change your profile or answers, or connect anything. You
        do those here.
      </p>
      <p className="hint">
        This stops mistakes, not a program set on misusing your computer: anything running as you can still act as this
        app.
      </p>
    </PairingCard>
  );
}
