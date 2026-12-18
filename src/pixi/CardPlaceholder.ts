import { Container, Graphics, Text, TextStyle, type DestroyOptions } from "pixi.js";
import type { CardDto } from "@/protocol/game";
import type { DeckCard } from "@/protocol/deck";
import type { Theme } from "@/hooks/useTheme";
import { CARD_RADIUS } from "@/components/game/game.constants";
import { cardTypeLine } from "@/components/game/cardPresentation";
import { peekCard, useScryfallStore } from "@/stores/useScryfallStore";
import { readableTextColor } from "@/themes/gameTheme";
import { UI_FONT_FAMILY } from "@/themes/typography";
import { hexToNum, mixNum } from "./colorUtils";

const TEXT_RESOLUTION = 3;
const PAD = 5;
const TITLE_H = 11;
const TYPE_H = 9;
const ORACLE_LINE_HEIGHT = 6.5;

export interface CardPlaceholderSpec {
  card: CardDto;
  deckCard?: DeckCard;
  faceIndex: 0 | 1;
  width: number;
  height: number;
  hidden: boolean;
  theme: Theme;
}

function resolveOracleText(
  card: CardDto,
  deckCard: DeckCard | undefined,
  faceIndex: 0 | 1,
): string {
  if (faceIndex === 1 && deckCard?.backFace?.oracleText) return deckCard.backFace.oracleText;
  if (card.text) return card.text;
  if (deckCard?.text) return deckCard.text;
  const identity = deckCard?.identity ?? card.identity;
  const info = peekCard(useScryfallStore.getState().cards, {
    name: identity.name,
    setCode: identity.setCode || undefined,
    cardNumber: identity.cardNumber || undefined,
  });
  if (!info) return "";
  const face = info.card_faces?.[faceIndex];
  return face?.oracle_text ?? info.oracle_text ?? "";
}

function truncateLine(text: Text, value: string, maxWidth: number): void {
  text.text = value;
  if (maxWidth <= 0 || text.width <= maxWidth) return;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    text.text = `${value.slice(0, mid).trimEnd()}…`;
    if (text.width <= maxWidth) low = mid;
    else high = mid - 1;
  }
  text.text = low > 0 ? `${value.slice(0, low).trimEnd()}…` : "";
}

function truncateWrapped(text: Text, value: string, maxHeight: number): void {
  text.text = value;
  if (maxHeight <= 0 || text.height <= maxHeight) return;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    text.text = `${value.slice(0, mid).trimEnd()}…`;
    if (text.height <= maxHeight) low = mid;
    else high = mid - 1;
  }
  text.text = low > 0 ? `${value.slice(0, low).trimEnd()}…` : "";
}

export class CardPlaceholder extends Container {
  private readonly bg = new Graphics();
  private readonly titleStyle: TextStyle;
  private readonly manaStyle: TextStyle;
  private readonly typeStyle: TextStyle;
  private readonly oracleStyle: TextStyle;
  private readonly ptStyle: TextStyle;
  private readonly titleText: Text;
  private readonly manaText: Text;
  private readonly typeText: Text;
  private readonly oracleText: Text;
  private readonly ptText: Text;
  private lastKey = "";

