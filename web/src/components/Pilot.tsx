import type { AgentStatus } from "../agent";

/** La presencia de DailyPilot: respira cuando está atento, gira cuando trabaja y se apaga en pausa. */
export const Pilot = ({ mood, small }: { mood: AgentStatus["mood"]; small?: boolean }) => (
  <span className={`pilot pilot-${mood}${small ? " is-small" : ""}`} aria-hidden="true">
    <svg viewBox="0 0 24 24"><path d="M3 4l18 8-18 8 4-8z" fill="currentColor" /></svg>
  </span>
);
