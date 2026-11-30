import { useEffect, useState } from "react";
import {
  Command,
  Eye,
  FilePenLine,
  Layers,
  LibraryBig,
  ListPlus,
  MousePointer2,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DECK_EDITOR_WELCOME_EVENT } from "./deckEditorWelcome.actions";
const STEPS = [
  {
    title: "Add cards",
    description:
      "Select Add cards to open Browse cards. Search for a card and select Add on the result to put it in the main deck.",
    icon: Search,
    tips: [
      "Use Filters or enter a Scryfall query. For blue instants, try c:u t:instant.",
      "When Browse cards sits beside the deck, drag results directly to a deck section.",
      "Press / to open Browse cards. Press Option/Alt+S to toggle it.",
    ],
  },
  {
    title: "Filter and organize the deck",
    description:
      "Filter deck searches cards already in your deck. Use the view controls beside it to switch between List, Grid, and Stacks.",
    icon: Layers,
    tips: [
      "Use Group and Sort to arrange the cards. The command zone follows the selected view.",
      "Open Sideboard plans from the Sideboard header.",
    ],
  },
  {
    title: "Move or tag several cards",
    description:
      "Shift-click to select a range. Cmd/Ctrl-click to add or remove individual cards from the selection.",
    icon: MousePointer2,
    tips: [
      "Drag the selection to another section or onto a tag.",
      "Press M, S, or B to move the selection to Main deck, Sideboard, or Maybeboard, respectively.",
      "Press T to tag the selection. Use Manage card tags in Deck actions to edit the tags.",
    ],
  },
  {
    title: "Replace a card",
    description:
      "Open Card actions in List. In Grid or Stacks, right-click or press and hold the card. Choose Replace this card.",
    icon: MousePointer2,
    tips: [
      "Edit the suggested search query in Browse cards or use Filters.",
      "Select Replace on a result to swap one copy in its current section. Undo restores the original.",
      "Use Card actions to change a printing, change the foil finish, or set the deck cover.",
    ],
  },
  {
    title: "Preview a card",
    description:
      "Hover over a card in the deck or in Browse cards to see its image and details in Preview.",
    icon: Eye,
    tips: [
      "In Edit as text, Preview shows the card on the current line or the highlighted suggestion.",
      "Press Option/Alt+P to toggle Preview.",
    ],
  },
  {
    title: "Check which printings you own",
    description:
      "Hover over or focus a card's collection badge to compare the printing your deck needs with the copies you own.",
    icon: LibraryBig,
    tips: [
      "A solid border means you own the exact printing. A dashed border means you own a different printing.",
      "The count shows how many copies you own out of how many the deck needs.",
      "Choose View in My Collection to inspect your copies.",
    ],
  },
  {
    title: "Edit the current deck as text",
    description:
      "Open Deck actions, the three-dot menu, and choose Edit as text. Change the list, then select Review changes and Apply changes.",
    icon: FilePenLine,
    tips: [
      "Select a line warning to jump to it. Fix unrecognized lines before you can review.",
      "You can edit the command zone, main deck, sideboard, and maybeboard. An empty section clears that section when you apply.",
      "Unchanged cards keep their printings and finishes. Oathbreaker signature spell assignments stay with their cards.",
      "Apply changes updates the deck as one undoable edit. Select Save to keep it.",
    ],
  },
  {
    title: "Choose a card or printing in deck text",
    description:
      "Enter a quantity and at least three characters of a card name to see suggestions. Select a suggestion to complete the name.",
    icon: Sparkles,
    tips: [
      "Example of a foil printing: 4 Lightning Bolt (M11) 149 *F*",
      "Type a set code in parentheses to see sets with their symbols. Edit the collector number to see printings from that set.",
      "Check the highlighted printing in Preview or beside the suggestions in a list dialog.",
    ],
  },
  {
    title: "Find and replace deck text",
    description:
      "Press Cmd/Ctrl+F in Edit as text. Enter the text to find, then use Next or Previous to move through matches.",
    icon: Search,
    tips: [
      "Use Match case, Regex, or Whole word to change how the editor matches text.",
      "Enter replacement text and choose Replace or Replace all. This changes only the draft until you select Apply changes.",
    ],
  },
  {
    title: "Add a list to the current deck",
    description:
      "Choose Import list from Deck actions. Paste your list, then select Review addition and Confirm addition.",
    icon: ListPlus,
    tips: [
      "This adds to your deck instead of replacing the list.",
      "Unrecognized lines are skipped. Select a line warning before review to jump to that line.",
    ],
  },
  {
    title: "Import a list as a new deck",
    description:
      "From My decks, select Add deck, then Import from text. Paste your list, then select Review import and Confirm import.",
    icon: ListPlus,
    tips: ["Choose a format or leave it set to Auto-detect."],
  },
  {
    title: "Check and analyze the deck",
    description:
      "Open Deck checks beside the save status. Select Format legality, Engine support, Collection, or Budget to see what needs attention.",
    icon: ShieldCheck,
    tips: [
      "If Engine support flags cards, select it to filter the deck to those cards.",
      "Scroll past Maybeboard and Tokens to Deck analysis, or press Option/Alt+3.",
      "Select a bar in Mana to filter the deck by mana value. Open Bracket and Combos separately. Collection is last.",
    ],
  },
  {
    title: "Save or copy the deck",
    description:
      "Select Save or press Cmd/Ctrl+S. The status under the deck name shows whether you have unsaved changes.",
    icon: Save,
    tips: [
      "Use Local checkpoints in Deck actions to save or restore a working version.",
      "Use Copy deck list for plain text or Copy exact printings to include set codes, collector numbers, and foil markers.",
    ],
  },
  {
    title: "Find commands and shortcuts",
    description:
      "Open Command palette from Deck actions or press Cmd/Ctrl+Shift+P to search for an editor command.",
    icon: Command,
    tips: [
      "Try Collapse all deck sections or Expand all deck sections.",
      "Outside Edit as text, Cmd/Ctrl+F focuses Filter deck.",
      "Press ? to see keyboard shortcuts. Change them in Preferences.",
    ],
  },
];
export function DeckEditorWelcome({ readOnly }: { readOnly: boolean }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const current = STEPS[step];
  const Icon = current.icon;
  useEffect(() => {
    const openWelcome = () => {
      if (!readOnly) {
        setStep(0);
        setOpen(true);
      }
    };
    window.addEventListener(DECK_EDITOR_WELCOME_EVENT, openWelcome);
    return () => window.removeEventListener(DECK_EDITOR_WELCOME_EVENT, openWelcome);
  }, [readOnly]);
  function dismiss() {
    setOpen(false);
  }
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && dismiss()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <Icon className="h-5 w-5" />
          </div>
          <DialogTitle>{current.title}</DialogTitle>
          <DialogDescription>{current.description}</DialogDescription>
        </DialogHeader>
        <div className="rounded-lg border bg-muted/25 p-3">
          <ul className="space-y-2 text-ui-body text-foreground">
            {current.tips.map((tip) => (
              <li key={tip} className="flex gap-2">
                <span className="text-primary" aria-hidden="true">
                  •
                </span>
                <span className="font-mono text-ui-body leading-relaxed">{tip}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex gap-1.5" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
          {STEPS.map((item, index) => (
            <div
              key={item.title}
              className={
                index === step ? "h-1 flex-1 rounded bg-primary" : "h-1 flex-1 rounded bg-muted"
              }
            />
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={dismiss}>
            Close
          </Button>
          <Button
            variant="primary"
            onClick={() => (step === STEPS.length - 1 ? dismiss() : setStep(step + 1))}
          >
            {step === STEPS.length - 1 ? `Start building` : `Next`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
