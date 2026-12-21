use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use manabrew_hub::dto::{
    AccountDeckDetail, AccountDeckSummary, AccountExport, AccountExportDeck, AccountExportFavorite,
    AccountExportIdentity, AccountExportProfile, AccountExportPublication, AccountExportSession,
    AdminTopDeckSnapshotEntry, AssetKind, AssetQuota, AssetState, AuthAccount, AuthIdentity,
    CardCollection, CardCollectionEntry, ChatReportRequest, DeckHubEntryDetail,
    DeckHubEntrySummary, DeckHubFacet, DeckHubFacets, DeckHubTag, DeckVersionDetail,
    DeckVersionSummary, FavoriteResponse, PaperAssignment, PaperChange, PaperZone, TopDeckBucket,
    TopDeckSnapshot, TopDeckSnapshotEntry,
};

use manabrew_protocol::deck_dto::{deck_fingerprint, Deck, DeckCard, DeckFormat};
use rusqlite::{params, Connection, OptionalExtension, Result as SqlResult, Row, Transaction};
use sha2::{Digest, Sha256};

use crate::preset_decks::PresetDeck;

pub struct ChatReportRow<'a> {
    pub id: &'a str,
    pub created_at: &'a str,
    pub reporter_account_id: Option<&'a str>,
    pub request_ip: &'a str,
    pub reported_ip: Option<&'a str>,
    pub transcript: &'a str,
}

pub struct DeckHubListParams {
    pub search: Option<String>,
    pub source_kind: Option<String>,
    pub formats: Vec<String>,
    pub colors: Option<String>,
    pub color_match: DeckHubColorMatch,
    pub tags: Vec<String>,
    pub tag_match: DeckHubTagMatch,
    pub commander: Option<String>,
    pub card: Option<String>,
    pub favorites_only: bool,
    pub owned_only: bool,
    pub sort: DeckHubSortOrder,
    pub page: u32,
    pub page_size: u32,
    pub viewer_account_id: Option<String>,
    pub engines: Option<Vec<String>>,
}

#[derive(Clone, Copy)]
pub enum DeckHubSortOrder {
    CommunityFirst,
    Newest,
    Name,
    Favorites,
}

#[derive(Clone, Copy)]
pub enum DeckHubColorMatch {
    Exact,
    Includes,
}

#[derive(Clone, Copy)]
pub enum DeckHubTagMatch {
    Any,
    All,
}

pub struct AssetRow {
    pub id: String,
    pub kind: AssetKind,
    pub byte_size: u64,
    pub state: AssetState,
    pub created_at: String,
}

pub enum CreateDeckOutcome {
    Created(Box<AccountDeckDetail>),
    UnknownPlaymatAsset,
}

pub struct AssetReservation<'a> {
    pub account_id: &'a str,
    pub asset_id: &'a str,
    pub kind: AssetKind,
    pub byte_size: u64,
    pub default_quota_bytes: u64,
    pub expires_at: &'a str,
    pub now: &'a str,
}

pub struct PendingAsset {
    pub id: String,
    pub account_id: String,
    pub kind: AssetKind,
    pub expires_at: String,
}

pub enum ReserveAssetOutcome {
    Reserved,
    QuotaExceeded { used_bytes: u64, quota_bytes: u64 },
}

#[derive(Debug, PartialEq, Eq)]
pub enum ReplaceSnapshotOutcome {
    Replaced,
    BucketNotFound,
    EntryUnavailable,
}

#[derive(Debug, PartialEq, Eq)]
pub enum RecordDeckPlayOutcome {
    Recorded,
    Duplicate,
    EntryUnavailable,
}

#[derive(Debug, Clone)]
pub struct RankedPublication {
    pub published_deck_id: String,
    pub deck_fingerprint: String,
    pub plays: u32,
    pub completed_games: u32,
    pub wins: u32,
}

#[derive(Debug, Clone)]
pub struct RisingPublication {
    pub published_deck_id: String,
    pub deck_fingerprint: String,
    pub recent_plays: u32,
    pub previous_plays: u32,
}

#[derive(Debug, Clone)]
pub struct FavoritedPublication {
    pub published_deck_id: String,
    pub favorites: u32,
}

#[derive(Debug, Clone)]
pub struct NewNotablePublication {
    pub published_deck_id: String,
    pub plays: u32,
    pub favorites: u32,
}

pub struct RelayDeckPlay<'a> {
    pub username: &'a str,
    pub deckhub_entry_id: &'a str,
    pub deck_fingerprint: &'a str,
}

#[derive(Debug, PartialEq, Eq)]
pub enum AnalyticsImportOutcome {
    AlreadyCompleted,
    SourceUnavailable,
    Imported { imported: u32, skipped: u32 },
}

#[derive(Debug)]
pub enum SaveVersionOutcome {
    UnknownPlaymatAsset,
    Saved(AccountDeckDetail),
    Unchanged(AccountDeckDetail),
    Conflict,
    Forbidden,
    NotFound,
}

pub struct NewDeckHubEntry {
    pub deck_id: String,
    pub published_version_id: String,
    pub title: String,
    pub summary: Option<String>,
    pub tags: Vec<String>,
    pub cover_card_id: Option<String>,
    pub cover_card_name: Option<String>,
    pub publish_ip: String,
    pub created_at: String,
}

pub struct DeckHubEntryUpdate {
    pub title: String,
    pub summary: Option<String>,
    pub tags: Vec<String>,
    pub cover_card_id: Option<String>,
    pub cover_card_name: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum DeleteOutcome {
    Deleted,
    Forbidden,
    NotFound,
}

#[derive(Debug, Clone)]
pub struct AccountRow {
    pub id: String,
    pub handle: String,
    pub handle_set: bool,
    pub created_at: String,
    pub avatar_asset_id: Option<String>,
    pub avatar_url: Option<String>,
    pub qualification: Option<String>,
}

#[derive(Debug, Clone)]
pub struct IdentityRow {
    pub account_id: String,
    pub provider: String,
    pub email: Option<String>,
}

#[derive(Debug)]
pub struct OAuthStateRow {
    pub provider: String,
    pub mode: String,
    pub client: String,
    pub link_account_id: Option<String>,
    pub return_to: String,
}

pub struct NewOAuthState<'a> {
    pub state_hash: &'a str,
    pub provider: &'a str,
    pub mode: &'a str,
    pub client: &'a str,
    pub link_account_id: Option<&'a str>,
    pub return_to: &'a str,
    pub created_at: &'a str,
    pub expires_at: &'a str,
}

#[derive(Debug, PartialEq, Eq)]
pub enum HandleOutcome {
    Updated,
    Conflict,
}

#[derive(Debug, PartialEq, Eq)]
pub enum LoginCodeOutcome {
    Verified,
    Invalid,
}

include!(concat!(env!("OUT_DIR"), "/migrations.rs"));

const ERASED_USERNAME: &str = "(erased)";
const MAX_COLLECTION_ENTRIES: usize = 25_000;

#[derive(Debug)]
pub enum CollectionError {
    Database(rusqlite::Error),
    Conflict,
    Forbidden,
    NotFound,
    Invalid(String),
}

impl From<rusqlite::Error> for CollectionError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

pub struct Storage {
    conn: Connection,
    asset_base_url: Option<String>,
}

impl Storage {
    #[cfg(test)]
    pub fn card_collection(&self, account_id: &str) -> SqlResult<(u32, Vec<(String, u32)>)> {
        let snapshot = self.collection_snapshot(account_id)?;
        Ok((
            snapshot.version.unwrap_or_default(),
            snapshot
                .cards
                .into_iter()
                .map(|card| (card.card_key, card.quantity))
                .collect(),
        ))
    }

    pub fn collection_snapshot(&self, account_id: &str) -> SqlResult<CardCollection> {
        let tx = self.conn.unchecked_transaction()?;
        let snapshot = collection_snapshot(&tx, account_id)?;
        tx.commit()?;
        Ok(snapshot)
    }

    pub fn replace_card_collection(
        &self,
        account_id: &str,
        cards: &[(String, u32)],
        expected_version: Option<u32>,
    ) -> Result<Option<u32>, CollectionError> {
        let tx = self.conn.unchecked_transaction()?;
        let version = match advance_collection_version(&tx, account_id, expected_version) {
            Ok(version) => version,
            Err(CollectionError::Conflict) => return Ok(None),
            Err(error) => return Err(error),
        };
        write_inventory(&tx, account_id, cards)?;
        validate_inventory_capacity(&tx, account_id)?;
        tx.commit()?;
        Ok(Some(version))
    }

