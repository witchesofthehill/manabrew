import type { Prompt, RevealCardsInput } from "@/protocol";
import type { PromptResolver } from "./promptHandlers";

const AI_CANT_PLAY_PREFIX = "AI can't play these cards";

function isAiCantPlayCardsReveal(prompt: Prompt): prompt is Prompt & {
  input: RevealCardsInput;
} {
  return (
    prompt.input.type === "revealCards" &&
    prompt.input.presentation.title.startsWith(AI_CANT_PLAY_PREFIX)
  );
}

export const ackReveal: PromptResolver<"revealCards"> = (prompt, ctx) => {
  if (isAiCantPlayCardsReveal(prompt)) {
    return {
      kind: "auto",
      respond: { type: "revealCardsAcknowledged" },
      reason: "AI deck warning suppressed",
    };
  }
  if (ctx.prefs.show.revealCards !== false) return { kind: "force-show" };
  return {
    kind: "auto",
    respond: { type: "revealCardsAcknowledged" },
    reason: `RevealCards toggled off; auto-ack`,
  };
};

export const ackDiceRolled: PromptResolver<"diceRolled"> = (_prompt, ctx) => {
  if (ctx.prefs.show.diceRolled !== false) return { kind: "force-show" };
  return {
    kind: "auto",
    respond: { type: "diceRolledAcknowledged" },
    reason: `DiceRolled toggled off; auto-ack`,
  };
};