  constructor(theme: Theme) {
    super();
    this.eventMode = "none";
    const ink = readableTextColor(
      theme.gameTheme.cardPlaceholder.fill,
      theme.gameTheme.canvas.shadow,
      theme.gameTheme.textOnTinted,
    );
    this.titleStyle = new TextStyle({
      fontFamily: UI_FONT_FAMILY,
      fontSize: 6.2,
      fontWeight: "700",
      fill: ink,
    });
    this.manaStyle = new TextStyle({
      fontFamily: UI_FONT_FAMILY,
      fontSize: 5.4,
      fontWeight: "700",
      fill: ink,
    });
    this.typeStyle = new TextStyle({
      fontFamily: UI_FONT_FAMILY,
      fontSize: 5,
      fontWeight: "600",
      fill: ink,
    });
    this.oracleStyle = new TextStyle({
      fontFamily: UI_FONT_FAMILY,
      fontSize: 5.2,
      fontWeight: "400",
      fill: ink,
      wordWrap: true,
      wordWrapWidth: 80,
      breakWords: true,
      lineHeight: ORACLE_LINE_HEIGHT,
    });
    this.ptStyle = new TextStyle({
      fontFamily: UI_FONT_FAMILY,
      fontSize: 6,
      fontWeight: "700",
      fill: ink,
    });

    this.titleText = new Text({ text: "", style: this.titleStyle });
    this.titleText.resolution = TEXT_RESOLUTION;
    this.titleText.anchor.set(0, 0.5);

    this.manaText = new Text({ text: "", style: this.manaStyle });
    this.manaText.resolution = TEXT_RESOLUTION;
    this.manaText.anchor.set(1, 0.5);

    this.typeText = new Text({ text: "", style: this.typeStyle });
    this.typeText.resolution = TEXT_RESOLUTION;
    this.typeText.anchor.set(0, 0.5);

    this.oracleText = new Text({ text: "", style: this.oracleStyle });
    this.oracleText.resolution = TEXT_RESOLUTION;

    this.ptText = new Text({ text: "", style: this.ptStyle });
    this.ptText.resolution = TEXT_RESOLUTION;
    this.ptText.anchor.set(0.5, 0.5);

    this.addChild(
      this.bg,
      this.titleText,
      this.manaText,
      this.typeText,
      this.oracleText,
      this.ptText,
    );
  }

