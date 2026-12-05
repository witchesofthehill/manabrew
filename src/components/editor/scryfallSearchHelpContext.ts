import { createContext } from "react";

export const ScryfallSearchHelpContext = createContext<(() => void) | null>(null);
