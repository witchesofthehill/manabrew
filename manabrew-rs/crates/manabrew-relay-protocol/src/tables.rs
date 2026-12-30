//! Reserved tables: the relay's HTTP contract at [`TABLES_PATH`]. A caller
//! without an engine reserves a table, and the first client that joins it and
//! can run one hosts it through `ClientMessage::CreateRoom::table_id`.
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::directory::{text_fits, MAX_NAME_CHARS};
use crate::GameFormat;

pub const TABLES_PATH: &str = "/api/v1/tables";

pub const MIN_SEATS: u8 = 2;
pub const MAX_SEATS: u8 = 4;
pub const MAX_PASSWORD_CHARS: usize = 120;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "tables/index.ts")]
#[serde(rename_all = "lowercase")]
pub enum TableStatus {
    /// Nobody hosts it yet.
    Waiting,
    Open,
    Full,
    Started,
    /// Its game started and the room is gone.
    Closed,
}

/// Response of `GET` and `PATCH`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "tables/index.ts")]
#[serde(rename_all = "camelCase")]
pub struct Table {
    pub id: String,
    pub name: String,
    pub format: GameFormat,
    pub seats: u8,
    pub players: u8,
    pub password_protected: bool,
    pub status: TableStatus,
}

/// Body of `POST`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableRequest {
    pub name: String,
    pub format: GameFormat,
    pub seats: u8,
    #[serde(default)]
    pub password: Option<String>,
}

impl TableRequest {
    pub fn is_valid(&self) -> bool {
        name_is_valid(&self.name)
            && format_is_valid(&self.format)
            && seats_are_valid(self.seats)
            && self
                .password
                .as_deref()
                .is_none_or(|password| text_fits(password, MAX_PASSWORD_CHARS))
    }
}

/// Body of `PATCH`. An absent field keeps its value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableChanges {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub format: Option<GameFormat>,
    #[serde(default)]
    pub seats: Option<u8>,
}

impl TableChanges {
    pub fn is_valid(&self) -> bool {
        self.name.as_deref().is_none_or(name_is_valid)
            && self.format.as_ref().is_none_or(format_is_valid)
            && self.seats.is_none_or(seats_are_valid)
    }
}

/// Query of `GET`, `PATCH` and `DELETE`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TableQuery {
    pub id: String,
}

/// Response of `POST`. `token` authorizes `PATCH` and `DELETE` as
/// `Authorization: Bearer`. `invite_path` is relative to the web client.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReservedTable {
    pub id: String,
    pub token: String,
    pub invite_path: String,
    pub expires_in_s: u64,
}

fn name_is_valid(name: &str) -> bool {
    !name.trim().is_empty() && text_fits(name, MAX_NAME_CHARS)
}

fn format_is_valid(format: &GameFormat) -> bool {
    !matches!(
        format,
        GameFormat::Any | GameFormat::Draft | GameFormat::Sealed
    )
}

fn seats_are_valid(seats: u8) -> bool {
    (MIN_SEATS..=MAX_SEATS).contains(&seats)
}
