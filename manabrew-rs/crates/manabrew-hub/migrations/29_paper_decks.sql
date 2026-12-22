CREATE UNIQUE INDEX idx_decks_account_id ON decks(account_id, id);

CREATE TABLE paper_decks (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    deck_id TEXT NOT NULL,
    PRIMARY KEY (account_id, deck_id),
    FOREIGN KEY (account_id, deck_id) REFERENCES decks(account_id, id) ON DELETE CASCADE
);

CREATE TABLE paper_deck_cards (
    account_id TEXT NOT NULL,
    deck_id TEXT NOT NULL,
    card_key TEXT NOT NULL,
    zone TEXT NOT NULL CHECK (zone IN ('main', 'sideboard', 'commander', 'companion')),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (account_id, deck_id, card_key, zone),
    FOREIGN KEY (account_id, deck_id) REFERENCES paper_decks(account_id, deck_id) ON DELETE CASCADE,
    FOREIGN KEY (account_id, card_key) REFERENCES card_collection(account_id, card_key)
        DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX idx_paper_deck_cards_inventory ON paper_deck_cards(account_id, card_key, deck_id, zone);

CREATE TRIGGER release_unavailable_paper_deck
AFTER UPDATE OF deleted_at, account_id ON decks
WHEN NEW.deleted_at IS NOT NULL OR NEW.account_id IS NOT OLD.account_id
BEGIN
    UPDATE card_collection_versions SET version = version + 1
    WHERE account_id IN (SELECT account_id FROM paper_decks WHERE deck_id = OLD.id);
    DELETE FROM paper_decks WHERE deck_id = OLD.id;
END;

CREATE TRIGGER release_deleted_paper_deck
BEFORE DELETE ON decks
BEGIN
    UPDATE card_collection_versions SET version = version + 1
    WHERE account_id IN (SELECT account_id FROM paper_decks WHERE deck_id = OLD.id);
END;