  sync(spec: CardPlaceholderSpec): void {
    const { card, deckCard, faceIndex, width: cw, height: ch, hidden, theme } = spec;
    const fillHex = theme.gameTheme.cardPlaceholder.fill;
    const strokeHex = theme.gameTheme.cardPlaceholder.stroke;
    const backFace = faceIndex === 1 ? deckCard?.backFace : undefined;
    const name = hidden ? "" : (backFace?.name ?? card.identity.name);
    const manaCost = hidden
      ? ""
      : (backFace?.manaCost ?? card.manaCost ?? deckCard?.manaCost ?? "");
    const typeLine = hidden ? "" : (backFace?.typeLine ?? cardTypeLine(card));
    const oracle = hidden ? "" : resolveOracleText(card, deckCard, faceIndex).trim();
    const power = backFace ? backFace.power : card.power;
    const toughness = backFace ? backFace.toughness : card.toughness;
    const pt = !hidden && power != null && toughness != null ? `${power}/${toughness}` : "";

    const key = `${cw}|${ch}|${hidden ? 1 : 0}|${fillHex}|${strokeHex}|${name}|${manaCost}|${typeLine}|${oracle}|${pt}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    const fill = hexToNum(fillHex);
    const stroke = hexToNum(strokeHex);
    const panel = mixNum(fill, stroke, 0.16);
    const bar = mixNum(fill, stroke, 0.28);
    const mutedBar = mixNum(panel, stroke, 0.24);
    const ink = readableTextColor(
      fillHex,
      theme.gameTheme.canvas.shadow,
      theme.gameTheme.textOnTinted,
    );
    this.titleStyle.fill = ink;
    this.manaStyle.fill = ink;
    this.typeStyle.fill = ink;
    this.oracleStyle.fill = ink;
    this.ptStyle.fill = ink;

    const innerW = Math.max(12, cw - PAD * 2);
    const artTop = PAD + TITLE_H + 2.5;
    const artFrac = cw > ch ? 0.2 : cw === ch ? 0.28 : 0.27;
    const artH = Math.max(14, Math.round(ch * artFrac));
    const typeTop = artTop + artH + 2.5;
    const oracleTop = typeTop + TYPE_H + 2.5;
    const oracleH = Math.max(0, ch - PAD - oracleTop);

    this.bg.clear();
    this.bg.roundRect(0, 0, cw, ch, CARD_RADIUS).fill({ color: fill });
    this.bg.roundRect(PAD, PAD, innerW, TITLE_H, 2.5).fill({ color: bar });
    this.bg.roundRect(PAD, artTop, innerW, artH, 2.5).fill({ color: panel });
    this.bg.roundRect(PAD, typeTop, innerW, TYPE_H, 2).fill({ color: bar });
    if (oracleH >= 10) {
      this.bg.roundRect(PAD, oracleTop, innerW, oracleH, 2.5).fill({ color: panel });
    }

    if (hidden) {
      this.titleText.visible = false;
      this.manaText.visible = false;
      this.typeText.visible = false;
      this.oracleText.visible = false;
      this.ptText.visible = false;
      if (oracleH >= 18) {
        this.bg.roundRect(PAD + 3, oracleTop + 4, innerW - 6, 3.5, 1.5).fill({ color: mutedBar });
        this.bg
          .roundRect(PAD + 3, oracleTop + 11, Math.max(8, (innerW - 6) * 0.72), 3.5, 1.5)
          .fill({ color: mutedBar });
      }
      this.bg.roundRect(0, 0, cw, ch, CARD_RADIUS).stroke({ color: stroke, width: 1 });
      return;
    }

    let manaWidth = 0;
    if (manaCost) {
      this.manaText.text = manaCost;
      if (this.manaText.width <= innerW * 0.44) {
        this.manaText.visible = true;
        this.manaText.position.set(PAD + innerW - 3, PAD + TITLE_H / 2);
        manaWidth = this.manaText.width + 4;
      } else {
        this.manaText.visible = false;
      }
    } else {
      this.manaText.visible = false;
    }

    this.titleText.visible = !!name;
    if (name) {
      truncateLine(this.titleText, name, Math.max(8, innerW - 6 - manaWidth));
      this.titleText.position.set(PAD + 3, PAD + TITLE_H / 2);
    }

    this.typeText.visible = !!typeLine;
    if (typeLine) {
      truncateLine(this.typeText, typeLine, Math.max(8, innerW - 6));
      this.typeText.position.set(PAD + 3, typeTop + TYPE_H / 2);
    }

    const ptH = 10;
    let ptW = 0;
    if (pt) {
      this.ptText.text = pt;
      this.ptText.visible = true;
      ptW = Math.max(18, Math.ceil(this.ptText.width) + 6);
      const ptX = cw - PAD - ptW;
      const ptY = ch - PAD - ptH;
      this.bg
        .roundRect(ptX, ptY, ptW, ptH, 3)
        .fill({ color: bar })
        .stroke({ color: stroke, width: 0.75 });
      this.ptText.position.set(ptX + ptW / 2, ptY + ptH / 2);
    } else {
      this.ptText.visible = false;
    }

    const oracleAvailH = oracleH - (pt ? ptH + 2 : 4);
    if (oracle && oracleAvailH >= ORACLE_LINE_HEIGHT) {
      this.oracleStyle.wordWrapWidth = Math.max(8, innerW - 6);
      truncateWrapped(this.oracleText, oracle, oracleAvailH);
      this.oracleText.visible = this.oracleText.text.length > 0;
      this.oracleText.position.set(PAD + 3, oracleTop + 2.5);
    } else {
      this.oracleText.visible = false;
      if (oracleH >= 18) {
        this.bg.roundRect(PAD + 3, oracleTop + 4, innerW - 6, 3.5, 1.5).fill({ color: mutedBar });
        this.bg
          .roundRect(PAD + 3, oracleTop + 11, Math.max(8, (innerW - 6) * 0.7), 3.5, 1.5)
          .fill({ color: mutedBar });
      }
    }

    this.bg.roundRect(0, 0, cw, ch, CARD_RADIUS).stroke({ color: stroke, width: 1 });
  }

  override destroy(options?: DestroyOptions): void {
    super.destroy(options);
    this.titleStyle.destroy();
    this.manaStyle.destroy();
    this.typeStyle.destroy();
    this.oracleStyle.destroy();
    this.ptStyle.destroy();
  }
}
