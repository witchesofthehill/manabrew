import { MAX_CARD_SIZE } from "@/components/editor/deckBuilder.utils";

export function CardSizeSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (size: number) => void;
}) {
  return (
    <label className="touch:min-h-11 flex items-center gap-2 text-ui-label text-muted-foreground">
      Card size
      <input
        type="range"
        min={1}
        max={MAX_CARD_SIZE}
        step={1}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="min-h-8 w-20 cursor-pointer accent-primary touch:min-h-11"
      />
    </label>
  );
}
