import type { PromptActionSpec } from "@/components/game/game.types";
import type { DeckCard } from "@/protocol/deck";
import type { CardDto, PlayerDto, StepKind } from "@/protocol/game";
import type { ClientGameView } from "@/stores/gameStore.types";
import type { Prompt, PromptOutput } from "@/protocol";
import type { TargetRef } from "@/protocol/prompts/common";
import type { ScreenBounds, ScreenPos } from "@/pixi/types";

export interface DamageOrderPromptSpec {
  attackerName: string;
  blockerCards: CardDto[];
  order: string[];
  onToggle: (cardId: string) => void;
  onUndo: () => void;
  onAuto: () => void;
  onConfirm: () => void;
}

export interface GameOverPromptSpec {
  spectator?: boolean;
  winnerId: string | null | undefined;
  me: PlayerDto;
  opponents: PlayerDto[];
  turn: number;
  engineCrash: string | null;
  statusMessage: string | null;
  playerStatuses: Readonly<Record<string, string>>;
  rematchRequests: readonly string[];
  ready: boolean;
  busy: boolean;
  onPlayAgain: (() => void) | null;
  onChangeDeck: (() => void) | null;
  onReview: (() => void) | null;
  onHome: () => void;
}

export interface PromptLayerCallbacks {
  onReferenceChange?: (target: TargetRef | null) => void;
  getReferenceAnchor?: (target: TargetRef) => ScreenPos | null;
  onRenderRequested?: () => void;
  onLongPressCard?: (card: CardDto, bounds: ScreenBounds) => void;
  isAutopassHeld?: () => boolean;
}

export interface TurnHandoffSpec {
  turn: number;
  round: number;
  playerId: string;
  step: StepKind;
  color: string;
  label: string;
  avatarUrl: string | null;
}

export interface PromptOverlaySpec {
  currentPrompt: Prompt | null;
  localPlayerId: string;
  gameView: ClientGameView;
  playerAvatars?: Readonly<Record<string, string | null>>;
  turnColor: string;
  turnHandoff: TurnHandoffSpec | null;
  sourceDeckCard?: DeckCard;
  action: PromptActionSpec;
  damageOrder: DamageOrderPromptSpec | null;
  gameOver: GameOverPromptSpec | null;
  modalHidden: boolean;
  respond: (output: PromptOutput["output"]) => void;
  onHideModal: () => void;
  onShowModal: () => void;
  onOpenPhaseStopsHelp: () => void;
}