    pub fn change_paper_assignments(
        &self,
        account_id: &str,
        change: PaperChange,
    ) -> Result<CardCollection, CollectionError> {
        if change.assignments.len() > MAX_COLLECTION_ENTRIES {
            return Err(CollectionError::Invalid(
                "Too many assignment changes.".into(),
            ));
        }
        let tx = self.conn.unchecked_transaction()?;
        advance_collection_version(&tx, account_id, Some(change.version))?;
        if let Some(cards) = change.cards {
            let cards = cards
                .into_iter()
                .map(|card| (card.card_key, card.quantity))
                .collect::<Vec<_>>();
            write_inventory(&tx, account_id, &cards)?;
        }
        let mut keys = BTreeSet::new();
        let mut decks = BTreeSet::new();
        for assignment in &change.assignments {
            if assignment.card_key.is_empty() || assignment.card_key.len() > 200 {
                return Err(CollectionError::Invalid(
                    "Invalid collection card key.".into(),
                ));
            }
            if !keys.insert((
                assignment.deck_id.as_str(),
                assignment.card_key.as_str(),
                assignment.zone.as_str(),
            )) {
                return Err(CollectionError::Invalid(
                    "Each deck, printing and zone must appear only once.".into(),
                ));
            }
            if decks.insert(assignment.deck_id.as_str()) {
                require_owned_deck(&tx, account_id, &assignment.deck_id)?;
                let paper: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM paper_decks WHERE account_id = ?1 AND deck_id = ?2)",
                    params![account_id, assignment.deck_id],
                    |row| row.get(0),
                )?;
                if !paper {
                    return Err(CollectionError::Invalid(
                        "Enable paper tracking for this deck before assigning cards.".into(),
                    ));
                }
            }
            if assignment.quantity == 0 {
                tx.execute(
                    "DELETE FROM paper_deck_cards
                     WHERE account_id = ?1 AND deck_id = ?2 AND card_key = ?3 AND zone = ?4",
                    params![
                        account_id,
                        assignment.deck_id,
                        assignment.card_key,
                        assignment.zone.as_str(),
                    ],
                )?;
            } else {
                tx.execute(
                    "INSERT INTO paper_deck_cards (account_id, deck_id, card_key, zone, quantity)
                     VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT (account_id, deck_id, card_key, zone)
                     DO UPDATE SET quantity = excluded.quantity",
                    params![
                        account_id,
                        assignment.deck_id,
                        assignment.card_key,
                        assignment.zone.as_str(),
                        assignment.quantity,
                    ],
                )?;
            }
        }
        validate_inventory_capacity(&tx, account_id)?;
        let snapshot = collection_snapshot(&tx, account_id)?;
        tx.commit()?;
        Ok(snapshot)
    }

    pub fn set_paper_deck(
        &self,
        account_id: &str,
        deck_id: &str,
        enabled: bool,
        expected_version: Option<u32>,
    ) -> Result<CardCollection, CollectionError> {
        let tx = self.conn.unchecked_transaction()?;
        require_owned_deck(&tx, account_id, deck_id)?;
        let version = expected_version.ok_or(CollectionError::Conflict)?;
        advance_collection_version(&tx, account_id, Some(version))?;
        if enabled {
            tx.execute(
                "INSERT INTO paper_decks (account_id, deck_id) VALUES (?1, ?2)
                 ON CONFLICT (account_id, deck_id) DO NOTHING",
                params![account_id, deck_id],
            )?;
        } else {
            tx.execute(
                "DELETE FROM paper_decks WHERE account_id = ?1 AND deck_id = ?2",
                params![account_id, deck_id],
            )?;
        }
        let snapshot = collection_snapshot(&tx, account_id)?;
        tx.commit()?;
        Ok(snapshot)
    }

    pub fn open(path: &str, asset_base_url: Option<String>) -> SqlResult<Self> {
        let conn = Connection::open(path)?;
        conn.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(()))?;
        conn.execute_batch("PRAGMA foreign_keys=ON")?;
        let storage = Self {
            conn,
            asset_base_url,
        };
        storage.migrate()?;
        Ok(storage)
    }

    pub(crate) fn repair_staging_card_collection(&self) -> SqlResult<()> {
        self.conn
            .execute_batch(include_str!("staging_card_collection.sql"))
    }

    #[cfg(test)]
    pub fn open_memory() -> SqlResult<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch("PRAGMA foreign_keys=ON")?;
        let storage = Self {
            conn,
            asset_base_url: Some("https://assets.example".into()),
        };
        storage.migrate()?;
        Ok(storage)
    }

    fn migrate(&self) -> SqlResult<()> {
        self.upgrade_legacy_schema()?;
        let has_schema_version: bool = self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_version')",
            [],
            |row| row.get(0),
        )?;
        let mut current = if has_schema_version {
            self.conn.query_row(
                "SELECT version FROM schema_version WHERE id = 1",
                [],
                |row| row.get(0),
            )?
        } else {
            0
        };
        let starting_version = current;
        for (version, name, sql) in MIGRATIONS {
            if *version <= current {
                continue;
            }
            let rebuilds_decks = matches!(*version, 4 | 13 | 15);
            if rebuilds_decks {
                self.conn.execute_batch("PRAGMA foreign_keys=OFF")?;
            }
            let result = (|| {
                let tx = self.conn.unchecked_transaction()?;
                tx.execute_batch(sql)?;
                if *version == 2 {
                    migrate_legacy_hub_decks(&tx)?;
                }
                if *version == 3 {
                    backfill_version_discovery(&tx)?;
                }
                tx.execute(
                    "UPDATE schema_version SET version = ?1 WHERE id = 1",
                    params![version],
                )?;
                tx.commit()
            })();
            if rebuilds_decks {
                self.conn.execute_batch("PRAGMA foreign_keys=ON")?;
            }
            result?;
            current = *version;
            tracing::info!(migration = name, version, "migration ran");
        }
        if current > starting_version {
            let mismatch: u32 = self.conn.query_row(
                "SELECT count(*) FROM pragma_foreign_key_check",
                [],
                |row| row.get(0),
            )?;
            if mismatch > 0 {
                return Err(rusqlite::Error::InvalidQuery);
            }
        }
        Ok(())
    }

    // Databases created before schema_version existed have hub_decks without
    // account_id; SQLite cannot guard DDL in SQL, so the column is added here
    // before 1_schema.sql indexes it.
    fn upgrade_legacy_schema(&self) -> SqlResult<()> {
        let legacy_hub_decks: bool = self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info('hub_decks'))
                AND NOT EXISTS (
                    SELECT 1 FROM pragma_table_info('hub_decks') WHERE name = 'account_id'
                )",
            [],
            |row| row.get(0),
        )?;
        if legacy_hub_decks {
            self.conn
                .execute_batch("ALTER TABLE hub_decks ADD COLUMN account_id TEXT")?;
            tracing::info!("legacy hub_decks upgraded: account_id added");
        }
        Ok(())
    }

    pub fn published_deck_matches(&self, id: &str, fingerprint: &str) -> SqlResult<bool> {
        published_deck_matches(&self.conn, id, fingerprint)
    }

    pub fn record_deck_play(
        &self,
        report_id: &str,
        deckhub_entry_id: &str,
        fingerprint: &str,
        format: Option<DeckFormat>,
        played_at: &str,
    ) -> SqlResult<RecordDeckPlayOutcome> {
        if !self.published_deck_matches(deckhub_entry_id, fingerprint)? {
            return Ok(RecordDeckPlayOutcome::EntryUnavailable);
        }
        let inserted = self.conn.execute(
            "INSERT OR IGNORE INTO deck_play_reports
                (id, deckhub_entry_id, deck_fingerprint, format, source, played_at)
             VALUES (?1, ?2, ?3, ?4, 'offline', ?5)",
            params![
                report_id,
                deckhub_entry_id,
                fingerprint,
                format_to_str(format),
                played_at
            ],
        )?;
        Ok(if inserted == 0 {
            RecordDeckPlayOutcome::Duplicate
        } else {
            RecordDeckPlayOutcome::Recorded
        })
    }

    /// One game's engine timings. Returns false when the report id is already
    /// on file, which is a retry rather than a second game.
    #[allow(clippy::too_many_arguments)]
    pub fn record_engine_play_stats(
        &self,
        report: &manabrew_protocol::telemetry::EnginePlayStats,
        reported_at: &str,
    ) -> SqlResult<bool> {
        let by_type = serde_json::to_string(&report.by_type).unwrap_or_else(|_| "[]".to_string());
        let inserted = self.conn.execute(
            "INSERT OR IGNORE INTO engine_play_stats
                (id, reported_at, engine, client_version, platform, format, seats,
                 multiplayer, duration_s, end_reason, decisions, turnaround_p50,
                 turnaround_p90, turnaround_max, engine_p50, engine_p90, engine_max, by_type,
                 engine_same_p50, engine_same_p90, engine_same_max,
                 engine_cross_p50, engine_cross_p90, engine_cross_max, think_hidden,
                 game_id, reply_wait_p50, reply_wait_p90, reply_wait_max,
                 client_work_p50, client_work_p90, client_work_max,
                 engine_bot_p50, engine_bot_p90, engine_bot_max,
                 engine_rules_p50, engine_rules_p90, engine_rules_max, checkpoints)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
                     ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32,
                     ?33, ?34, ?35, ?36, ?37, ?38, ?39)",
            params![
                report.report_id,
                reported_at,
                report.engine,
                report.client_version,
                report.platform,
                report.format,
                report.seats,
                report.multiplayer,
                report.duration_s,
                report.end_reason,
                report.turnaround.n,
                report.turnaround.p50,
                report.turnaround.p90,
                report.turnaround.max,
                report.engine_think.as_ref().map(|t| t.p50),
                report.engine_think.as_ref().map(|t| t.p90),
                report.engine_think.as_ref().map(|t| t.max),
                by_type,
                report.engine_think_same_turn.as_ref().map(|t| t.p50),
                report.engine_think_same_turn.as_ref().map(|t| t.p90),
                report.engine_think_same_turn.as_ref().map(|t| t.max),
                report.engine_think_cross_turn.as_ref().map(|t| t.p50),
                report.engine_think_cross_turn.as_ref().map(|t| t.p90),
                report.engine_think_cross_turn.as_ref().map(|t| t.max),
                report.think_samples_hidden,
                report.linked_game_id(),
                report.reply_wait.as_ref().map(|t| t.p50),
                report.reply_wait.as_ref().map(|t| t.p90),
                report.reply_wait.as_ref().map(|t| t.max),
                report.client_work.as_ref().map(|t| t.p50),
                report.client_work.as_ref().map(|t| t.p90),
                report.client_work.as_ref().map(|t| t.max),
                report.engine_think_bot.as_ref().map(|t| t.p50),
                report.engine_think_bot.as_ref().map(|t| t.p90),
                report.engine_think_bot.as_ref().map(|t| t.max),
                report.engine_think_rules.as_ref().map(|t| t.p50),
                report.engine_think_rules.as_ref().map(|t| t.p90),
                report.engine_think_rules.as_ref().map(|t| t.max),
                report.checkpoints.as_ref().map(|stats| serde_json::to_string(stats).expect("integer checkpoint statistics")),
            ],
        )?;
        Ok(inserted > 0)
    }

    /// Returns false when the report id is already on file, which is a retry
    /// rather than a second game.
    pub fn record_chat_report(
        &self,
        row: &ChatReportRow<'_>,
        request: &ChatReportRequest,
    ) -> SqlResult<()> {
        self.conn.execute(
            "INSERT INTO chat_reports
                (id, created_at, reporter_account_id, request_ip, reported_username,
                 reported_ip, reason, details, room_id, transcript)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                row.id,
                row.created_at,
                row.reporter_account_id,
                row.request_ip,
                request.reported_username,
                row.reported_ip,
                request.reason.as_str(),
                request.details,
                request.room_id,
                row.transcript,
            ],
        )?;
        Ok(())
    }

    /// Lines that are not a JSON object with an `event` field are skipped, not
    /// refused: a truncated tail in a drained spool file must not wedge the
    /// batch behind it. Returns the lines that were new.
    pub fn record_relay_events(
        &self,
        lines: &[String],
        received_at: &str,
    ) -> SqlResult<Vec<String>> {
        let tx = self.conn.unchecked_transaction()?;
        let mut inserted = Vec::new();
        for line in lines {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            let Some(event) = value.get("event").and_then(|event| event.as_str()) else {
                continue;
            };
            let new = tx.execute(
                "INSERT OR IGNORE INTO relay_events
                    (event_id, received_at, ts, event, room_id, payload)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    sha256_hex(line.as_bytes()),
                    received_at,
                    value.get("ts").and_then(|ts| ts.as_str()),
                    event,
                    value.get("room_id").and_then(|room| room.as_str()),
                    line,
                ],
            )?;
            if new > 0 {
                inserted.push(line.clone());
            }
        }
        tx.commit()?;
        Ok(inserted)
    }

    pub fn record_offline_play_game(
        &self,
        game: &manabrew_protocol::telemetry::OfflinePlayGame,
        reported_at: &str,
    ) -> SqlResult<bool> {
        let tx = self.conn.unchecked_transaction()?;
        let conceded = serde_json::to_string(&game.conceded).unwrap_or_else(|_| "[]".to_string());
        let inserted = tx.execute(
            "INSERT OR IGNORE INTO offline_play_games
                (id, reported_at, started_at, ended_at, duration_s, format, engine,
                 starting_life, end_reason, game_over, winner, conceded,
                 client_version, platform, seats, engine_error, rematch_of)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            params![
                game.report_id,
                reported_at,
                game.started_at,
                game.ended_at,
                game.duration_s,
                game.format,
                game.engine,
                game.starting_life,
                game.end_reason,
                game.game_over,
                game.winner,
                conceded,
                game.client_version,
                game.platform,
                game.players.len() as i64,
                game.engine_error,
                game.rematch_of,
            ],
        )?;
        if inserted == 0 {
            return Ok(false);
        }
        for (index, seat) in game.players.iter().enumerate() {
            let cards = serde_json::to_string(&seat.cards).unwrap_or_else(|_| "[]".to_string());
            tx.execute(
                "INSERT INTO offline_play_seats
                    (game_id, seat_index, username, is_bot, deck_name, commander,
                     published_deck_id, deck_fingerprint, sideboard_count, cards)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    game.report_id,
                    index as i64,
                    seat.username,
                    seat.is_bot,
                    seat.deck_name,
                    seat.commander,
                    seat.published_deck_id,
                    seat.deck_fingerprint,
                    seat.sideboard_count,
                    cards,
                ],
            )?;
        }
        tx.commit()?;
        Ok(true)
    }

    pub fn record_relay_game_started(
        &self,
        game_id: &str,
        format: &str,
        played_at: &str,
        hosted: bool,
        plays: &[RelayDeckPlay<'_>],
    ) -> SqlResult<u32> {
        let game_key = sha256_hex(game_id.as_bytes());
        let tx = self.conn.unchecked_transaction()?;
        let mut inserted = 0;
        for play in plays {
            if !published_deck_matches(&tx, play.deckhub_entry_id, play.deck_fingerprint)? {
                continue;
            }
            let player_key = relay_player_key(game_id, play.username);
            inserted += tx.execute(
                "INSERT OR IGNORE INTO deck_play_reports
                    (id, deckhub_entry_id, deck_fingerprint, format, source,
                     game_key, player_key, played_at, hosted)
                 VALUES (?1, ?2, ?3, ?4, 'relay', ?5, ?6, ?7, ?8)",
                params![
                    format!("relay:{}", uuid::Uuid::new_v4()),
                    play.deckhub_entry_id,
                    play.deck_fingerprint,
                    format.to_ascii_lowercase(),
                    game_key,
                    player_key,
                    played_at,
                    hosted as i64,
                ],
            )?;
        }
        tx.commit()?;
        Ok(inserted as u32)
    }

    pub fn record_relay_game_ended(
        &self,
        game_id: &str,
        game_over: bool,
        winner: Option<&str>,
    ) -> SqlResult<u32> {
        let game_key = sha256_hex(game_id.as_bytes());
        let winner_key = winner.map(|username| relay_player_key(game_id, username));
        self.conn
            .execute(
                "UPDATE deck_play_reports
                 SET completed_game = ?2,
                     won = CASE WHEN ?2 = 1 AND player_key = ?3 THEN 1 ELSE 0 END
                 WHERE source = 'relay' AND game_key = ?1",
                params![game_key, game_over as i64, winner_key],
            )
            .map(|changed| changed as u32)
    }

    pub fn ranked_publications(
        &self,
        since: &str,
        format: Option<&str>,
        limit: u32,
    ) -> SqlResult<Vec<RankedPublication>> {
        let mut stmt = self.conn.prepare(
            "SELECT deckhub_entry_id, deck_fingerprint, count(*) AS plays,
                    sum(completed_game), sum(won)
             FROM deck_play_reports
             WHERE datetime(played_at) >= datetime(?1)
               AND (?2 IS NULL OR lower(format) = lower(?2))
             GROUP BY deckhub_entry_id, deck_fingerprint
             ORDER BY plays DESC, sum(completed_game) DESC, deckhub_entry_id ASC
             LIMIT ?3",
        )?;
        let publications = stmt
            .query_map(params![since, format, limit], |row| {
                Ok(RankedPublication {
                    published_deck_id: row.get(0)?,
                    deck_fingerprint: row.get(1)?,
                    plays: row.get(2)?,
                    completed_games: row.get(3)?,
                    wins: row.get(4)?,
                })
            })?
            .collect();
        publications
    }

    pub fn rising_publications(
        &self,
        recent_since: &str,
        previous_since: &str,
        minimum_recent_plays: u32,
    ) -> SqlResult<Vec<RisingPublication>> {
        let mut stmt = self.conn.prepare(
            "SELECT deckhub_entry_id, deck_fingerprint,
                    sum(CASE WHEN datetime(played_at) >= datetime(?1) THEN 1 ELSE 0 END)
                        AS recent_plays,
                    sum(CASE WHEN datetime(played_at) < datetime(?1) THEN 1 ELSE 0 END)
                        AS previous_plays
             FROM deck_play_reports
             WHERE datetime(played_at) >= datetime(?2)
             GROUP BY deckhub_entry_id, deck_fingerprint
             HAVING recent_plays >= ?3",
        )?;
        let publications = stmt
            .query_map(
                params![recent_since, previous_since, minimum_recent_plays],
                |row| {
                    Ok(RisingPublication {
                        published_deck_id: row.get(0)?,
                        deck_fingerprint: row.get(1)?,
                        recent_plays: row.get(2)?,
                        previous_plays: row.get(3)?,
                    })
                },
            )?
            .collect();
        publications
    }

    pub fn win_rate_publications(
        &self,
        since: &str,
        minimum_games: u32,
    ) -> SqlResult<Vec<RankedPublication>> {
        let mut stmt = self.conn.prepare(
            "SELECT deckhub_entry_id, deck_fingerprint, count(*) AS plays,
                    count(*) AS completed_games, sum(won)
             FROM deck_play_reports
             WHERE datetime(played_at) >= datetime(?1)
               AND source = 'relay' AND completed_game = 1 AND hosted = 0
             GROUP BY deckhub_entry_id, deck_fingerprint
             HAVING completed_games >= ?2",
        )?;
        let publications = stmt
            .query_map(params![since, minimum_games], |row| {
                Ok(RankedPublication {
                    published_deck_id: row.get(0)?,
                    deck_fingerprint: row.get(1)?,
                    plays: row.get(2)?,
                    completed_games: row.get(3)?,
                    wins: row.get(4)?,
                })
            })?
            .collect();
        publications
    }

    pub fn most_favorited_publications(&self, limit: u32) -> SqlResult<Vec<FavoritedPublication>> {
        let mut stmt = self.conn.prepare(
            "SELECT e.id, count(f.account_id) AS favorites
             FROM deckhub_entries e
             JOIN deckhub_favorites f ON f.deckhub_entry_id = e.id
             WHERE e.status = 'published'
             GROUP BY e.id
             ORDER BY favorites DESC, e.published_at DESC, e.id ASC
             LIMIT ?1",
        )?;
        let publications = stmt
            .query_map(params![limit], |row| {
                Ok(FavoritedPublication {
                    published_deck_id: row.get(0)?,
                    favorites: row.get(1)?,
                })
            })?
            .collect();
        publications
    }

    pub fn new_notable_publications(
        &self,
        published_since: &str,
        played_since: &str,
        minimum_plays: u32,
        favorite_weight: u32,
        limit: u32,
    ) -> SqlResult<Vec<NewNotablePublication>> {
        let mut stmt = self.conn.prepare(
            "WITH play_counts AS (
                 SELECT deckhub_entry_id, count(*) AS plays
                 FROM deck_play_reports
                 WHERE datetime(played_at) >= datetime(?2)
                 GROUP BY deckhub_entry_id
             ), favorite_counts AS (
                 SELECT deckhub_entry_id, count(*) AS favorites
                 FROM deckhub_favorites
                 GROUP BY deckhub_entry_id
             )
             SELECT e.id, coalesce(p.plays, 0), coalesce(f.favorites, 0)
             FROM deckhub_entries e
             LEFT JOIN play_counts p ON p.deckhub_entry_id = e.id
             LEFT JOIN favorite_counts f ON f.deckhub_entry_id = e.id
             WHERE e.status = 'published'
               AND datetime(e.published_at) >= datetime(?1)
               AND (coalesce(p.plays, 0) >= ?3 OR coalesce(f.favorites, 0) > 0)
             ORDER BY coalesce(p.plays, 0) + coalesce(f.favorites, 0) * ?4 DESC,
                      e.published_at DESC, e.id ASC
             LIMIT ?5",
        )?;
        let publications = stmt
            .query_map(
                params![
                    published_since,
                    played_since,
                    minimum_plays,
                    favorite_weight,
                    limit
                ],
                |row| {
                    Ok(NewNotablePublication {
                        published_deck_id: row.get(0)?,
                        plays: row.get(1)?,
                        favorites: row.get(2)?,
                    })
                },
            )?
            .collect();
        publications
    }

    pub fn import_analytics_deck_plays(
        &self,
        path: &str,
        completed_at: &str,
        hosted: bool,
    ) -> SqlResult<AnalyticsImportOutcome> {
        let migration_key = if hosted {
            "analytics-deck-plays-hosted-v1"
        } else {
            "analytics-deck-plays-v1"
        };
        let completed = self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM data_migrations WHERE key = ?1)",
            params![migration_key],
            |row| row.get::<_, bool>(0),
        )?;
        if completed {
            return Ok(AnalyticsImportOutcome::AlreadyCompleted);
        }
        if !std::path::Path::new(path).exists() {
            return Ok(AnalyticsImportOutcome::SourceUnavailable);
        }
        let analytics =
            Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        analytics.busy_timeout(Duration::from_secs(5))?;
        if !table_has_column(&analytics, "game_players", "published_deck_id")?
            || !table_has_column(&analytics, "game_players", "deck_fingerprint")?
        {
            return Ok(AnalyticsImportOutcome::SourceUnavailable);
        }
        let tx = self.conn.unchecked_transaction()?;
        let mut imported = 0;
        let mut skipped = 0;
        let mut stmt = analytics.prepare(
            "SELECT gp.game_id, gp.username, gp.published_deck_id, gp.deck_fingerprint,
                    g.format, g.started_at, COALESCE(g.game_over, 0), g.winner
             FROM game_players gp
             JOIN games g ON g.game_id = gp.game_id
             WHERE gp.is_bot = 0 AND g.hosted = ?1
               AND gp.published_deck_id IS NOT NULL
               AND gp.deck_fingerprint IS NOT NULL
               AND g.started_at IS NOT NULL
             ORDER BY g.started_at ASC, gp.game_id ASC, gp.username ASC",
        )?;
        let rows = stmt.query_map(params![hosted as i64], |row| {
            Ok(AnalyticsDeckPlay {
                game_id: row.get(0)?,
                username: row.get(1)?,
                deckhub_entry_id: row.get(2)?,
                deck_fingerprint: row.get(3)?,
                format: row.get(4)?,
                played_at: row.get(5)?,
                completed_game: row.get::<_, i64>(6)? != 0,
                winner: row.get(7)?,
            })
        })?;
        for row in rows {
            let row = row?;
            if !published_deck_matches(&tx, &row.deckhub_entry_id, &row.deck_fingerprint)? {
                skipped += 1;
                continue;
            }
            let game_key = sha256_hex(row.game_id.as_bytes());
            let player_key = relay_player_key(&row.game_id, &row.username);
            imported += tx.execute(
                "INSERT OR IGNORE INTO deck_play_reports
                    (id, deckhub_entry_id, deck_fingerprint, format, source, game_key,
                     player_key, completed_game, won, played_at, hosted)
                 VALUES (?1, ?2, ?3, ?4, 'relay', ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    format!("relay:{}", uuid::Uuid::new_v4()),
                    row.deckhub_entry_id,
                    row.deck_fingerprint,
                    row.format.map(|format| format.to_ascii_lowercase()),
                    game_key,
                    player_key,
                    row.completed_game as i64,
                    (row.completed_game && row.winner.as_deref() == Some(row.username.as_str()))
                        as i64,
                    row.played_at,
                    hosted as i64,
                ],
            )?;
        }
        tx.execute(
            "INSERT INTO data_migrations (key, completed_at) VALUES (?1, ?2)",
            params![migration_key, completed_at],
        )?;
        tx.commit()?;
        Ok(AnalyticsImportOutcome::Imported {
            imported: imported as u32,
            skipped,
        })
    }

    pub fn publishes_since(&self, ip: &str, since: &str) -> SqlResult<u32> {
        self.conn.query_row(
            "SELECT count(*) FROM deckhub_entries WHERE publish_ip = ?1 AND created_at >= ?2",
            params![ip, since],
            |row| row.get(0),
        )
    }

    pub fn create_account_deck(
        &self,
        account_id: &str,
        mut deck: Deck,
        notes: Option<&str>,
        now: &str,
    ) -> SqlResult<CreateDeckOutcome> {
        let deck_id = uuid::Uuid::new_v4().to_string();
        let version_id = uuid::Uuid::new_v4().to_string();
        let playmat_asset_id = deck.playmat_asset_id.take();
        let deck = &deck;
        let snapshot_json = serde_json::to_string(deck)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let tx = self.conn.unchecked_transaction()?;
        if let Some(asset_id) = playmat_asset_id.as_deref() {
            if !activate_asset(&tx, account_id, asset_id, AssetKind::Playmat)? {
                return Ok(CreateDeckOutcome::UnknownPlaymatAsset);
            }
        }
        tx.execute(
            "INSERT INTO decks
                (id, account_id, name, format, description, playmat_asset_id,
                 visibility, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'private', ?7, ?7)",
            params![
                deck_id,
                account_id,
                deck.name,
                format_to_str(deck.format),
                deck.description,
                playmat_asset_id,
                now,
            ],
        )?;
        tx.execute(
            "INSERT INTO deck_versions
                (id, deck_id, version_no, notes, format, color_identity, card_count,
                 commander_names, snapshot_json, content_hash, created_at)
             VALUES (?1, ?2, 1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                version_id,
                deck_id,
                notes,
                format_to_str(deck.format),
                deck_colors(deck),
                display_cards(deck).count() as u32,
                commander_names_json(deck),
                snapshot_json,
                sha256_hex(snapshot_json.as_bytes()),
                now,
            ],
        )?;
        insert_deck_cards(&tx, &version_id, deck)?;
        tx.commit()?;
        self.get_account_deck(account_id, &deck_id)?
            .map(|detail| CreateDeckOutcome::Created(Box::new(detail)))
            .ok_or(rusqlite::Error::QueryReturnedNoRows)
    }

    pub fn sync_preset_decks(&self, presets: &[PresetDeck], now: &str) -> SqlResult<()> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TEMP TABLE syncing_preset_keys (preset_key TEXT PRIMARY KEY) WITHOUT ROWID;",
        )?;
        for preset in presets {
            tx.execute(
                "INSERT INTO syncing_preset_keys (preset_key) VALUES (?1)",
                params![preset.key],
            )?;
            let deck_id = format!("preset-deck:{}", preset.key);
            let snapshot_json = serde_json::to_string(&preset.deck)
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
            let content_hash = sha256_hex(snapshot_json.as_bytes());
            let engines_json = preset
                .engines
                .as_ref()
                .map(serde_json::to_string)
                .transpose()
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
            tx.execute(
                "INSERT INTO decks
                    (id, account_id, kind, preset_key, name, format, description, engines,
                     visibility, created_at, updated_at)
                 VALUES (?1, NULL, 'preset', ?2, ?3, ?4, ?5, ?6, 'public', ?7, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    format = excluded.format,
                    description = excluded.description,
                    engines = excluded.engines,
                    visibility = 'public',
                    updated_at = excluded.updated_at,
                    deleted_at = NULL",
                params![
                    deck_id,
                    preset.key,
                    preset.deck.name,
                    format_to_str(preset.deck.format),
                    preset.deck.description,
                    engines_json,
                    now,
                ],
            )?;
            let current = tx
                .query_row(
                    "SELECT id, version_no, content_hash FROM deck_versions
                     WHERE deck_id = ?1 ORDER BY version_no DESC LIMIT 1",
                    params![deck_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, u32>(1)?,
                            row.get::<_, String>(2)?,
                        ))
                    },
                )
                .optional()?;
            let (version_id, version_no) = match current {
                Some((version_id, version_no, current_hash)) if current_hash == content_hash => {
                    (version_id, version_no)
                }
                current => {
                    let version_no = current.map_or(1, |(_, version_no, _)| version_no + 1);
                    let version_id = format!("preset-version:{}:{version_no}", preset.key);
                    tx.execute(
                        "INSERT INTO deck_versions
                            (id, deck_id, version_no, notes, format, color_identity, card_count,
                             commander_names, snapshot_json, content_hash, created_at)
                         VALUES (?1, ?2, ?3, 'Official preset snapshot', ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                        params![
                            version_id,
                            deck_id,
                            version_no,
                            format_to_str(preset.deck.format),
                            deck_colors(&preset.deck),
                            display_cards(&preset.deck).count() as u32,
                            commander_names_json(&preset.deck),
                            snapshot_json,
                            content_hash,
                            now,
                        ],
                    )?;
                    insert_deck_cards(&tx, &version_id, &preset.deck)?;
                    (version_id, version_no)
                }
            };
            let entry_id = format!("preset-entry:{}:{version_no}", preset.key);
            let slug = format!(
                "{}-v{version_no}",
                publication_slug(&preset.deck.name, &preset.key)
            );
            tx.execute(
                "UPDATE deckhub_entries
                 SET status = 'archived', updated_at = ?2
                 WHERE deck_id = ?1 AND id != ?3 AND status = 'published'",
                params![deck_id, now, entry_id],
            )?;
            tx.execute(
                "INSERT INTO deckhub_entries
                    (id, deck_id, published_version_id, slug, title, summary, cover_card_name,
                     status, published_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'published', ?8, ?8, ?8)
                 ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    summary = excluded.summary,
                    cover_card_name = excluded.cover_card_name,
                    status = 'published',
                    updated_at = excluded.updated_at",
                params![
                    entry_id,
                    deck_id,
                    version_id,
                    slug,
                    preset.deck.name,
                    preset.deck.description,
                    preset.deck.cover_card_name,
                    now,
                ],
            )?;
            replace_entry_tags(&tx, &entry_id, &["Official".into(), "Preset".into()])?;
        }
        tx.execute(
            "UPDATE deckhub_entries
             SET status = 'archived', updated_at = ?1
             WHERE status = 'published' AND deck_id IN (
                SELECT id FROM decks WHERE kind = 'preset' AND preset_key NOT IN (
                    SELECT preset_key FROM syncing_preset_keys
                )
             )",
            params![now],
        )?;
        tx.execute(
            "UPDATE decks
             SET visibility = 'unlisted', deleted_at = ?1, updated_at = ?1
             WHERE kind = 'preset' AND preset_key NOT IN (
                SELECT preset_key FROM syncing_preset_keys
             )",
            params![now],
        )?;
        tx.execute_batch("DROP TABLE syncing_preset_keys")?;
        tx.commit()
    }

    pub fn fork_preset_deck(
        &self,
        account_id: &str,
        preset_key: &str,
        now: &str,
    ) -> SqlResult<Option<AccountDeckDetail>> {
        let existing = self
            .conn
            .query_row(
                "SELECT fork.id
                 FROM decks fork
                 JOIN decks preset ON preset.id = fork.derived_from_deck_id
                 WHERE fork.account_id = ?1 AND fork.kind = 'user'
                   AND preset.preset_key = ?2 COLLATE NOCASE
                   AND fork.deleted_at IS NULL",
                params![account_id, preset_key],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        if let Some(deck_id) = existing {
            return self.get_account_deck(account_id, &deck_id);
        }
        let source = self
            .conn
            .query_row(
                "SELECT d.id, v.snapshot_json
                 FROM decks d
                 JOIN deck_versions v ON v.deck_id = d.id
                    AND v.version_no = (
                        SELECT max(latest.version_no) FROM deck_versions latest
                        WHERE latest.deck_id = d.id
                    )
                 WHERE d.kind = 'preset' AND d.preset_key = ?1 COLLATE NOCASE
                   AND d.deleted_at IS NULL",
                params![preset_key],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?;
        let Some((source_deck_id, snapshot_json)) = source else {
            return Ok(None);
        };
        let mut deck: Deck = serde_json::from_str(&snapshot_json).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                1,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?;
        let deck_id = uuid::Uuid::new_v4().to_string();
        let version_id = uuid::Uuid::new_v4().to_string();
        deck.id = Some(deck_id.clone());
        let fork_snapshot = serde_json::to_string(&deck)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let tx = self.conn.unchecked_transaction()?;
        tx.execute(
            "INSERT INTO decks
                (id, account_id, kind, derived_from_deck_id, name, format, description,
                 visibility, created_at, updated_at)
             VALUES (?1, ?2, 'user', ?3, ?4, ?5, ?6, 'private', ?7, ?7)",
            params![
                deck_id,
                account_id,
                source_deck_id,
                deck.name,
                format_to_str(deck.format),
                deck.description,
                now,
            ],
        )?;
        tx.execute(
            "INSERT INTO deck_versions
                (id, deck_id, version_no, notes, format, color_identity, card_count,
                 commander_names, snapshot_json, content_hash, created_at)
             VALUES (?1, ?2, 1, 'Created from an official preset', ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                version_id,
                deck_id,
                format_to_str(deck.format),
                deck_colors(&deck),
                display_cards(&deck).count() as u32,
                commander_names_json(&deck),
                fork_snapshot,
                sha256_hex(fork_snapshot.as_bytes()),
                now,
            ],
        )?;
        insert_deck_cards(&tx, &version_id, &deck)?;
        tx.commit()?;
        self.get_account_deck(account_id, &deck_id)
    }

    pub fn prune_deck_history(&self, limit: u32) -> SqlResult<usize> {
        self.conn
            .execute(&format!("{PRUNE_DECK_HISTORY} LIMIT ?1)"), params![limit])
    }

    pub fn list_owned_decks(&self, account_id: &str) -> SqlResult<Vec<AccountDeckSummary>> {
        let mut stmt = self.conn.prepare(
            "SELECT d.id, d.name, d.format, d.description, d.visibility,
                    v.id, v.version_no,
                    (SELECT count(*) FROM deckhub_entries e
                     WHERE e.deck_id = d.id AND e.status != 'archived'),
                    source.preset_key, d.created_at, d.updated_at
             FROM decks d
             LEFT JOIN decks source ON source.id = d.derived_from_deck_id
             JOIN deck_versions v ON v.deck_id = d.id
                AND v.version_no = (
                    SELECT max(latest.version_no) FROM deck_versions latest
                    WHERE latest.deck_id = d.id
                )
             WHERE d.account_id = ?1 AND d.deleted_at IS NULL
             ORDER BY d.updated_at DESC, d.id ASC",
        )?;
        let rows = stmt.query_map(params![account_id], map_account_deck_summary)?;
        rows.collect::<SqlResult<Vec<_>>>()
    }

    pub fn get_account_deck(
        &self,
        account_id: &str,
        deck_id: &str,
    ) -> SqlResult<Option<AccountDeckDetail>> {
        self.conn
            .query_row(
                "SELECT d.id, d.name, d.format, d.description, d.visibility,
                        v.id, v.version_no,
                        (SELECT count(*) FROM deckhub_entries e
                         WHERE e.deck_id = d.id AND e.status != 'archived'),
                        source.preset_key, d.created_at, d.updated_at, v.snapshot_json,
                        d.playmat_asset_id
                 FROM decks d
                 LEFT JOIN decks source ON source.id = d.derived_from_deck_id
                 JOIN deck_versions v ON v.deck_id = d.id
                    AND v.version_no = (
                        SELECT max(latest.version_no) FROM deck_versions latest
                        WHERE latest.deck_id = d.id
                    )
                 WHERE d.id = ?1 AND d.account_id = ?2 AND d.deleted_at IS NULL",
                params![deck_id, account_id],
                |row| {
                    let summary = map_account_deck_summary(row)?;
                    let snapshot_json: String = row.get(11)?;
                    let mut deck: Deck = serde_json::from_str(&snapshot_json).map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            11,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?;
                    deck.playmat_asset_id = row.get(12)?;
                    deck.playmat_url = public_asset_url(
                        self.asset_base_url.as_deref(),
                        account_id,
                        AssetKind::Playmat,
                        deck.playmat_asset_id.clone(),
                    );
                    Ok(AccountDeckDetail { summary, deck })
                },
            )
            .optional()
    }

    pub fn save_account_deck(
        &self,
        account_id: &str,
        deck_id: &str,
        expected_version_no: u32,
        mut deck: Deck,
        notes: Option<&str>,
        now: &str,
    ) -> SqlResult<SaveVersionOutcome> {
        let playmat_asset_id = deck.playmat_asset_id.take();
        let deck = &deck;
        let tx = self.conn.unchecked_transaction()?;
        let current = tx
            .query_row(
                "SELECT d.account_id, v.version_no, v.content_hash
                 FROM decks d
                 JOIN deck_versions v ON v.deck_id = d.id
                    AND v.version_no = (
                        SELECT max(latest.version_no) FROM deck_versions latest
                        WHERE latest.deck_id = d.id
                    )
                 WHERE d.id = ?1 AND d.kind = 'user' AND d.deleted_at IS NULL
                   AND d.account_id IS NOT NULL",
                params![deck_id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, u32>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                },
            )
            .optional()?;
        let Some((owner, current_version_no, current_hash)) = current else {
            return Ok(SaveVersionOutcome::NotFound);
        };
        if owner != account_id {
            return Ok(SaveVersionOutcome::Forbidden);
        }
        if current_version_no != expected_version_no {
            return Ok(SaveVersionOutcome::Conflict);
        }
        if let Some(asset_id) = playmat_asset_id.as_deref() {
            if !activate_asset(&tx, account_id, asset_id, AssetKind::Playmat)? {
                return Ok(SaveVersionOutcome::UnknownPlaymatAsset);
            }
        }
        tx.execute(
            "UPDATE decks SET playmat_asset_id = ?2 WHERE id = ?1",
            params![deck_id, playmat_asset_id],
        )?;
        let snapshot_json = serde_json::to_string(deck)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let content_hash = sha256_hex(snapshot_json.as_bytes());
        if content_hash == current_hash {
            tx.rollback()?;
            return self
                .get_account_deck(account_id, deck_id)?
                .map(SaveVersionOutcome::Unchanged)
                .ok_or(rusqlite::Error::QueryReturnedNoRows);
        }
        let version_id = uuid::Uuid::new_v4().to_string();
        let version_no = current_version_no + 1;
        tx.execute(
            "INSERT INTO deck_versions
                (id, deck_id, version_no, notes, format, color_identity, card_count,
                 commander_names, snapshot_json, content_hash, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                version_id,
                deck_id,
                version_no,
                notes,
                format_to_str(deck.format),
                deck_colors(deck),
                display_cards(deck).count() as u32,
                commander_names_json(deck),
                snapshot_json,
                content_hash,
                now,
            ],
        )?;
        insert_deck_cards(&tx, &version_id, deck)?;
        tx.execute(
            &format!("{PRUNE_DECK_HISTORY} AND v.deck_id = ?1)"),
            params![deck_id],
        )?;
        tx.execute(
            "UPDATE decks
             SET name = ?2, format = ?3, description = ?4, updated_at = ?5
             WHERE id = ?1",
            params![
                deck_id,
                deck.name,
                format_to_str(deck.format),
                deck.description,
                now,
            ],
        )?;
        tx.commit()?;
        self.get_account_deck(account_id, deck_id)?
            .map(SaveVersionOutcome::Saved)
            .ok_or(rusqlite::Error::QueryReturnedNoRows)
    }

    pub fn delete_account_deck(
        &self,
        account_id: &str,
        deck_id: &str,
        now: &str,
        paper_version: Option<u32>,
    ) -> Result<DeleteOutcome, CollectionError> {
        let tx = self.conn.unchecked_transaction()?;
        let owner = tx
            .query_row(
                "SELECT account_id FROM decks
                 WHERE id = ?1 AND kind = 'user' AND deleted_at IS NULL
                   AND account_id IS NOT NULL",
                params![deck_id],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        match owner {
            None => Ok(DeleteOutcome::NotFound),
            Some(owner) if owner != account_id => Ok(DeleteOutcome::Forbidden),
            Some(_) => {
                let paper: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM paper_decks WHERE account_id = ?1 AND deck_id = ?2)",
                    params![account_id, deck_id],
                    |row| row.get(0),
                )?;
                if paper != paper_version.is_some() {
                    return Err(CollectionError::Conflict);
                }
                if let Some(version) = paper_version {
                    advance_collection_version(&tx, account_id, Some(version))?;
                    tx.execute(
                        "DELETE FROM paper_decks WHERE account_id = ?1 AND deck_id = ?2",
                        params![account_id, deck_id],
                    )?;
                }
                tx.execute(
                    "UPDATE decks SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
                    params![deck_id, now],
                )?;
                tx.commit()?;
                Ok(DeleteOutcome::Deleted)
            }
        }
    }

    pub fn list_deckhub_entries(
        &self,
        params: &DeckHubListParams,
    ) -> SqlResult<(Vec<DeckHubEntrySummary>, u32)> {
        let mut where_clause = String::from("e.status = 'published' AND d.deleted_at IS NULL");
        let mut args: Vec<Box<dyn rusqlite::types::ToSql>> = Vec::new();
        if let Some(search) = params.search.as_deref().filter(|value| !value.is_empty()) {
            let pattern = like_pattern(search);
            let index = args.len() + 1;
            where_clause.push_str(&format!(
                " AND (e.title LIKE ?{index} ESCAPE '\\'
                       OR COALESCE(e.summary, '') LIKE ?{index} ESCAPE '\\'
                       OR COALESCE(a.username, a.handle,
                             CASE WHEN d.kind = 'preset' THEN 'ManaBrew' END) LIKE ?{index} ESCAPE '\\'
                       OR EXISTS(
                           SELECT 1 FROM deck_cards search_card
                           WHERE search_card.deck_version_id = v.id
                             AND search_card.card_name LIKE ?{index} ESCAPE '\\'
                       ))"
            ));
            args.push(Box::new(pattern));
        }
        if let Some(source_kind) = params.source_kind.as_deref() {
            let index = args.len() + 1;
            where_clause.push_str(&format!(" AND d.kind = ?{index}"));
            args.push(Box::new(source_kind.to_string()));
        }
        if !params.formats.is_empty() {
            let placeholders = push_string_args(&mut args, &params.formats);
            where_clause.push_str(&format!(" AND v.format IN ({placeholders})"));
        }
        if let Some(colors) = params.colors.as_deref() {
            match params.color_match {
                DeckHubColorMatch::Exact => {
                    let index = args.len() + 1;
                    where_clause.push_str(&format!(" AND v.color_identity = ?{index}"));
                    args.push(Box::new(colors.to_string()));
                }
                DeckHubColorMatch::Includes => {
                    for color in colors.chars() {
                        let index = args.len() + 1;
                        where_clause
                            .push_str(&format!(" AND instr(v.color_identity, ?{index}) > 0"));
                        args.push(Box::new(color.to_string()));
                    }
                }
            }
        }
        if !params.tags.is_empty() {
            match params.tag_match {
                DeckHubTagMatch::Any => {
                    let placeholders = push_string_args(&mut args, &params.tags);
                    where_clause.push_str(&format!(
                        " AND EXISTS(
                            SELECT 1 FROM deckhub_entry_tags et
                            JOIN deckhub_tags t ON t.id = et.tag_id
                            WHERE et.deckhub_entry_id = e.id
                              AND t.slug IN ({placeholders})
                        )"
                    ));
                }
                DeckHubTagMatch::All => {
                    for tag in &params.tags {
                        let index = args.len() + 1;
                        where_clause.push_str(&format!(
                            " AND EXISTS(
                                SELECT 1 FROM deckhub_entry_tags et
                                JOIN deckhub_tags t ON t.id = et.tag_id
                                WHERE et.deckhub_entry_id = e.id
                                  AND t.slug = ?{index} COLLATE NOCASE
                            )"
                        ));
                        args.push(Box::new(tag.clone()));
                    }
                }
            }
        }
        for (value, commander_only) in [
            (params.commander.as_deref(), true),
            (params.card.as_deref(), false),
        ] {
            if let Some(value) = value.filter(|value| !value.is_empty()) {
                let index = args.len() + 1;
                where_clause.push_str(&format!(
                    " AND EXISTS(
                        SELECT 1 FROM deck_cards filter_card
                        WHERE filter_card.deck_version_id = v.id
                          AND filter_card.card_name LIKE ?{index} ESCAPE '\\'
                          {}
                    )",
                    if commander_only {
                        "AND filter_card.is_commander = 1"
                    } else {
                        ""
                    }
                ));
                args.push(Box::new(like_pattern(value)));
            }
        }
        if params.favorites_only {
            if let Some(account_id) = params.viewer_account_id.as_deref() {
                let index = args.len() + 1;
                where_clause.push_str(&format!(
                    " AND EXISTS(
                        SELECT 1 FROM deckhub_favorites viewer_favorite
                        WHERE viewer_favorite.deckhub_entry_id = e.id
                          AND viewer_favorite.account_id = ?{index}
                    )"
                ));
                args.push(Box::new(account_id.to_string()));
            } else {
                where_clause.push_str(" AND 0 = 1");
            }
        }
        if let Some(engines) = params.engines.as_ref().filter(|values| !values.is_empty()) {
            let placeholders: Vec<String> = engines
                .iter()
                .map(|engine| {
                    args.push(Box::new(engine.clone()));
                    format!("?{}", args.len())
                })
                .collect();
            where_clause.push_str(&format!(
                " AND (d.engines IS NULL OR EXISTS(
                    SELECT 1 FROM json_each(d.engines) deck_engine
                    WHERE deck_engine.value IN ({})
                ))",
                placeholders.join(", ")
            ));
        }
        if params.owned_only {
            if let Some(account_id) = params.viewer_account_id.as_deref() {
                let index = args.len() + 1;
                where_clause.push_str(&format!(" AND d.account_id = ?{index}"));
                args.push(Box::new(account_id.to_string()));
            } else {
                where_clause.push_str(" AND 0 = 1");
            }
        }
        let total: u32 = self.conn.query_row(
            &format!(
                "SELECT count(*) FROM deckhub_entries e
                 JOIN decks d ON d.id = e.deck_id
                 LEFT JOIN accounts a ON a.id = d.account_id
                 JOIN deck_versions v ON v.id = e.published_version_id
                 WHERE {where_clause}"
            ),
            rusqlite::params_from_iter(args.iter().map(|argument| argument.as_ref())),
            |row| row.get(0),
        )?;
        let viewer_index = args.len() + 1;
        let order = match params.sort {
            DeckHubSortOrder::CommunityFirst => {
                "CASE WHEN d.kind = 'preset' THEN 1 ELSE 0 END ASC, \
                 e.published_at DESC, e.id ASC"
            }
            DeckHubSortOrder::Newest => "e.published_at DESC, e.id ASC",
            DeckHubSortOrder::Name => "e.title COLLATE NOCASE ASC, e.id ASC",
            DeckHubSortOrder::Favorites => "favorite_count DESC, e.published_at DESC, e.id ASC",
        };
        let offset = params
            .page
            .saturating_sub(1)
            .saturating_mul(params.page_size);
        let sql = format!(
            "SELECT e.id, e.deck_id, e.published_version_id, v.version_no, e.slug, e.title,
                    e.summary, COALESCE(a.username, a.handle,
                             CASE WHEN d.kind = 'preset' THEN 'ManaBrew' END),
                    d.kind, d.preset_key, v.format,
                    v.commander_names, v.color_identity, v.card_count, v.snapshot_json,
                    e.cover_card_id, e.cover_card_name, e.status, e.published_at,
                    (SELECT count(*) FROM deckhub_favorites f WHERE f.deckhub_entry_id = e.id)
                        AS favorite_count,
                    EXISTS(SELECT 1 FROM deckhub_favorites f
                           WHERE f.deckhub_entry_id = e.id AND f.account_id = ?{viewer_index}),
                    COALESCE(d.account_id = ?{viewer_index}, 0), d.engines
             FROM deckhub_entries e
             JOIN decks d ON d.id = e.deck_id
             LEFT JOIN accounts a ON a.id = d.account_id
             JOIN deck_versions v ON v.id = e.published_version_id
             WHERE {where_clause}
             ORDER BY {order} LIMIT {} OFFSET {}",
            params.page_size, offset
        );
        args.push(Box::new(params.viewer_account_id.clone()));
        let mut stmt = self.conn.prepare(&sql)?;
        let mut entries = stmt
            .query_map(
                rusqlite::params_from_iter(args.iter().map(|argument| argument.as_ref())),
                map_deckhub_entry_summary,
            )?
            .collect::<SqlResult<Vec<_>>>()?;
        self.attach_entry_tags(&mut entries)?;
        Ok((entries, total))
    }

    pub fn get_deckhub_entry(
        &self,
        entry_ref: &str,
        viewer_account_id: Option<&str>,
    ) -> SqlResult<Option<DeckHubEntryDetail>> {
        let detail = self
            .conn
            .query_row(
                "SELECT e.id, e.deck_id, e.published_version_id, v.version_no, e.slug, e.title,
                        e.summary, COALESCE(a.username, a.handle,
                             CASE WHEN d.kind = 'preset' THEN 'ManaBrew' END),
                        d.kind, d.preset_key, v.format,
                        v.commander_names, v.color_identity, v.card_count, v.snapshot_json,
                        e.cover_card_id, e.cover_card_name, e.status, e.published_at,
                        (SELECT count(*) FROM deckhub_favorites f
                         WHERE f.deckhub_entry_id = e.id),
                        EXISTS(SELECT 1 FROM deckhub_favorites f
                               WHERE f.deckhub_entry_id = e.id AND f.account_id = ?2),
                        COALESCE(d.account_id = ?2, 0), d.engines
                 FROM deckhub_entries e
                 JOIN decks d ON d.id = e.deck_id
                 LEFT JOIN accounts a ON a.id = d.account_id
                 JOIN deck_versions v ON v.id = e.published_version_id
                 WHERE (e.id = ?1 OR e.slug = ?1 COLLATE NOCASE
                        OR (d.kind = 'preset' AND d.preset_key = ?1 COLLATE NOCASE
                            AND e.status = 'published'))
                   AND (e.status = 'published'
                        OR (e.status = 'archived' AND d.kind = 'preset')
                        OR d.account_id = ?2)
                   AND (d.deleted_at IS NULL OR d.account_id = ?2)",
                params![entry_ref, viewer_account_id],
                |row| {
                    let entry = map_deckhub_entry_summary(row)?;
                    let snapshot_json: String = row.get(14)?;
                    let deck: Deck = serde_json::from_str(&snapshot_json).map_err(|error| {
                        rusqlite::Error::FromSqlConversionFailure(
                            14,
                            rusqlite::types::Type::Text,
                            Box::new(error),
                        )
                    })?;
                    Ok(DeckHubEntryDetail {
                        entry,
                        deck: public_deck(deck),
                    })
                },
            )
            .optional()?;
        match detail {
            Some(mut detail) => {
                detail.entry.tags = self.list_entry_tags(&detail.entry.id)?;
                Ok(Some(detail))
            }
            None => Ok(None),
        }
    }

    pub fn create_deckhub_entry(
        &self,
        account_id: &str,
        entry: &NewDeckHubEntry,
    ) -> SqlResult<Option<DeckHubEntryDetail>> {
        let source_exists = self.conn.query_row(
            "SELECT EXISTS(
                    SELECT 1
                 FROM decks d
                 JOIN deck_versions v ON v.deck_id = d.id
                 WHERE d.id = ?1 AND v.id = ?2 AND d.account_id = ?3 AND d.deleted_at IS NULL
                 )",
            params![entry.deck_id, entry.published_version_id, account_id],
            |row| row.get::<_, bool>(0),
        )?;
        if !source_exists {
            return Ok(None);
        }
        let id = uuid::Uuid::new_v4().to_string();
        let tx = self.conn.unchecked_transaction()?;
        let slug = unique_slug(&tx, &entry.title, &id)?;
        tx.execute(
            "INSERT INTO deckhub_entries
                (id, deck_id, published_version_id, slug, title, summary, cover_card_id,
                 cover_card_name, status, published_at, created_at, updated_at, publish_ip)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'published', ?9, ?9, ?9, ?10)",
            params![
                id,
                entry.deck_id,
                entry.published_version_id,
                slug,
                entry.title,
                entry.summary,
                entry.cover_card_id,
                entry.cover_card_name,
                entry.created_at,
                entry.publish_ip,
            ],
        )?;
        replace_entry_tags(&tx, &id, &entry.tags)?;
        tx.execute(
            "UPDATE decks SET visibility = 'public', updated_at = ?2 WHERE id = ?1",
            params![entry.deck_id, entry.created_at],
        )?;
        tx.commit()?;
        self.get_deckhub_entry(&id, Some(account_id))
    }

    pub fn update_deckhub_entry(
        &self,
        account_id: &str,
        entry_id: &str,
        update: &DeckHubEntryUpdate,
    ) -> SqlResult<DeleteOutcome> {
        let owner = self.deckhub_entry_owner(entry_id)?;
        match owner {
            None => Ok(DeleteOutcome::NotFound),
            Some(owner) if owner != account_id => Ok(DeleteOutcome::Forbidden),
            Some(_) => {
                let tx = self.conn.unchecked_transaction()?;
                tx.execute(
                    "UPDATE deckhub_entries
                     SET title = ?2, summary = ?3, cover_card_id = ?4,
                         cover_card_name = ?5, updated_at = ?6
                     WHERE id = ?1",
                    params![
                        entry_id,
                        update.title,
                        update.summary,
                        update.cover_card_id,
                        update.cover_card_name,
                        update.updated_at,
                    ],
                )?;
                replace_entry_tags(&tx, entry_id, &update.tags)?;
                tx.commit()?;
                Ok(DeleteOutcome::Deleted)
            }
        }
    }

    pub fn unpublish_deckhub_entry(
        &self,
        account_id: &str,
        entry_id: &str,
        now: &str,
    ) -> SqlResult<DeleteOutcome> {
        let owner = self.deckhub_entry_owner(entry_id)?;
        match owner {
            None => Ok(DeleteOutcome::NotFound),
            Some(owner) if owner != account_id => Ok(DeleteOutcome::Forbidden),
            Some(_) => {
                let tx = self.conn.unchecked_transaction()?;
                tx.execute(
                    "UPDATE deckhub_entries SET status = 'unlisted', updated_at = ?2 WHERE id = ?1",
                    params![entry_id, now],
                )?;
                update_deck_visibility(&tx, entry_id)?;
                tx.commit()?;
                Ok(DeleteOutcome::Deleted)
            }
        }
    }

    fn deckhub_entry_owner(&self, entry_id: &str) -> SqlResult<Option<String>> {
        self.conn
            .query_row(
                "SELECT d.account_id
                 FROM deckhub_entries e JOIN decks d ON d.id = e.deck_id
                 WHERE e.id = ?1 AND d.account_id IS NOT NULL",
                params![entry_id],
                |row| row.get(0),
            )
            .optional()
    }

    pub fn list_tags(&self) -> SqlResult<Vec<DeckHubTag>> {
        let mut stmt = self.conn.prepare(
            "SELECT t.id, t.name, t.slug
             FROM deckhub_tags t
             WHERE EXISTS(SELECT 1 FROM deckhub_entry_tags et
                          JOIN deckhub_entries e ON e.id = et.deckhub_entry_id
                          WHERE et.tag_id = t.id AND e.status = 'published')
             ORDER BY t.name COLLATE NOCASE ASC",
        )?;
        let rows = stmt.query_map([], map_deckhub_tag)?;
        rows.collect::<SqlResult<Vec<_>>>()
    }

    pub fn deckhub_facets(&self) -> SqlResult<DeckHubFacets> {
        let total = self.conn.query_row(
            "SELECT count(*) FROM deckhub_entries WHERE status = 'published'",
            [],
            |row| row.get(0),
        )?;
        let formats = {
            let mut stmt = self.conn.prepare(
                "SELECT v.format, v.format, count(*)
                 FROM deckhub_entries e
                 JOIN deck_versions v ON v.id = e.published_version_id
                 WHERE e.status = 'published' AND v.format IS NOT NULL
                 GROUP BY v.format ORDER BY count(*) DESC, v.format ASC",
            )?;
            let rows = stmt
                .query_map([], map_deckhub_facet)?
                .collect::<SqlResult<Vec<_>>>()?;
            rows
        };
        let colors = {
            let mut stmt = self.conn.prepare(
                "SELECT v.color_identity, v.color_identity, count(*)
                 FROM deckhub_entries e
                 JOIN deck_versions v ON v.id = e.published_version_id
                 WHERE e.status = 'published'
                 GROUP BY v.color_identity ORDER BY count(*) DESC, v.color_identity ASC",
            )?;
            let rows = stmt
                .query_map([], map_deckhub_facet)?
                .collect::<SqlResult<Vec<_>>>()?;
            rows
        };
        let tags = {
            let mut stmt = self.conn.prepare(
                "SELECT t.slug, t.name, count(*)
                 FROM deckhub_tags t
                 JOIN deckhub_entry_tags et ON et.tag_id = t.id
                 JOIN deckhub_entries e ON e.id = et.deckhub_entry_id
                 WHERE e.status = 'published'
                 GROUP BY t.id ORDER BY count(*) DESC, t.name COLLATE NOCASE ASC",
            )?;
            let rows = stmt
                .query_map([], map_deckhub_facet)?
                .collect::<SqlResult<Vec<_>>>()?;
            rows
        };
        Ok(DeckHubFacets {
            total,
            formats,
            colors,
            tags,
        })
    }

    fn list_entry_tags(&self, entry_id: &str) -> SqlResult<Vec<DeckHubTag>> {
        let mut stmt = self.conn.prepare(
            "SELECT t.id, t.name, t.slug
             FROM deckhub_tags t
             JOIN deckhub_entry_tags et ON et.tag_id = t.id
             WHERE et.deckhub_entry_id = ?1
             ORDER BY t.name COLLATE NOCASE ASC",
        )?;
        let rows = stmt.query_map(params![entry_id], map_deckhub_tag)?;
        rows.collect::<SqlResult<Vec<_>>>()
    }

    fn attach_entry_tags(&self, entries: &mut [DeckHubEntrySummary]) -> SqlResult<()> {
        if entries.is_empty() {
            return Ok(());
        }
        let placeholders = (1..=entries.len())
            .map(|index| format!("?{index}"))
            .collect::<Vec<_>>()
            .join(",");
        let sql = format!(
            "SELECT et.deckhub_entry_id, t.id, t.name, t.slug
             FROM deckhub_entry_tags et
             JOIN deckhub_tags t ON t.id = et.tag_id
             WHERE et.deckhub_entry_id IN ({placeholders})
             ORDER BY t.name COLLATE NOCASE ASC"
        );
        let ids = entries
            .iter()
            .map(|entry| entry.id.as_str())
            .collect::<Vec<_>>();
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(ids), |row| {
            Ok((
                row.get::<_, String>(0)?,
                DeckHubTag {
                    id: row.get(1)?,
                    name: row.get(2)?,
                    slug: row.get(3)?,
                },
            ))
        })?;
        let mut tags = BTreeMap::<String, Vec<DeckHubTag>>::new();
        for row in rows {
            let (entry_id, tag) = row?;
            tags.entry(entry_id).or_default().push(tag);
        }
        for entry in entries {
            entry.tags = tags.remove(&entry.id).unwrap_or_default();
        }
        Ok(())
    }

    pub fn set_favorite(
        &self,
        account_id: &str,
        entry_id: &str,
        favorite: bool,
        now: &str,
    ) -> SqlResult<Option<FavoriteResponse>> {
        let exists: bool = self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM deckhub_entries
                           WHERE id = ?1 AND status = 'published')",
            params![entry_id],
            |row| row.get(0),
        )?;
        if !exists {
            return Ok(None);
        }
        if favorite {
            self.conn.execute(
                "INSERT OR IGNORE INTO deckhub_favorites
                    (account_id, deckhub_entry_id, created_at)
                 VALUES (?1, ?2, ?3)",
                params![account_id, entry_id, now],
            )?;
        } else {
            self.conn.execute(
                "DELETE FROM deckhub_favorites WHERE account_id = ?1 AND deckhub_entry_id = ?2",
                params![account_id, entry_id],
            )?;
        }
        let favorite_count = self.conn.query_row(
            "SELECT count(*) FROM deckhub_favorites WHERE deckhub_entry_id = ?1",
            params![entry_id],
            |row| row.get(0),
        )?;
        Ok(Some(FavoriteResponse {
            favorite_count,
            favorited: favorite,
        }))
    }

    pub fn list_top_deck_buckets(&self) -> SqlResult<Vec<TopDeckBucket>> {
        let mut stmt = self.conn.prepare(
            "SELECT key, label, scope,
                    (SELECT count(*) FROM top_deck_snapshots s
                      WHERE s.bucket_id = b.id
                        AND s.snapshot_date = b.latest_snapshot_date)
             FROM top_deck_buckets b
             ORDER BY CASE key
                 WHEN 'trending' THEN 0
                 WHEN 'rising' THEN 1
                 WHEN 'win-rate' THEN 2
                 WHEN 'commander' THEN 3
                 WHEN 'favorites' THEN 4
                 WHEN 'new-notable' THEN 5
                 WHEN 'staff-picks' THEN 6
                 ELSE 7
             END, label COLLATE NOCASE ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(TopDeckBucket {
                key: row.get(0)?,
                label: row.get(1)?,
                scope: row.get(2)?,
                entry_count: row.get(3)?,
            })
        })?;
        rows.collect::<SqlResult<Vec<_>>>()
    }

    pub fn get_top_deck_snapshot(
        &self,
        bucket_key: &str,
        requested_date: Option<&str>,
        viewer_account_id: Option<&str>,
    ) -> SqlResult<Option<TopDeckSnapshot>> {
        let bucket = self
            .conn
            .query_row(
                "SELECT id, latest_snapshot_date, key, label, scope,
                        (SELECT count(*) FROM top_deck_snapshots s
                          WHERE s.bucket_id = b.id
                            AND s.snapshot_date = b.latest_snapshot_date)
                 FROM top_deck_buckets b WHERE key = ?1 COLLATE NOCASE",
                params![bucket_key],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        TopDeckBucket {
                            key: row.get(2)?,
                            label: row.get(3)?,
                            scope: row.get(4)?,
                            entry_count: row.get(5)?,
                        },
                    ))
                },
            )
            .optional()?;
        let Some((bucket_id, latest_snapshot_date, bucket)) = bucket else {
            return Ok(None);
        };
        let snapshot_date = match requested_date {
            Some(date) => Some(date.to_string()),
            None => latest_snapshot_date,
        };
        let Some(snapshot_date) = snapshot_date else {
            return Ok(Some(TopDeckSnapshot {
                bucket,
                snapshot_date: None,
                entries: Vec::new(),
            }));
        };
        let ranked = {
            let mut stmt = self.conn.prepare(
                "SELECT deckhub_entry_id, rank, score, reason
                 FROM top_deck_snapshots
                 WHERE bucket_id = ?1 AND snapshot_date = ?2
                 ORDER BY rank ASC",
            )?;
            let rows = stmt.query_map(params![bucket_id, snapshot_date], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, u32>(1)?,
                    row.get::<_, Option<f64>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            })?;
            rows.collect::<SqlResult<Vec<_>>>()?
        };
        let mut entries = Vec::with_capacity(ranked.len());
        for (entry_id, rank, score, reason) in ranked {
            if let Some(detail) = self.get_deckhub_entry(&entry_id, viewer_account_id)? {
                entries.push(TopDeckSnapshotEntry {
                    rank,
                    score,
                    reason,
                    entry: detail.entry,
                });
            }
        }
        Ok(Some(TopDeckSnapshot {
            bucket,
            snapshot_date: Some(snapshot_date),
            entries,
        }))
    }

    pub fn replace_top_deck_snapshot(
        &self,
        bucket_key: &str,
        snapshot_date: &str,
        entries: &[AdminTopDeckSnapshotEntry],
        now: &str,
    ) -> SqlResult<ReplaceSnapshotOutcome> {
        let bucket_id = self
            .conn
            .query_row(
                "SELECT id FROM top_deck_buckets WHERE key = ?1 COLLATE NOCASE",
                params![bucket_key],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        let Some(bucket_id) = bucket_id else {
            return Ok(ReplaceSnapshotOutcome::BucketNotFound);
        };
        let tx = self.conn.unchecked_transaction()?;
        for entry in entries {
            let published = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM deckhub_entries
                               WHERE id = ?1 AND status = 'published')",
                params![entry.deckhub_entry_id],
                |row| row.get::<_, bool>(0),
            )?;
            if !published {
                return Ok(ReplaceSnapshotOutcome::EntryUnavailable);
            }
        }
        tx.execute(
            "DELETE FROM top_deck_snapshots WHERE bucket_id = ?1 AND snapshot_date = ?2",
            params![bucket_id, snapshot_date],
        )?;
        for entry in entries {
            tx.execute(
                "INSERT INTO top_deck_snapshots
                    (id, bucket_id, deckhub_entry_id, rank, score, reason,
                     snapshot_date, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    bucket_id,
                    entry.deckhub_entry_id,
                    entry.rank,
                    entry.score,
                    entry.reason,
                    snapshot_date,
                    now,
                ],
            )?;
        }
        tx.execute(
            "UPDATE top_deck_buckets SET latest_snapshot_date = ?2 WHERE id = ?1",
            params![bucket_id, snapshot_date],
        )?;
        tx.commit()?;
        Ok(ReplaceSnapshotOutcome::Replaced)
    }

    pub fn create_account(&self, account: &AccountRow) -> SqlResult<()> {
        self.conn.execute(
            "INSERT INTO accounts
                (id, handle, handle_set, created_at, username, display_name, updated_at, qualification)
             VALUES (?1, ?2, ?3, ?4, ?2, ?2, ?4, ?5)",
            params![
                account.id,
                account.handle,
                account.handle_set as i64,
                account.created_at,
                account.qualification
            ],
        )?;
        Ok(())
    }

    pub fn get_account(&self, id: &str) -> SqlResult<Option<AccountRow>> {
        self.conn
            .query_row(
                "SELECT id, handle, handle_set, created_at, avatar_asset_id, qualification
                 FROM accounts WHERE id = ?1",
                params![id],
                |row| map_account(row, self.asset_base_url.as_deref()),
            )
            .optional()
    }

    pub fn handle_is_maintainer(&self, handle: &str) -> SqlResult<bool> {
        self.conn
            .query_row(
                "SELECT 1 FROM accounts
                 WHERE handle = ?1 COLLATE NOCASE AND qualification = 'maintainer' LIMIT 1",
                params![handle],
                |_| Ok(()),
            )
            .optional()
            .map(|row| row.is_some())
    }

    pub fn handle_exists(&self, handle: &str) -> SqlResult<bool> {
        self.conn
            .query_row(
                "SELECT 1 FROM accounts WHERE handle = ?1 COLLATE NOCASE LIMIT 1",
                params![handle],
                |_| Ok(()),
            )
            .optional()
            .map(|row| row.is_some())
    }

    pub fn update_handle(&self, id: &str, handle: &str) -> SqlResult<HandleOutcome> {
        let result = self.conn.execute(
            "UPDATE accounts
             SET handle = ?2,
                 username = ?2,
                 display_name = CASE WHEN display_name = handle THEN ?2 ELSE display_name END,
                 handle_set = 1,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![id, handle],
        );
        match result {
            Ok(_) => Ok(HandleOutcome::Updated),
            Err(error) if is_unique_violation(&error) => Ok(HandleOutcome::Conflict),
            Err(error) => Err(error),
        }
    }

    pub fn insert_identity(
        &self,
        account_id: &str,
        provider: &str,
        provider_user_id: &str,
        email: Option<&str>,
        email_verified: bool,
        now: &str,
    ) -> SqlResult<()> {
        self.conn.execute(
            "INSERT INTO identities (id, account_id, provider, provider_user_id, email,
                email_verified, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                uuid::Uuid::new_v4().to_string(),
                account_id,
                provider,
                provider_user_id,
                email,
                email_verified as i64,
                now
            ],
        )?;
        if email_verified {
            self.conn.execute(
                "UPDATE accounts
                 SET email = COALESCE(email, ?2),
                     updated_at = CASE WHEN email IS NULL THEN ?3 ELSE updated_at END
                 WHERE id = ?1
                   AND NOT EXISTS (
                       SELECT 1 FROM accounts other
                       WHERE other.id != ?1
                         AND other.email = ?2 COLLATE NOCASE
                   )",
                params![account_id, email, now],
            )?;
        }
        Ok(())
    }

    pub fn identity_by_provider(
        &self,
        provider: &str,
        provider_user_id: &str,
    ) -> SqlResult<Option<IdentityRow>> {
        self.conn
            .query_row(
                "SELECT account_id, provider, email FROM identities
                 WHERE provider = ?1 AND provider_user_id = ?2",
                params![provider, provider_user_id],
                map_identity,
            )
            .optional()
    }

    pub fn account_id_by_verified_email(&self, email: &str) -> SqlResult<Option<String>> {
        self.conn
            .query_row(
                "SELECT account_id FROM identities
                 WHERE email = ?1 COLLATE NOCASE AND email_verified = 1
                 ORDER BY created_at ASC LIMIT 1",
                params![email],
                |row| row.get(0),
            )
            .optional()
    }

    pub fn list_identities(&self, account_id: &str) -> SqlResult<Vec<IdentityRow>> {
        let mut stmt = self.conn.prepare(
            "SELECT account_id, provider, email FROM identities
             WHERE account_id = ?1 ORDER BY created_at ASC",
        )?;
        let identities = stmt
            .query_map(params![account_id], map_identity)?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(identities)
    }

    pub fn delete_identity(&self, account_id: &str, provider: &str) -> SqlResult<bool> {
        let tx = self.conn.unchecked_transaction()?;
        let changed = tx.execute(
            "DELETE FROM identities WHERE account_id = ?1 AND provider = ?2",
            params![account_id, provider],
        )?;
        if changed > 0 {
            tx.execute(
                "UPDATE accounts
                 SET email = (
                        SELECT i.email FROM identities i
                        WHERE i.account_id = ?1 AND i.email_verified = 1 AND i.email IS NOT NULL
                          AND NOT EXISTS (
                              SELECT 1 FROM accounts other
                              WHERE other.id != ?1 AND other.email = i.email COLLATE NOCASE
                          )
                        ORDER BY i.created_at ASC LIMIT 1
                     ),
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ?1",
                params![account_id],
            )?;
        }
        tx.commit()?;
        Ok(changed > 0)
    }

    // Publications outlive their author: the decks behind them lose their owner
    // instead of being deleted, so Community entries and ranking snapshots resolve.
    pub fn delete_account(&self, account_id: &str) -> SqlResult<()> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM paper_decks WHERE account_id = ?1",
            params![account_id],
        )?;
        tx.execute(
            "DELETE FROM deckhub_entries
             WHERE EXISTS (
                       SELECT 1 FROM decks d
                       WHERE d.id = deckhub_entries.deck_id AND d.account_id = ?1
                         AND (deckhub_entries.status != 'published'
                              OR d.deleted_at IS NOT NULL)
                   )
               AND NOT EXISTS (
                       SELECT 1 FROM top_deck_snapshots s
                       WHERE s.deckhub_entry_id = deckhub_entries.id
                   )",
            params![account_id],
        )?;
        tx.execute(
            "DELETE FROM deck_versions
             WHERE EXISTS (
                       SELECT 1 FROM decks d
                       WHERE d.id = deck_versions.deck_id AND d.account_id = ?1
                   )
               AND NOT EXISTS (
                       SELECT 1 FROM deckhub_entries e
                       WHERE e.published_version_id = deck_versions.id
                   )",
            params![account_id],
        )?;
        tx.execute(
            "UPDATE deckhub_entries SET publish_ip = NULL
             WHERE deck_id IN (SELECT id FROM decks WHERE account_id = ?1)",
            params![account_id],
        )?;
        tx.execute(
            "UPDATE decks SET account_id = NULL
             WHERE account_id = ?1
               AND EXISTS (SELECT 1 FROM deckhub_entries e WHERE e.deck_id = decks.id)",
            params![account_id],
        )?;
        tx.execute(
            "DELETE FROM decks WHERE account_id = ?1",
            params![account_id],
        )?;
        // Offline play keys seats by handle, not account id, so erasure reaches
        // them by name. The rows stay: deleting an account must not rewrite
        // games/day.
        let handle: Option<String> = tx
            .query_row(
                "SELECT handle FROM accounts WHERE id = ?1",
                params![account_id],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(handle) = handle {
            tx.execute(
                "UPDATE offline_play_seats SET username = ?1 WHERE username = ?2",
                params![ERASED_USERNAME, handle],
            )?;
            tx.execute(
                "UPDATE offline_play_games SET winner = ?1 WHERE winner = ?2",
                params![ERASED_USERNAME, handle],
            )?;
            tx.execute(
                "UPDATE offline_play_games
                 SET conceded = (
                     SELECT json_group_array(
                         CASE WHEN value = ?2 THEN ?1 ELSE value END
                     )
                     FROM json_each(offline_play_games.conceded)
                 )
                 WHERE EXISTS (
                     SELECT 1 FROM json_each(offline_play_games.conceded)
                     WHERE value = ?2
                 )",
                params![ERASED_USERNAME, handle],
            )?;
            let quoted = serde_json::to_string(&handle).unwrap_or_default();
            let erased = serde_json::to_string(ERASED_USERNAME).unwrap_or_default();
            tx.execute(
                "UPDATE relay_events SET payload = replace(payload, ?2, ?1)
                 WHERE instr(payload, ?2) > 0",
                params![erased, quoted],
            )?;
        }
        tx.execute("DELETE FROM accounts WHERE id = ?1", params![account_id])?;
        tx.commit()
    }

    pub fn reserve_asset(&self, reservation: AssetReservation) -> SqlResult<ReserveAssetOutcome> {
        let tx = self.conn.unchecked_transaction()?;
        let (used_bytes, quota_bytes) =
            asset_usage(&tx, reservation.account_id, reservation.default_quota_bytes)?;
        if used_bytes.saturating_add(reservation.byte_size) > quota_bytes {
            return Ok(ReserveAssetOutcome::QuotaExceeded {
                used_bytes,
                quota_bytes,
            });
        }
        tx.execute(
            "INSERT INTO account_assets
                (id, account_id, kind, byte_size, state, expires_at, created_at)
             VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6)",
            params![
                reservation.asset_id,
                reservation.account_id,
                reservation.kind.as_str(),
                reservation.byte_size,
                reservation.expires_at,
                reservation.now,
            ],
        )?;
        tx.commit()?;
        Ok(ReserveAssetOutcome::Reserved)
    }

    pub fn account_assets(
        &self,
        account_id: &str,
        default_quota_bytes: u64,
    ) -> SqlResult<(Vec<AssetRow>, AssetQuota)> {
        let assets = self
            .conn
            .prepare(
                "SELECT id, kind, byte_size, state, created_at
                 FROM account_assets WHERE account_id = ?1 ORDER BY created_at DESC",
            )?
            .query_map(params![account_id], map_asset_row)?
            .collect::<SqlResult<Vec<_>>>()?;
        let (used_bytes, quota_bytes) = asset_usage(&self.conn, account_id, default_quota_bytes)?;
        Ok((
            assets,
            AssetQuota {
                used_bytes,
                quota_bytes,
            },
        ))
    }

    pub fn account_asset_kinds(&self, account_id: &str) -> SqlResult<Vec<(String, AssetKind)>> {
        self.conn
            .prepare("SELECT id, kind FROM account_assets WHERE account_id = ?1")?
            .query_map(params![account_id], map_asset_ref)?
            .collect()
    }

    pub fn delete_account_asset(&self, account_id: &str, asset_id: &str) -> SqlResult<bool> {
        let deleted = self.conn.execute(
            "DELETE FROM account_assets WHERE id = ?1 AND account_id = ?2",
            params![asset_id, account_id],
        )?;
        Ok(deleted > 0)
    }

    pub fn pending_assets(&self, limit: u32) -> SqlResult<Vec<PendingAsset>> {
        self.conn
            .prepare(
                "SELECT id, account_id, kind, expires_at FROM account_assets
                 WHERE state = 'pending'
                 ORDER BY expires_at ASC LIMIT ?1",
            )?
            .query_map(params![limit], |row| {
                let kind: String = row.get(2)?;
                Ok(PendingAsset {
                    id: row.get(0)?,
                    account_id: row.get(1)?,
                    kind: AssetKind::parse(&kind).ok_or_else(|| column_domain_error(2, &kind))?,
                    expires_at: row.get(3)?,
                })
            })?
            .collect()
    }

    pub fn confirm_pending_asset(&self, asset_id: &str, byte_size: u64) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE account_assets SET state = 'active', expires_at = NULL, byte_size = ?2
             WHERE id = ?1 AND state = 'pending'",
            params![asset_id, byte_size],
        )?;
        Ok(())
    }

    pub fn discard_pending_asset(&self, asset_id: &str) -> SqlResult<()> {
        self.conn.execute(
            "DELETE FROM account_assets WHERE id = ?1 AND state = 'pending'",
            params![asset_id],
        )?;
        Ok(())
    }

    pub fn set_account_avatar_asset(
        &self,
        account_id: &str,
        asset_id: Option<&str>,
    ) -> SqlResult<bool> {
        let tx = self.conn.unchecked_transaction()?;
        if let Some(asset_id) = asset_id {
            if !activate_asset(&tx, account_id, asset_id, AssetKind::Avatar)? {
                return Ok(false);
            }
        }
        tx.execute(
            "UPDATE accounts SET avatar_asset_id = ?2 WHERE id = ?1",
            params![account_id, asset_id],
        )?;
        tx.commit()?;
        Ok(true)
    }

    pub fn owned_asset_kind(
        &self,
        account_id: &str,
        asset_id: &str,
    ) -> SqlResult<Option<AssetKind>> {
        self.conn
            .query_row(
                "SELECT kind FROM account_assets WHERE id = ?1 AND account_id = ?2",
                params![asset_id, account_id],
                |row| {
                    let kind: String = row.get(0)?;
                    AssetKind::parse(&kind).ok_or_else(|| column_domain_error(0, &kind))
                },
            )
            .optional()
    }

    pub fn export_account(&self, account_id: &str, now: &str) -> SqlResult<AccountExport> {
        let account = self.conn.query_row(
            "SELECT id, handle, handle_set, username, display_name, email, avatar_url,
                    created_at, updated_at, avatar_asset_id
             FROM accounts WHERE id = ?1",
            params![account_id],
            |row| {
                Ok(AccountExportProfile {
                    account: AuthAccount {
                        id: row.get(0)?,
                        handle: row.get(1)?,
                        handle_pending: row.get::<_, i64>(2)? == 0,
                        created_at: row.get(7)?,
                        avatar_asset_id: row.get(9)?,
                        avatar_url: None,
                    },
                    username: row.get(3)?,
                    display_name: row.get(4)?,
                    email: row.get(5)?,
                    provider_avatar_url: row.get(6)?,
                    updated_at: row.get(8)?,
                })
            },
        )?;

        let identities = self
            .conn
            .prepare(
                "SELECT provider, email, provider_user_id, email_verified, created_at
                 FROM identities WHERE account_id = ?1 ORDER BY created_at ASC",
            )?
            .query_map(params![account_id], |row| {
                Ok(AccountExportIdentity {
                    identity: AuthIdentity {
                        provider: row.get(0)?,
                        email: row.get(1)?,
                    },
                    provider_user_id: row.get(2)?,
                    email_verified: row.get::<_, i64>(3)? != 0,
                    created_at: row.get(4)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;

        let sessions = self
            .conn
            .prepare(
                "SELECT created_at, expires_at FROM sessions
                 WHERE account_id = ?1 ORDER BY created_at ASC",
            )?
            .query_map(params![account_id], |row| {
                Ok(AccountExportSession {
                    created_at: row.get(0)?,
                    expires_at: row.get(1)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;

        let mut versions: BTreeMap<String, Vec<DeckVersionDetail>> = BTreeMap::new();
        let rows = self
            .conn
            .prepare(
                "SELECT v.deck_id, v.id, v.version_no, v.notes,
                        EXISTS(SELECT 1 FROM deckhub_entries e
                               WHERE e.published_version_id = v.id AND e.status != 'archived'),
                        v.created_at, v.snapshot_json
                 FROM deck_versions v JOIN decks d ON d.id = v.deck_id
                 WHERE d.account_id = ?1
                 ORDER BY v.deck_id ASC, v.version_no ASC",
            )?
            .query_map(params![account_id], |row| {
                let snapshot_json: String = row.get(6)?;
                let deck = serde_json::from_str(&snapshot_json).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        6,
                        rusqlite::types::Type::Text,
                        Box::new(error),
                    )
                })?;
                Ok((
                    row.get::<_, String>(0)?,
                    DeckVersionDetail {
                        summary: DeckVersionSummary {
                            id: row.get(1)?,
                            version_no: row.get(2)?,
                            notes: row.get(3)?,
                            published: row.get(4)?,
                            created_at: row.get(5)?,
                        },
                        deck,
                    },
                ))
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        for (deck_id, version) in rows {
            versions.entry(deck_id).or_default().push(version);
        }

        let decks = self
            .conn
            .prepare(
                "SELECT d.id, d.name, d.format, d.description, d.visibility,
                        v.id, v.version_no,
                        (SELECT count(*) FROM deckhub_entries e
                         WHERE e.deck_id = d.id AND e.status != 'archived'),
                        source.preset_key, d.created_at, d.updated_at, d.deleted_at
                 FROM decks d
                 LEFT JOIN decks source ON source.id = d.derived_from_deck_id
                 JOIN deck_versions v ON v.deck_id = d.id
                    AND v.version_no = (
                        SELECT max(latest.version_no) FROM deck_versions latest
                        WHERE latest.deck_id = d.id
                    )
                 WHERE d.account_id = ?1
                 ORDER BY d.created_at ASC",
            )?
            .query_map(params![account_id], |row| {
                let summary = map_account_deck_summary(row)?;
                Ok(AccountExportDeck {
                    deleted_at: row.get(11)?,
                    versions: versions.remove(&summary.id).unwrap_or_default(),
                    summary,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;

        let publications = self
            .conn
            .prepare(
                "SELECT e.id, e.deck_id, e.published_version_id, e.slug, e.title, e.summary,
                        e.status, e.published_at, e.created_at,
                        (SELECT count(*) FROM deck_play_reports r
                         WHERE r.deckhub_entry_id = e.id),
                        (SELECT count(*) FROM deck_play_reports r
                         WHERE r.deckhub_entry_id = e.id AND r.won = 1)
                 FROM deckhub_entries e JOIN decks d ON d.id = e.deck_id
                 WHERE d.account_id = ?1
                 ORDER BY e.created_at ASC",
            )?
            .query_map(params![account_id], |row| {
                Ok(AccountExportPublication {
                    id: row.get(0)?,
                    deck_id: row.get(1)?,
                    published_version_id: row.get(2)?,
                    slug: row.get(3)?,
                    title: row.get(4)?,
                    summary: row.get(5)?,
                    status: row.get(6)?,
                    published_at: row.get(7)?,
                    created_at: row.get(8)?,
                    play_count: row.get(9)?,
                    win_count: row.get(10)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;

        let favorites = self
            .conn
            .prepare(
                "SELECT f.deckhub_entry_id, e.slug, e.title, f.created_at
                 FROM deckhub_favorites f
                 JOIN deckhub_entries e ON e.id = f.deckhub_entry_id
                 WHERE f.account_id = ?1 ORDER BY f.created_at ASC",
            )?
            .query_map(params![account_id], |row| {
                Ok(AccountExportFavorite {
                    deckhub_entry_id: row.get(0)?,
                    slug: row.get(1)?,
                    title: row.get(2)?,
                    created_at: row.get(3)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;

        Ok(AccountExport {
            exported_at: now.to_string(),
            account,
            identities,
            sessions,
            decks,
            publications,
            favorites,
            collection: self.collection_snapshot(account_id)?,
        })
    }

    pub fn insert_session(
        &self,
        token_hash: &str,
        account_id: &str,
        now: &str,
        expires_at: &str,
    ) -> SqlResult<()> {
        self.conn
            .execute("DELETE FROM sessions WHERE expires_at <= ?1", params![now])?;
        self.conn.execute(
            "INSERT INTO sessions (token_hash, account_id, created_at, expires_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![token_hash, account_id, now, expires_at],
        )?;
        Ok(())
    }

    pub fn session_account(&self, token_hash: &str, now: &str) -> SqlResult<Option<AccountRow>> {
        self.conn
            .query_row(
                "SELECT a.id, a.handle, a.handle_set, a.created_at, a.avatar_asset_id, a.qualification
                 FROM sessions s JOIN accounts a ON a.id = s.account_id
                 WHERE s.token_hash = ?1 AND s.expires_at > ?2",
                params![token_hash, now],
                |row| map_account(row, self.asset_base_url.as_deref()),
            )
            .optional()
    }

    pub fn extend_session(
        &self,
        token_hash: &str,
        threshold: &str,
        expires_at: &str,
    ) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE sessions SET expires_at = ?3
             WHERE token_hash = ?1 AND expires_at < ?2",
            params![token_hash, threshold, expires_at],
        )?;
        Ok(())
    }

    pub fn delete_session(&self, token_hash: &str) -> SqlResult<()> {
        self.conn.execute(
            "DELETE FROM sessions WHERE token_hash = ?1",
            params![token_hash],
        )?;
        Ok(())
    }

    pub fn insert_login_token(
        &self,
        code_hash: &str,
        email: &str,
        now: &str,
        expires_at: &str,
        request_ip: &str,
    ) -> SqlResult<()> {
        self.conn.execute(
            "DELETE FROM login_tokens WHERE expires_at <= ?1",
            params![now],
        )?;
        self.conn.execute(
            "INSERT OR REPLACE INTO login_tokens (code_hash, email, attempts, created_at,
                expires_at, request_ip)
             VALUES (?1, ?2, 0, ?3, ?4, ?5)",
            params![code_hash, email, now, expires_at, request_ip],
        )?;
        Ok(())
    }

    pub fn login_tokens_since(&self, email: &str, since: &str) -> SqlResult<u32> {
        self.conn.query_row(
            "SELECT count(*) FROM login_tokens
             WHERE email = ?1 COLLATE NOCASE AND created_at >= ?2",
            params![email, since],
            |row| row.get(0),
        )
    }

    pub fn delete_login_token(&self, code_hash: &str) -> SqlResult<()> {
        self.conn.execute(
            "DELETE FROM login_tokens WHERE code_hash = ?1",
            params![code_hash],
        )?;
        Ok(())
    }

    pub fn take_login_code(
        &self,
        email: &str,
        code_hash: &str,
        now: &str,
    ) -> SqlResult<LoginCodeOutcome> {
        let matched = self.conn.execute(
            "DELETE FROM login_tokens
             WHERE email = ?1 COLLATE NOCASE AND code_hash = ?2 AND expires_at > ?3",
            params![email, code_hash, now],
        )?;
        if matched > 0 {
            return Ok(LoginCodeOutcome::Verified);
        }
        self.conn.execute(
            "UPDATE login_tokens SET attempts = attempts + 1
             WHERE email = ?1 COLLATE NOCASE AND expires_at > ?2",
            params![email, now],
        )?;
        self.conn.execute(
            "DELETE FROM login_tokens WHERE email = ?1 COLLATE NOCASE AND attempts >= 5",
            params![email],
        )?;
        Ok(LoginCodeOutcome::Invalid)
    }

    pub fn insert_oauth_state(&self, state: &NewOAuthState) -> SqlResult<()> {
        self.conn.execute(
            "DELETE FROM oauth_states WHERE expires_at <= ?1",
            params![state.created_at],
        )?;
        self.conn.execute(
            "INSERT INTO oauth_states (state_hash, provider, mode, client, link_account_id,
                return_to, created_at, expires_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                state.state_hash,
                state.provider,
                state.mode,
                state.client,
                state.link_account_id,
                state.return_to,
                state.created_at,
                state.expires_at
            ],
        )?;
        Ok(())
    }

    pub fn take_oauth_state(
        &self,
        state_hash: &str,
        now: &str,
    ) -> SqlResult<Option<OAuthStateRow>> {
        let row = self
            .conn
            .query_row(
                "SELECT provider, mode, client, link_account_id, return_to
                 FROM oauth_states WHERE state_hash = ?1 AND expires_at > ?2",
                params![state_hash, now],
                |row| {
                    Ok(OAuthStateRow {
                        provider: row.get(0)?,
                        mode: row.get(1)?,
                        client: row.get(2)?,
                        link_account_id: row.get(3)?,
                        return_to: row.get(4)?,
                    })
                },
            )
            .optional()?;
        self.conn.execute(
            "DELETE FROM oauth_states WHERE state_hash = ?1",
            params![state_hash],
        )?;
        Ok(row)
    }

    pub fn insert_auth_code(
        &self,
        code_hash: &str,
        account_id: &str,
        now: &str,
        expires_at: &str,
    ) -> SqlResult<()> {
        self.conn.execute(
            "DELETE FROM auth_codes WHERE expires_at <= ?1",
            params![now],
        )?;
        self.conn.execute(
            "INSERT INTO auth_codes (code_hash, account_id, created_at, expires_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![code_hash, account_id, now, expires_at],
        )?;
        Ok(())
    }

    pub fn take_auth_code(&self, code_hash: &str, now: &str) -> SqlResult<Option<String>> {
        let account_id: Option<String> = self
            .conn
            .query_row(
                "SELECT account_id FROM auth_codes WHERE code_hash = ?1 AND expires_at > ?2",
                params![code_hash, now],
                |row| row.get(0),
            )
            .optional()?;
        self.conn.execute(
            "DELETE FROM auth_codes WHERE code_hash = ?1",
            params![code_hash],
        )?;
        Ok(account_id)
    }
}

struct AnalyticsDeckPlay {
    game_id: String,
    username: String,
    deckhub_entry_id: String,
    deck_fingerprint: String,
    format: Option<String>,
    played_at: String,
    completed_game: bool,
    winner: Option<String>,
}

fn collection_snapshot(conn: &Connection, account_id: &str) -> SqlResult<CardCollection> {
    let version = conn
        .query_row(
            "SELECT version FROM card_collection_versions WHERE account_id = ?1",
            params![account_id],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or_default();
    let cards = conn
        .prepare(
            "SELECT card_key, quantity FROM card_collection WHERE account_id = ?1 ORDER BY card_key",
        )?
        .query_map(params![account_id], |row| {
            Ok(CardCollectionEntry {
                card_key: row.get(0)?,
                quantity: row.get(1)?,
            })
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    let paper_deck_ids = conn
        .prepare("SELECT deck_id FROM paper_decks WHERE account_id = ?1 ORDER BY deck_id")?
        .query_map(params![account_id], |row| row.get(0))?
        .collect::<SqlResult<Vec<String>>>()?;
    let assignments = conn
        .prepare(
            "SELECT deck_id, card_key, zone, quantity FROM paper_deck_cards
             WHERE account_id = ?1 ORDER BY deck_id, card_key, zone",
        )?
        .query_map(params![account_id], |row| {
            let zone: String = row.get(2)?;
            Ok(PaperAssignment {
                deck_id: row.get(0)?,
                card_key: row.get(1)?,
                zone: match zone.as_str() {
                    "main" => PaperZone::Main,
                    "sideboard" => PaperZone::Sideboard,
                    "commander" => PaperZone::Commander,
                    "companion" => PaperZone::Companion,
                    _ => return Err(column_domain_error(2, &zone)),
                },
                quantity: row.get(3)?,
            })
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    Ok(CardCollection {
        version: Some(version),
        cards,
        paper_deck_ids: Some(paper_deck_ids),
        assignments: Some(assignments),
    })
}

fn advance_collection_version(
    tx: &Transaction<'_>,
    account_id: &str,
    expected_version: Option<u32>,
) -> Result<u32, CollectionError> {
    tx.execute(
        "INSERT INTO card_collection_versions (account_id, version) VALUES (?1, 0)
         ON CONFLICT (account_id) DO NOTHING",
        params![account_id],
    )?;
    let current: u32 = tx.query_row(
        "SELECT version FROM card_collection_versions WHERE account_id = ?1",
        params![account_id],
        |row| row.get(0),
    )?;
    if expected_version.is_some_and(|version| version != current) {
        return Err(CollectionError::Conflict);
    }
    let next = current.checked_add(1).ok_or_else(|| {
        CollectionError::Invalid("This collection has reached its version limit.".into())
    })?;
    if tx.execute(
        "UPDATE card_collection_versions SET version = ?3 WHERE account_id = ?1 AND version = ?2",
        params![account_id, current, next],
    )? == 0
    {
        return Err(CollectionError::Conflict);
    }
    Ok(next)
}

fn write_inventory(
    tx: &Transaction<'_>,
    account_id: &str,
    cards: &[(String, u32)],
) -> Result<(), CollectionError> {
    if cards.len() > MAX_COLLECTION_ENTRIES {
        return Err(CollectionError::Invalid(
            "Too many collection entries.".into(),
        ));
    }
    let mut keys = BTreeSet::new();
    for (key, _) in cards {
        if key.is_empty() || key.len() > 200 {
            return Err(CollectionError::Invalid(
                "Invalid collection card key.".into(),
            ));
        }
        if !keys.insert(key.as_str()) {
            return Err(CollectionError::Invalid(format!(
                "Collection printing '{key}' appears more than once."
            )));
        }
    }
    let mut upsert = tx.prepare(
        "INSERT INTO card_collection (account_id, card_key, quantity) VALUES (?1, ?2, ?3)
         ON CONFLICT (account_id, card_key) DO UPDATE SET quantity = excluded.quantity",
    )?;
    let mut delete =
        tx.prepare("DELETE FROM card_collection WHERE account_id = ?1 AND card_key = ?2")?;
    for (key, quantity) in cards {
        if *quantity == 0 {
            delete.execute(params![account_id, key])?;
        } else {
            upsert.execute(params![account_id, key, quantity])?;
        }
    }
    let mut existing = tx.prepare("SELECT card_key FROM card_collection WHERE account_id = ?1")?;
    let mut rows = existing.query(params![account_id])?;
    let mut omitted = Vec::new();
    while let Some(row) = rows.next()? {
        let key = row
            .get_ref(0)?
            .as_str()
            .map_err(|_| rusqlite::Error::InvalidQuery)?;
        if !keys.contains(key) {
            omitted.push(key.to_owned());
        }
    }
    for key in omitted {
        delete.execute(params![account_id, key])?;
    }
    Ok(())
}

fn validate_inventory_capacity(
    tx: &Transaction<'_>,
    account_id: &str,
) -> Result<(), CollectionError> {
    let excess = tx
        .query_row(
            "SELECT p.card_key, sum(p.quantity), coalesce(c.quantity, 0)
             FROM paper_deck_cards p
             LEFT JOIN card_collection c ON c.account_id = p.account_id AND c.card_key = p.card_key
             WHERE p.account_id = ?1 GROUP BY p.card_key
             HAVING sum(p.quantity) > coalesce(c.quantity, 0) LIMIT 1",
            params![account_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, u64>(1)?,
                    row.get::<_, u32>(2)?,
                ))
            },
        )
        .optional()?;
    if let Some((key, assigned, owned)) = excess {
        return Err(CollectionError::Invalid(format!(
            "'{key}' has {assigned} assigned copies but only {owned} owned. Return or move assigned copies before reducing inventory."
        )));
    }
    Ok(())
}

fn require_owned_deck(
    tx: &Transaction<'_>,
    account_id: &str,
    deck_id: &str,
) -> Result<(), CollectionError> {
    let owner = tx
        .query_row(
            "SELECT account_id FROM decks WHERE id = ?1 AND kind = 'user' AND deleted_at IS NULL",
            params![deck_id],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten();
    match owner {
        Some(owner) if owner == account_id => Ok(()),
        Some(_) => Err(CollectionError::Forbidden),
        None => Err(CollectionError::NotFound),
    }
}

const PRUNE_DECK_HISTORY: &str = "DELETE FROM deck_versions WHERE id IN (
    SELECT v.id FROM deck_versions v
    WHERE EXISTS (
            SELECT 1 FROM deck_versions newer
            WHERE newer.deck_id = v.deck_id AND newer.version_no > v.version_no
        )
      AND NOT EXISTS (
            SELECT 1 FROM deckhub_entries e WHERE e.published_version_id = v.id
        )";

fn published_deck_matches(conn: &Connection, id: &str, fingerprint: &str) -> SqlResult<bool> {
    let snapshot_json = conn
        .query_row(
            "SELECT v.snapshot_json
             FROM deckhub_entries e
             JOIN deck_versions v ON v.id = e.published_version_id
             WHERE e.id = ?1 AND e.status = 'published'",
            params![id],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    Ok(snapshot_json
        .and_then(|json| serde_json::from_str::<Deck>(&json).ok())
        .is_some_and(|deck| deck_fingerprint(&deck) == fingerprint))
}

fn relay_player_key(game_id: &str, username: &str) -> String {
    sha256_hex(format!("{game_id}\0{username}").as_bytes())
}

fn table_has_column(conn: &Connection, table: &str, column: &str) -> SqlResult<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let columns = stmt.query_map([], |row| row.get::<_, String>(1))?;
    for name in columns {
        if name? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

struct LegacyHubDeck {
    id: String,
    name: String,
    author: String,
    description: Option<String>,
    format: Option<String>,
    cover_card_name: Option<String>,
    deck_json: String,
    management_token_hash: String,
    publish_ip: String,
    created_at: String,
    unlisted: bool,
    account_id: Option<String>,
}

fn migrate_legacy_hub_decks(tx: &Transaction<'_>) -> SqlResult<()> {
    const LEGACY_ACCOUNT_ID: &str = "00000000-0000-0000-0000-000000000000";
    tx.execute(
        "INSERT OR IGNORE INTO accounts
            (id, handle, handle_set, created_at, username, display_name, updated_at)
         VALUES (?1, 'legacy-deckhub', 1, '1970-01-01T00:00:00Z',
                 'legacy-deckhub', 'DeckHub Archive', '1970-01-01T00:00:00Z')",
        params![LEGACY_ACCOUNT_ID],
    )?;

    let legacy = {
        let mut stmt = tx.prepare(
            "SELECT id, name, author, description, format, cover_card_name, deck_json,
                    management_token_hash, publish_ip, created_at, unlisted, account_id
             FROM hub_decks ORDER BY created_at ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(LegacyHubDeck {
                id: row.get(0)?,
                name: row.get(1)?,
                author: row.get(2)?,
                description: row.get(3)?,
                format: row.get(4)?,
                cover_card_name: row.get(5)?,
                deck_json: row.get(6)?,
                management_token_hash: row.get(7)?,
                publish_ip: row.get(8)?,
                created_at: row.get(9)?,
                unlisted: row.get::<_, i64>(10)? != 0,
                account_id: row.get(11)?,
            })
        })?;
        rows.collect::<SqlResult<Vec<_>>>()?
    };

    for row in legacy {
        let deck: Deck = serde_json::from_str(&row.deck_json)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        let owner_exists = match row.account_id.as_deref() {
            Some(account_id) => tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM accounts WHERE id = ?1)",
                params![account_id],
                |result| result.get::<_, bool>(0),
            )?,
            None => false,
        };
        let account_id = if owner_exists {
            row.account_id.as_deref().unwrap_or(LEGACY_ACCOUNT_ID)
        } else {
            LEGACY_ACCOUNT_ID
        };
        let deck_id = format!("legacy-deck-{}", row.id);
        let version_id = format!("legacy-version-{}", row.id);
        tx.execute(
            "INSERT INTO decks
                (id, account_id, name, format, description, visibility, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            params![
                deck_id,
                account_id,
                row.name,
                row.format,
                row.description,
                if row.unlisted { "unlisted" } else { "public" },
                row.created_at,
            ],
        )?;
        tx.execute(
            "INSERT INTO deck_versions
                (id, deck_id, version_no, snapshot_json, content_hash, created_at)
             VALUES (?1, ?2, 1, ?3, ?4, ?5)",
            params![
                version_id,
                deck_id,
                row.deck_json,
                sha256_hex(row.deck_json.as_bytes()),
                row.created_at,
            ],
        )?;
        insert_deck_cards(tx, &version_id, &deck)?;
        tx.execute(
            "INSERT INTO deckhub_entries
                (id, deck_id, published_version_id, slug, title, summary, cover_card_name,
                 status, published_at, created_at, updated_at, legacy_author,
                 legacy_management_token_hash, publish_ip)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?9, ?10, ?11, ?12)",
            params![
                row.id,
                deck_id,
                version_id,
                publication_slug(&row.name, &row.id),
                row.name,
                row.description,
                row.cover_card_name,
                if row.unlisted {
                    "unlisted"
                } else {
                    "published"
                },
                row.created_at,
                row.author,
                row.management_token_hash,
                row.publish_ip,
            ],
        )?;
    }
    Ok(())
}

fn backfill_version_discovery(tx: &Transaction<'_>) -> SqlResult<()> {
    let versions = {
        let mut stmt = tx.prepare("SELECT id, snapshot_json FROM deck_versions")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        rows.collect::<SqlResult<Vec<_>>>()?
    };
    for (id, snapshot_json) in versions {
        let deck: Deck = serde_json::from_str(&snapshot_json)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
        tx.execute(
            "UPDATE deck_versions
             SET format = ?1, color_identity = ?2, card_count = ?3, commander_names = ?4
             WHERE id = ?5",
            params![
                format_to_str(deck.format),
                deck_colors(&deck),
                display_cards(&deck).count() as u32,
                commander_names_json(&deck),
                id,
            ],
        )?;
    }
    Ok(())
}

type DeckCardRowKey = (Option<String>, String, String, String, bool, String, bool);

fn insert_deck_cards(tx: &Transaction<'_>, version_id: &str, deck: &Deck) -> SqlResult<()> {
    let mut cards = BTreeMap::<DeckCardRowKey, u32>::new();
    add_card_rows(&mut cards, &deck.cards, "main", false);
    add_card_rows(&mut cards, &deck.sideboard, "sideboard", false);
    add_card_rows(
        &mut cards,
        deck.commanders.as_deref().unwrap_or_default(),
        "commander",
        true,
    );
    if let Some(card) = deck.companion.as_ref() {
        add_card_rows(&mut cards, std::slice::from_ref(card), "companion", false);
    }
    for (board, zone) in [
        (deck.maybeboard.as_deref(), "maybeboard"),
        (deck.attractions.as_deref(), "attraction"),
        (deck.contraptions.as_deref(), "contraption"),
        (deck.schemes.as_deref(), "scheme"),
        (deck.planes.as_deref(), "plane"),
        (deck.tokens.as_deref(), "token"),
    ] {
        add_card_rows(&mut cards, board.unwrap_or_default(), zone, false);
    }
    for ((oracle_id, name, set_code, collector_number, foil, zone, is_commander), quantity) in cards
    {
        tx.execute(
            "INSERT INTO deck_cards
                (id, deck_version_id, card_oracle_id, card_name, set_code, collector_number,
                 foil, quantity, zone, is_commander)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                uuid::Uuid::new_v4().to_string(),
                version_id,
                oracle_id,
                name,
                set_code,
                collector_number,
                foil as i64,
                quantity,
                zone,
                is_commander as i64,
            ],
        )?;
    }
    Ok(())
}

fn add_card_rows(
    rows: &mut BTreeMap<DeckCardRowKey, u32>,
    cards: &[DeckCard],
    zone: &str,
    is_commander: bool,
) {
    for card in cards {
        *rows
            .entry((
                card.identity.oracle_id.clone(),
                card.identity.name.clone(),
                card.identity.set_code.clone(),
                card.identity.card_number.clone(),
                card.identity.foil.unwrap_or(false),
                zone.to_string(),
                is_commander,
            ))
            .or_default() += 1;
    }
}

fn publication_slug(name: &str, id: &str) -> String {
    let mut slug = name
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>();
    while slug.contains("--") {
        slug = slug.replace("--", "-");
    }
    let slug = slug.trim_matches('-');
    if slug.is_empty() {
        id.to_string()
    } else {
        format!("{slug}-{id}")
    }
}

fn public_deck(mut deck: Deck) -> Deck {
    deck.custom_tags = None;
    deck.card_tags = None;
    deck.editor = None;
    deck.playmat_url = None;
    deck.playmat_settings = None;
    deck.stack_positions = None;
    deck
}

fn asset_usage(
    conn: &Connection,
    account_id: &str,
    default_quota_bytes: u64,
) -> SqlResult<(u64, u64)> {
    let used_bytes = conn.query_row(
        "SELECT coalesce(sum(byte_size), 0) FROM account_assets WHERE account_id = ?1",
        params![account_id],
        |row| row.get(0),
    )?;
    let quota_bytes = conn.query_row(
        "SELECT coalesce(asset_quota_bytes, ?2) FROM accounts WHERE id = ?1",
        params![account_id, default_quota_bytes],
        |row| row.get(0),
    )?;
    Ok((used_bytes, quota_bytes))
}

fn activate_asset(
    tx: &Transaction,
    account_id: &str,
    asset_id: &str,
    kind: AssetKind,
) -> SqlResult<bool> {
    let updated = tx.execute(
        "UPDATE account_assets SET state = 'active', expires_at = NULL
         WHERE id = ?1 AND account_id = ?2 AND kind = ?3",
        params![asset_id, account_id, kind.as_str()],
    )?;
    Ok(updated > 0)
}

fn map_asset_row(row: &Row) -> SqlResult<AssetRow> {
    let kind: String = row.get(1)?;
    let state: String = row.get(3)?;
    Ok(AssetRow {
        id: row.get(0)?,
        kind: AssetKind::parse(&kind).ok_or_else(|| column_domain_error(1, &kind))?,
        byte_size: row.get(2)?,
        state: AssetState::parse(&state).ok_or_else(|| column_domain_error(3, &state))?,
        created_at: row.get(4)?,
    })
}

fn column_domain_error(index: usize, value: &str) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(
        index,
        rusqlite::types::Type::Text,
        format!("unexpected column value: {value}").into(),
    )
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn map_deckhub_entry_summary(row: &Row) -> SqlResult<DeckHubEntrySummary> {
    let format: Option<String> = row.get(10)?;
    let commanders: String = row.get(11)?;
    let snapshot_json: String = row.get(14)?;
    let deck: Deck = serde_json::from_str(&snapshot_json).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(14, rusqlite::types::Type::Text, Box::new(error))
    })?;
    let cover_card_name: Option<String> = row
        .get::<_, Option<String>>(16)?
        .or_else(|| deck.cover_card_name.clone());
    let cover_image_url = cover_image(&deck, cover_card_name.as_deref());
    Ok(DeckHubEntrySummary {
        id: row.get(0)?,
        deck_id: row.get(1)?,
        published_version_id: row.get(2)?,
        published_version_no: row.get(3)?,
        slug: row.get(4)?,
        title: row.get(5)?,
        summary: row.get(6)?,
        author: row.get(7)?,
        source_kind: row.get(8)?,
        preset_key: row.get(9)?,
        format: format.as_deref().and_then(format_from_str),
        commanders: serde_json::from_str(&commanders).unwrap_or_default(),
        colors: row.get(12)?,
        card_count: row.get(13)?,
        cover_card_id: row.get(15)?,
        cover_card_name,
        cover_image_url,
        status: row.get(17)?,
        published_at: row.get(18)?,
        tags: Vec::new(),
        favorite_count: row.get(19)?,
        favorited: row.get(20)?,
        owned_by_viewer: row.get(21)?,
        engines: row
            .get::<_, Option<String>>(22)?
            .and_then(|engines| serde_json::from_str(&engines).ok()),
    })
}

fn map_deckhub_facet(row: &Row) -> SqlResult<DeckHubFacet> {
    Ok(DeckHubFacet {
        key: row.get(0)?,
        label: row.get(1)?,
        count: row.get(2)?,
    })
}

fn like_pattern(value: &str) -> String {
    format!(
        "%{}%",
        value
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    )
}

fn push_string_args(args: &mut Vec<Box<dyn rusqlite::types::ToSql>>, values: &[String]) -> String {
    let start = args.len() + 1;
    args.extend(
        values
            .iter()
            .cloned()
            .map(|value| Box::new(value) as Box<dyn rusqlite::types::ToSql>),
    );
    (start..start + values.len())
        .map(|index| format!("?{index}"))
        .collect::<Vec<_>>()
        .join(",")
}

fn map_deckhub_tag(row: &Row) -> SqlResult<DeckHubTag> {
    Ok(DeckHubTag {
        id: row.get(0)?,
        name: row.get(1)?,
        slug: row.get(2)?,
    })
}

fn replace_entry_tags(tx: &Transaction<'_>, entry_id: &str, tags: &[String]) -> SqlResult<()> {
    tx.execute(
        "DELETE FROM deckhub_entry_tags WHERE deckhub_entry_id = ?1",
        params![entry_id],
    )?;
    let mut seen = std::collections::BTreeSet::new();
    for name in tags
        .iter()
        .map(|tag| tag.trim())
        .filter(|tag| !tag.is_empty())
    {
        let slug = slug_base(name);
        if slug.is_empty() || !seen.insert(slug.clone()) {
            continue;
        }
        tx.execute(
            "INSERT OR IGNORE INTO deckhub_tags (id, name, slug) VALUES (?1, ?2, ?3)",
            params![uuid::Uuid::new_v4().to_string(), name, slug],
        )?;
        let tag_id: String = tx.query_row(
            "SELECT id FROM deckhub_tags WHERE slug = ?1 COLLATE NOCASE",
            params![slug],
            |row| row.get(0),
        )?;
        tx.execute(
            "INSERT INTO deckhub_entry_tags (deckhub_entry_id, tag_id) VALUES (?1, ?2)",
            params![entry_id, tag_id],
        )?;
    }
    Ok(())
}

fn update_deck_visibility(tx: &Transaction<'_>, entry_id: &str) -> SqlResult<()> {
    tx.execute(
        "UPDATE decks
         SET visibility = CASE
                WHEN EXISTS (
                    SELECT 1 FROM deckhub_entries e
                    WHERE e.deck_id = decks.id AND e.status = 'published'
                ) THEN 'public'
                ELSE 'private'
             END,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = (SELECT deck_id FROM deckhub_entries WHERE id = ?1)",
        params![entry_id],
    )?;
    Ok(())
}

fn unique_slug(tx: &Transaction<'_>, title: &str, id: &str) -> SqlResult<String> {
    let base = slug_base(title);
    let base = if base.is_empty() { "deck" } else { &base };
    let suffix: String = id
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .take(8)
        .collect();
    let candidate = format!("{base}-{suffix}");
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM deckhub_entries WHERE slug = ?1 COLLATE NOCASE)",
        params![candidate],
        |row| row.get(0),
    )?;
    if exists {
        Ok(format!("{base}-{}", id.replace('-', "")))
    } else {
        Ok(candidate)
    }
}

fn slug_base(value: &str) -> String {
    let mut slug = value
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>();
    while slug.contains("--") {
        slug = slug.replace("--", "-");
    }
    slug.trim_matches('-').to_string()
}

fn display_cards(deck: &Deck) -> impl Iterator<Item = &DeckCard> {
    deck.cards
        .iter()
        .chain(deck.sideboard.iter())
        .chain(deck.commanders.iter().flatten())
        .chain(deck.companion.iter())
        .chain(deck.attractions.iter().flatten())
        .chain(deck.contraptions.iter().flatten())
        .chain(deck.schemes.iter().flatten())
        .chain(deck.planes.iter().flatten())
        .chain(deck.maybeboard.iter().flatten())
}

fn deck_colors(deck: &Deck) -> String {
    const ORDER: &str = "WUBRG";
    let colors = ORDER
        .chars()
        .filter(|color| {
            display_cards(deck).any(|card| {
                card.rules
                    .color_identity
                    .iter()
                    .any(|identity| identity == &color.to_string())
            })
        })
        .collect::<String>();
    if colors.is_empty() {
        "C".to_string()
    } else {
        colors
    }
}

fn commander_names_json(deck: &Deck) -> String {
    serde_json::to_string(
        &deck
            .commanders
            .iter()
            .flatten()
            .map(|card| card.identity.name.as_str())
            .collect::<Vec<_>>(),
    )
    .unwrap_or_else(|_| "[]".to_string())
}

fn cover_image(deck: &Deck, cover_card_name: Option<&str>) -> Option<String> {
    let card = cover_card_name
        .and_then(|name| display_cards(deck).find(|card| card.identity.name == name))
        .or_else(|| display_cards(deck).next())?;
    [
        &card.uris.art_crop,
        &card.uris.normal,
        &card.uris.large,
        &card.uris.small,
    ]
    .into_iter()
    .find(|uri| !uri.is_empty())
    .cloned()
}

fn map_account(row: &Row, asset_base_url: Option<&str>) -> SqlResult<AccountRow> {
    let id: String = row.get(0)?;
    let avatar_asset_id: Option<String> = row.get(4)?;
    Ok(AccountRow {
        avatar_url: public_asset_url(
            asset_base_url,
            &id,
            AssetKind::Avatar,
            avatar_asset_id.clone(),
        ),
        id,
        handle: row.get(1)?,
        handle_set: row.get::<_, i64>(2)? != 0,
        created_at: row.get(3)?,
        avatar_asset_id,
        qualification: row.get(5)?,
    })
}

fn public_asset_url(
    base_url: Option<&str>,
    account_id: &str,
    kind: AssetKind,
    asset_id: Option<String>,
) -> Option<String> {
    Some(format!(
        "{}/{}",
        base_url?,
        crate::assets::object_key(account_id, kind, &asset_id?)
    ))
}

fn map_asset_ref(row: &Row) -> SqlResult<(String, AssetKind)> {
    let kind: String = row.get(1)?;
    Ok((
        row.get(0)?,
        AssetKind::parse(&kind).ok_or_else(|| column_domain_error(1, &kind))?,
    ))
}

fn map_account_deck_summary(row: &Row) -> SqlResult<AccountDeckSummary> {
    let format: Option<String> = row.get(2)?;
    Ok(AccountDeckSummary {
        id: row.get(0)?,
        name: row.get(1)?,
        format: format.as_deref().and_then(format_from_str),
        description: row.get(3)?,
        visibility: row.get(4)?,
        current_version_id: row.get(5)?,
        current_version_no: row.get(6)?,
        publication_count: row.get(7)?,
        derived_from_preset_key: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
    })
}

fn map_identity(row: &Row) -> SqlResult<IdentityRow> {
    Ok(IdentityRow {
        account_id: row.get(0)?,
        provider: row.get(1)?,
        email: row.get(2)?,
    })
}

pub fn is_unique_violation(error: &rusqlite::Error) -> bool {
    matches!(
        error,
        rusqlite::Error::SqliteFailure(e, _)
            if e.code == rusqlite::ErrorCode::ConstraintViolation
    )
}

fn format_to_str(format: Option<DeckFormat>) -> Option<String> {
    format.and_then(|f| {
        serde_json::to_value(f).ok().and_then(|v| match v {
            serde_json::Value::String(s) => Some(s),
            _ => None,
        })
    })
}

fn format_from_str(s: &str) -> Option<DeckFormat> {
    serde_json::from_value(serde_json::Value::String(s.to_string())).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    const QUOTA: u64 = 1024;
    const LATER: &str = "2026-08-02T00:00:00Z";
    const NOW: &str = "2026-08-01T00:00:00Z";

    fn avatar_asset_id(storage: &Storage) -> Option<String> {
        storage
            .conn
            .query_row(
                "SELECT avatar_asset_id FROM accounts WHERE id = 'acct-1'",
                [],
                |row| row.get(0),
            )
            .unwrap()
    }

    fn accounts() -> Storage {
        let storage = Storage::open_memory().unwrap();
        storage
            .conn
            .execute_batch(
                "INSERT INTO accounts (id, handle, handle_set, created_at) VALUES
                 ('acct-1', 'first', 1, '2026-08-01T00:00:00Z'),
                 ('acct-2', 'second', 1, '2026-08-01T00:00:00Z');",
            )
            .unwrap();
        storage
    }

    fn reserve_kind(
        storage: &Storage,
        account_id: &str,
        kind: AssetKind,
        byte_size: u64,
    ) -> (ReserveAssetOutcome, String) {
        let asset_id = uuid::Uuid::new_v4().to_string();
        let outcome = storage
            .reserve_asset(AssetReservation {
                account_id,
                asset_id: &asset_id,
                kind,
                byte_size,
                default_quota_bytes: QUOTA,
                expires_at: LATER,
                now: NOW,
            })
            .unwrap();
        (outcome, asset_id)
    }

    fn reserve(storage: &Storage, account_id: &str, byte_size: u64) -> ReserveAssetOutcome {
        reserve_kind(storage, account_id, AssetKind::Playmat, byte_size).0
    }

    #[test]
    fn reservations_count_against_the_quota_before_anything_is_uploaded() {
        let storage = accounts();
        assert!(matches!(
            reserve(&storage, "acct-1", QUOTA),
            ReserveAssetOutcome::Reserved
        ));
        assert!(matches!(
            reserve(&storage, "acct-1", 1),
            ReserveAssetOutcome::QuotaExceeded {
                used_bytes: QUOTA,
                quota_bytes: QUOTA,
            }
        ));
        assert!(matches!(
            reserve(&storage, "acct-2", QUOTA),
            ReserveAssetOutcome::Reserved
        ));
    }

    #[test]
    fn deleting_an_asset_releases_its_bytes() {
        let storage = accounts();
        let (outcome, asset_id) = reserve_kind(&storage, "acct-1", AssetKind::Playmat, QUOTA);
        assert!(matches!(outcome, ReserveAssetOutcome::Reserved));
        assert!(storage.delete_account_asset("acct-1", &asset_id).unwrap());
        assert_eq!(
            storage
                .account_assets("acct-1", QUOTA)
                .unwrap()
                .1
                .used_bytes,
            0
        );
        assert!(matches!(
            reserve(&storage, "acct-1", QUOTA),
            ReserveAssetOutcome::Reserved
        ));
    }

    #[test]
    fn an_account_cannot_delete_or_claim_another_accounts_asset() {
        let storage = accounts();
        let (_, asset_id) = reserve_kind(&storage, "acct-1", AssetKind::Playmat, 10);
        assert!(!storage.delete_account_asset("acct-2", &asset_id).unwrap());
        assert!(storage
            .owned_asset_kind("acct-2", &asset_id)
            .unwrap()
            .is_none());
        assert!(!storage
            .set_account_avatar_asset("acct-2", Some(&asset_id))
            .unwrap());
    }

    #[test]
    fn a_deck_cannot_claim_another_accounts_playmat() {
        let storage = accounts();
        let (_, asset_id) = reserve_kind(&storage, "acct-1", AssetKind::Playmat, 10);
        let deck = Deck {
            name: "Borrowed".into(),
            playmat_asset_id: Some(asset_id.clone()),
            ..Deck::default()
        };
        assert!(matches!(
            storage
                .create_account_deck("acct-2", deck, None, NOW)
                .unwrap(),
            CreateDeckOutcome::UnknownPlaymatAsset
        ));

        let owned = Deck {
            name: "Owned".into(),
            playmat_asset_id: Some(asset_id),
            ..Deck::default()
        };
        assert!(matches!(
            storage
                .create_account_deck("acct-1", owned, None, NOW)
                .unwrap(),
            CreateDeckOutcome::Created(_)
        ));
    }

    #[test]
    fn an_avatar_asset_cannot_be_used_as_a_playmat() {
        let storage = accounts();
        let (_, asset_id) = reserve_kind(&storage, "acct-1", AssetKind::Avatar, 10);
        let deck = Deck {
            name: "Wrong kind".into(),
            playmat_asset_id: Some(asset_id),
            ..Deck::default()
        };
        assert!(matches!(
            storage
                .create_account_deck("acct-1", deck, None, NOW)
                .unwrap(),
            CreateDeckOutcome::UnknownPlaymatAsset
        ));
    }

    #[test]
    fn a_renamed_account_still_resolves_its_avatar() {
        let storage = accounts();
        let (_, asset_id) = reserve_kind(&storage, "acct-1", AssetKind::Avatar, 10);
        assert!(storage
            .set_account_avatar_asset("acct-1", Some(&asset_id))
            .unwrap());
        let before = storage.get_account("acct-1").unwrap().unwrap().avatar_url;
        assert!(before.is_some_and(|url| url.contains("/acct-1/avatar/")));
        assert!(matches!(
            storage.update_handle("acct-1", "renamed").unwrap(),
            HandleOutcome::Updated
        ));
        let after = storage.get_account("acct-1").unwrap().unwrap().avatar_url;
        assert!(after.is_some_and(|url| url.contains("/acct-1/avatar/")));
    }

    #[test]
    fn a_per_account_quota_overrides_the_default() {
        let storage = accounts();
        storage
            .conn
            .execute_batch("UPDATE accounts SET asset_quota_bytes = 4096 WHERE id = 'acct-1'")
            .unwrap();
        assert!(matches!(
            reserve(&storage, "acct-1", 4096),
            ReserveAssetOutcome::Reserved
        ));
        assert!(matches!(
            reserve(&storage, "acct-2", 4096),
            ReserveAssetOutcome::QuotaExceeded { .. }
        ));
    }

    #[test]
    fn sweeping_a_landed_upload_corrects_its_size_and_keeps_it() {
        let storage = accounts();
        let (_, asset_id) = reserve_kind(&storage, "acct-1", AssetKind::Playmat, 500);
        assert_eq!(
            storage
                .pending_assets(10)
                .unwrap()
                .into_iter()
                .map(|it| it.id)
                .collect::<Vec<_>>(),
            vec![asset_id.clone()]
        );
        storage.confirm_pending_asset(&asset_id, 400).unwrap();
        assert!(storage.pending_assets(10).unwrap().is_empty());
        assert_eq!(
            storage
                .account_assets("acct-1", QUOTA)
                .unwrap()
                .1
                .used_bytes,
            400
        );
    }

    #[test]
    fn sweeping_an_upload_that_never_landed_releases_the_reservation() {
        let storage = accounts();
        let (_, asset_id) = reserve_kind(&storage, "acct-1", AssetKind::Playmat, 500);
        storage.discard_pending_asset(&asset_id).unwrap();
        assert_eq!(
            storage
                .account_assets("acct-1", QUOTA)
                .unwrap()
                .1
                .used_bytes,
            0
        );
    }

    #[test]
    fn deleting_an_avatar_asset_clears_the_account_reference() {
        let storage = accounts();
        let (_, asset_id) = reserve_kind(&storage, "acct-1", AssetKind::Avatar, 10);
        assert!(storage
            .set_account_avatar_asset("acct-1", Some(&asset_id))
            .unwrap());
        assert_eq!(avatar_asset_id(&storage), Some(asset_id.clone()));
        assert!(storage.delete_account_asset("acct-1", &asset_id).unwrap());
        assert_eq!(avatar_asset_id(&storage), None);
    }

    #[test]
    fn card_collections_are_isolated_by_account_and_cascade_on_delete() {
        let storage = Storage::open_memory().unwrap();
        storage
            .conn
            .execute_batch(
                "INSERT INTO accounts (id, handle, handle_set, created_at) VALUES
                 ('acct-1', 'first', 1, '2026-08-01T00:00:00Z'),
                 ('acct-2', 'second', 1, '2026-08-01T00:00:00Z');",
            )
            .unwrap();

        storage
            .replace_card_collection("acct-1", &[("lightning bolt".to_string(), 4)], Some(0))
            .unwrap();
        storage
            .replace_card_collection("acct-2", &[("lightning bolt".to_string(), 1)], Some(0))
            .unwrap();

        assert_eq!(
            storage.card_collection("acct-1").unwrap(),
            (1, vec![("lightning bolt".to_string(), 4)])
        );
        assert_eq!(
            storage.card_collection("acct-2").unwrap(),
            (1, vec![("lightning bolt".to_string(), 1)])
        );

        storage
            .conn
            .execute("DELETE FROM accounts WHERE id = 'acct-1'", [])
            .unwrap();
        assert_eq!(storage.card_collection("acct-1").unwrap(), (0, Vec::new()));
        assert_eq!(
            storage.card_collection("acct-2").unwrap(),
            (1, vec![("lightning bolt".to_string(), 1)])
        );
    }

    #[test]
    fn card_collection_rejects_stale_versions() {
        let storage = Storage::open_memory().unwrap();
        storage
            .conn
            .execute(
                "INSERT INTO accounts (id, handle, handle_set, created_at)
                 VALUES ('acct-1', 'first', 1, '2026-08-01T00:00:00Z')",
                [],
            )
            .unwrap();

        assert_eq!(
            storage
                .replace_card_collection("acct-1", &[("lightning bolt".to_string(), 4)], Some(0))
                .unwrap(),
            Some(1)
        );
        assert_eq!(
            storage
                .replace_card_collection("acct-1", &[("counterspell".to_string(), 2)], Some(0))
                .unwrap(),
            None
        );
        assert_eq!(
            storage.card_collection("acct-1").unwrap(),
            (1, vec![("lightning bolt".to_string(), 4)])
        );
    }

    fn assigned_paper_deck() -> (Storage, PaperAssignment) {
        let storage = accounts();
        let deck = Deck {
            name: "Paper deck".into(),
            ..Deck::default()
        };
        let CreateDeckOutcome::Created(detail) = storage
            .create_account_deck("acct-1", deck, None, NOW)
            .unwrap()
        else {
            panic!("expected an account deck");
        };
        let assignment = PaperAssignment {
            deck_id: detail.summary.id,
            card_key: "lightning bolt::lea::161".into(),
            zone: PaperZone::Main,
            quantity: 1,
        };
        storage
            .set_paper_deck("acct-1", &assignment.deck_id, true, Some(0))
            .unwrap();
        storage
            .change_paper_assignments(
                "acct-1",
                PaperChange {
                    version: 1,
                    cards: Some(vec![CardCollectionEntry {
                        card_key: assignment.card_key.clone(),
                        quantity: 1,
                    }]),
                    assignments: vec![assignment.clone()],
                },
            )
            .unwrap();
        (storage, assignment)
    }

    #[test]
    fn paper_assignment_transfer_is_atomic_and_versioned() {
        let (storage, source) = assigned_paper_deck();
        let snapshot =
            || serde_json::to_value(storage.collection_snapshot("acct-1").unwrap()).unwrap();
        let before = snapshot();
        let destination = "lightning bolt::m11::146";
        let transfer = |version, quantity| PaperChange {
            version,
            cards: Some(vec![CardCollectionEntry {
                card_key: destination.into(),
                quantity: 1,
            }]),
            assignments: vec![
                PaperAssignment {
                    quantity: 0,
                    ..source.clone()
                },
                PaperAssignment {
                    card_key: destination.into(),
                    quantity,
                    ..source.clone()
                },
            ],
        };

        assert!(matches!(
            storage.change_paper_assignments("acct-1", transfer(2, 2)),
            Err(CollectionError::Invalid(_))
        ));
        assert_eq!(snapshot(), before);
        assert!(matches!(
            storage.change_paper_assignments("acct-1", transfer(1, 1)),
            Err(CollectionError::Conflict)
        ));
        assert_eq!(snapshot(), before);

        storage
            .change_paper_assignments("acct-1", transfer(2, 1))
            .unwrap();
        let after = storage.collection_snapshot("acct-1").unwrap();
        assert_eq!(after.version, Some(3));
        assert_eq!(after.cards.len(), 1);
        assert_eq!(after.cards[0].card_key, destination);
        assert_eq!(after.cards[0].quantity, 1);
        let rows = after.assignments.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].deck_id, source.deck_id);
        assert_eq!(rows[0].card_key, destination);
        assert_eq!(rows[0].zone, source.zone);
        assert_eq!(rows[0].quantity, 1);
    }

    #[test]
    fn paper_assignment_deck_deletion_releases_copies_only_at_current_version() {
        let (storage, assignment) = assigned_paper_deck();
        let deck_id = &assignment.deck_id;
        let before = storage.collection_snapshot("acct-1").unwrap();
        for version in [None, Some(1)] {
            assert!(matches!(
                storage.delete_account_deck("acct-1", deck_id, LATER, version),
                Err(CollectionError::Conflict)
            ));
            assert_eq!(
                serde_json::to_value(storage.collection_snapshot("acct-1").unwrap()).unwrap(),
                serde_json::to_value(&before).unwrap()
            );
        }

        assert!(matches!(
            storage.delete_account_deck("acct-1", deck_id, LATER, Some(2)),
            Ok(DeleteOutcome::Deleted)
        ));
        assert!(storage
            .get_account_deck("acct-1", deck_id)
            .unwrap()
            .is_none());
        let after = storage.collection_snapshot("acct-1").unwrap();
        assert_eq!(after.version, Some(3));
        assert!(after.paper_deck_ids.unwrap().is_empty());
        assert!(after.assignments.unwrap().is_empty());
        assert_eq!(after.cards.len(), 1);
        assert_eq!(after.cards[0].card_key, assignment.card_key);
        assert_eq!(after.cards[0].quantity, 1);
    }

    #[test]
    fn offline_play_record_keeps_the_engine_crash() {
        let storage = accounts();
        let game = manabrew_protocol::telemetry::OfflinePlayGame {
            report_id: "crash-1".to_string(),
            started_at: "2026-09-08T14:07:10Z".to_string(),
            ended_at: "2026-09-08T14:40:00Z".to_string(),
            duration_s: 1970,
            format: Some("commander".to_string()),
            engine: "forge-wasm".to_string(),
            starting_life: 40,
            end_reason: "engine_error".to_string(),
            game_over: false,
            engine_error: Some(
                "java.lang.NullPointerException: zone\n  at CardProperty".to_string(),
            ),
            winner: None,
            conceded: vec![],
            client_version: "3.38.1".to_string(),
            platform: "web".to_string(),
            players: vec![],
            rematch_of: None,
        };
        assert!(storage
            .record_offline_play_game(&game, "2026-09-08T14:40:01Z")
            .unwrap());
        let (end_reason, engine_error): (String, Option<String>) = storage
            .conn
            .query_row(
                "SELECT end_reason, engine_error FROM offline_play_games WHERE id = 'crash-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(end_reason, "engine_error");
        assert!(engine_error
            .unwrap()
            .starts_with("java.lang.NullPointerException"));
    }

    fn engine_report(id: &str) -> manabrew_protocol::telemetry::EnginePlayStats {
        manabrew_protocol::telemetry::EnginePlayStats {
            report_id: id.to_string(),
            game_id: Some("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee".to_string()),
            engine: "forge-wasm".to_string(),
            client_version: "3.18.5".to_string(),
            platform: "web".to_string(),
            format: Some("standard".to_string()),
            seats: 2,
            multiplayer: false,
            duration_s: 421,
            end_reason: "gameOver".to_string(),
            turnaround: manabrew_protocol::telemetry::EngineTurnaround {
                n: 180,
                p50: 46,
                p90: 78,
                max: 320,
            },
            engine_think: Some(manabrew_protocol::telemetry::EngineTurnaround {
                n: 180,
                p50: 8,
                p90: 18,
                max: 96,
            }),
            reply_wait: Some(manabrew_protocol::telemetry::EngineTurnaround {
                n: 180,
                p50: 30,
                p90: 60,
                max: 250,
            }),
            client_work: Some(manabrew_protocol::telemetry::EngineTurnaround {
                n: 180,
                p50: 16,
                p90: 40,
                max: 120,
            }),
            engine_think_same_turn: None,
            engine_think_bot: None,
            engine_think_rules: None,
            checkpoints: None,
            engine_think_cross_turn: None,
            think_samples_hidden: 0,
            by_type: vec![manabrew_protocol::telemetry::EngineTypeTurnaround {
                prompt_type: "chooseAction".to_string(),
                n: 120,
                p50: 44,
                max: 300,
            }],
        }
    }

    #[test]
    fn engine_play_stats_are_recorded_once_per_report() {
        let storage = Storage::open_memory().unwrap();
        let report = engine_report("11111111-2222-3333-4444-555555555555");

        assert!(storage
            .record_engine_play_stats(&report, "2026-08-26T00:00:00Z")
            .unwrap());
        // A retry carries the same client-generated id, and a game counted
        // twice would quietly skew every percentile drawn from this table.
        assert!(!storage
            .record_engine_play_stats(&report, "2026-08-26T00:00:05Z")
            .unwrap());

        let (engine, p50, think, by_type): (String, i64, Option<i64>, String) = storage
            .conn
            .query_row(
                "SELECT engine, turnaround_p50, engine_p50, by_type FROM engine_play_stats",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(engine, "forge-wasm");
        assert_eq!(p50, 46);
        assert_eq!(think, Some(8));
        assert!(by_type.contains("chooseAction"));
    }

    /// The turnaround split lands beside the whole, and a client that does
    /// not send it leaves the columns null rather than zero: zero would read
    /// as "no time at all" in every percentile drawn from the table.
    #[test]
    fn engine_play_stats_keep_the_turnaround_split_when_sent() {
        let storage = Storage::open_memory().unwrap();
        storage
            .record_engine_play_stats(
                &engine_report("11111111-2222-3333-4444-555555555555"),
                "2026-09-11T00:00:00Z",
            )
            .unwrap();
        let mut unsplit = engine_report("22222222-3333-4444-5555-666666666666");
        unsplit.reply_wait = None;
        unsplit.client_work = None;
        storage
            .record_engine_play_stats(&unsplit, "2026-09-11T00:00:01Z")
            .unwrap();

        let rows: Vec<(Option<i64>, Option<i64>)> = storage
            .conn
            .prepare(
                "SELECT reply_wait_p50, client_work_p90 FROM engine_play_stats ORDER BY reported_at",
            )
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(rows, vec![(Some(30), Some(40)), (None, None)]);
    }

    /// The whole point of the column: a report the hub receives has to name the
    /// game it came from, or the timings sit in a table that cannot be joined
    /// to what was played. A malformed id is stored as no id at all rather than
    /// as a key that matches nothing.
    #[test]
    fn engine_play_stats_record_the_game_they_came_from() {
        let storage = Storage::open_memory().unwrap();
        let report = engine_report("11111111-2222-3333-4444-555555555555");
        storage
            .record_engine_play_stats(&report, "2026-08-26T00:00:00Z")
            .unwrap();

        let mut unkeyed = engine_report("22222222-3333-4444-5555-666666666666");
        unkeyed.game_id = Some("not-a-uuid".to_string());
        storage
            .record_engine_play_stats(&unkeyed, "2026-08-26T00:00:01Z")
            .unwrap();

        let mut ids: Vec<Option<String>> = storage
            .conn
            .prepare("SELECT game_id FROM engine_play_stats ORDER BY reported_at")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        ids.sort();
        assert_eq!(
            ids,
            vec![
                None,
                Some("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee".to_string())
            ]
        );
    }

    #[test]
    fn engine_play_stats_keep_an_engine_that_reports_no_think_time() {
        let storage = Storage::open_memory().unwrap();
        let mut report = engine_report("22222222-3333-4444-5555-666666666666");
        report.engine = "manabrew".to_string();
        report.engine_think = None;

        assert!(storage
            .record_engine_play_stats(&report, "2026-08-26T00:00:00Z")
            .unwrap());
        let think: Option<i64> = storage
            .conn
            .query_row("SELECT engine_p50 FROM engine_play_stats", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(think, None);
    }

    #[test]
    fn card_collection_accepts_legacy_unversioned_writes() {
        let storage = Storage::open_memory().unwrap();
        storage
            .conn
            .execute(
                "INSERT INTO accounts (id, handle, handle_set, created_at)
                 VALUES ('acct-1', 'first', 1, '2026-08-01T00:00:00Z')",
                [],
            )
            .unwrap();

        assert_eq!(
            storage
                .replace_card_collection("acct-1", &[("lightning bolt".to_string(), 4)], Some(0))
                .unwrap(),
            Some(1)
        );
        assert_eq!(
            storage
                .replace_card_collection("acct-1", &[("counterspell".to_string(), 2)], None)
                .unwrap(),
            Some(2)
        );
        assert_eq!(
            storage.card_collection("acct-1").unwrap(),
            (2, vec![("counterspell".to_string(), 2)])
        );
    }

    #[test]
    fn legacy_publication_migrates_to_normalized_domain() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        conn.execute_batch(MIGRATIONS[0].2).unwrap();
        conn.execute(
            "INSERT INTO accounts (id, handle, handle_set, created_at)
             VALUES ('acct-1', 'tester', 1, '2026-07-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO hub_decks
                (id, name, author, format, card_count, deck_json, management_token_hash,
                 publish_ip, created_at, account_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                "legacy-entry",
                "Legacy Deck",
                "tester",
                "commander",
                1,
                serde_json::json!({
                    "name": "Legacy Deck",
                    "format": "commander",
                    "cards": [{
                        "identity": {
                            "id": "instance-1",
                            "name": "Lightning Bolt",
                            "setCode": "lea",
                            "cardNumber": "161"
                        }
                    }],
                    "sideboard": []
                })
                .to_string(),
                "hash",
                "127.0.0.1",
                "2026-07-01T00:00:00Z",
                "acct-1",
            ],
        )
        .unwrap();
        let storage = Storage {
            conn,
            asset_base_url: None,
        };
        storage.migrate().unwrap();

        let version: u32 = storage
            .conn
            .query_row("SELECT version FROM schema_version", [], |row| row.get(0))
            .unwrap();
        let cards: u32 = storage
            .conn
            .query_row("SELECT count(*) FROM deck_cards", [], |row| row.get(0))
            .unwrap();
        let mismatch: u32 = storage
            .conn
            .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        let obsolete_table_exists: bool = storage
            .conn
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'hub_decks'
                 )",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let kind: String = storage
            .conn
            .query_row(
                "SELECT kind FROM decks WHERE id = 'legacy-deck-legacy-entry'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let latest = MIGRATIONS.last().map(|(version, _, _)| *version).unwrap();
        assert_eq!(version as u32, latest);
        assert_eq!(cards, 1);
        assert_eq!(mismatch, 0);
        assert!(!obsolete_table_exists);
        assert_eq!(kind, "user");
        let detail = storage
            .get_deckhub_entry("legacy-entry", Some("acct-1"))
            .unwrap()
            .unwrap();
        assert_eq!(detail.entry.title, "Legacy Deck");
        assert_eq!(detail.entry.card_count, 1);
        assert_eq!(detail.entry.colors, "C");
        assert_eq!(detail.deck.cards[0].identity.name, "Lightning Bolt");
    }

    fn version_numbers(storage: &Storage, deck_id: &str) -> Vec<u32> {
        let mut stmt = storage
            .conn
            .prepare("SELECT version_no FROM deck_versions WHERE deck_id = ?1 ORDER BY version_no")
            .unwrap();
        stmt.query_map(params![deck_id], |row| row.get(0))
            .unwrap()
            .collect::<SqlResult<Vec<u32>>>()
            .unwrap()
    }

    #[test]
    fn saving_keeps_the_current_and_published_versions_only() {
        let storage = accounts();
        let named = |name: &str| Deck {
            name: name.into(),
            ..Deck::default()
        };
        let CreateDeckOutcome::Created(created) = storage
            .create_account_deck("acct-1", named("v1"), None, NOW)
            .unwrap()
        else {
            panic!("deck was not created");
        };
        let deck_id = created.summary.id.clone();
        let save = |expected: u32, name: &str| {
            assert!(matches!(
                storage
                    .save_account_deck("acct-1", &deck_id, expected, named(name), None, NOW)
                    .unwrap(),
                SaveVersionOutcome::Saved(_)
            ));
        };

        save(1, "v2");
        assert_eq!(version_numbers(&storage, &deck_id), vec![2]);

        let published_version_id: String = storage
            .conn
            .query_row(
                "SELECT id FROM deck_versions WHERE deck_id = ?1",
                params![deck_id],
                |row| row.get(0),
            )
            .unwrap();
        storage
            .create_deckhub_entry(
                "acct-1",
                &NewDeckHubEntry {
                    deck_id: deck_id.clone(),
                    published_version_id,
                    title: "Pinned".into(),
                    summary: None,
                    tags: Vec::new(),
                    cover_card_id: None,
                    cover_card_name: None,
                    publish_ip: "127.0.0.1".into(),
                    created_at: NOW.into(),
                },
            )
            .unwrap()
            .unwrap();
        save(2, "v3");
        save(3, "v4");
        assert_eq!(version_numbers(&storage, &deck_id), vec![2, 4]);
        assert_eq!(
            storage
                .get_account_deck("acct-1", &deck_id)
                .unwrap()
                .unwrap()
                .deck
                .name,
            "v4"
        );

        storage
            .conn
            .execute(
                "INSERT INTO deck_versions (id, deck_id, version_no, snapshot_json, content_hash, created_at)
                 VALUES ('legacy', ?1, 3, '{}', 'legacy', ?2)",
                params![deck_id, NOW],
            )
            .unwrap();
        assert_eq!(storage.prune_deck_history(50).unwrap(), 1);
        assert_eq!(storage.prune_deck_history(50).unwrap(), 0);
        assert_eq!(version_numbers(&storage, &deck_id), vec![2, 4]);
    }
}
