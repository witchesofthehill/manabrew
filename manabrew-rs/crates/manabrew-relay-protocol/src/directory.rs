//! The room directory: the relay's HTTP listing contract at [`ROOMS_PATH`].
//! Field names are camelCase, unlike the WebSocket messages, because the
//! publish calls follow Forge's room directory (Card-Forge/forge#13115).
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{RoomInfo, RoomStatus};

pub const ROOMS_PATH: &str = "/api/v1/rooms";

pub const MAX_NAME_CHARS: usize = 120;
pub const MAX_FORMAT_CHARS: usize = 240;
pub const MAX_LANGUAGE_CHARS: usize = 32;
pub const MAX_VERSION_CHARS: usize = 80;
pub const MAX_DESCRIPTION_CHARS: usize = 240;
pub const MAX_ADDRESS_CHARS: usize = 253;
pub const ADDRESS_FORBIDDEN_CHARS: &str = "[]/?#@\\";
pub const MIN_CAPACITY: u8 = 2;
pub const MAX_CAPACITY: u8 = 16;

/// The app that can join a listing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "directory/index.ts")]
#[serde(rename_all = "lowercase")]
pub enum DirectoryClient {
    Forge,
    Manabrew,
}

/// How a joiner reaches the game.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "directory/index.ts")]
#[serde(tag = "connection", rename_all = "lowercase")]
pub enum ListingConnection {
    /// The host listens here and the joiner connects to it.
    Direct { address: String, port: u16 },
    /// A room on this relay: `ClientMessage::JoinRoom` with the listing `id`,
    /// then `ServerMessage::RoomTransport` hands members their endpoints.
    Relay,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "directory/index.ts")]
#[serde(rename_all = "lowercase")]
pub enum ListingStatus {
    Open,
    Full,
    Started,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "directory/index.ts")]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub id: String,
    pub client: DirectoryClient,
    pub name: String,
    pub format: String,
    pub language: String,
    pub capacity: u8,
    pub players: u8,
    pub available_slots: u8,
    #[serde(flatten)]
    #[ts(flatten)]
    pub connection: ListingConnection,
    pub version: String,
    pub description: String,
    pub status: ListingStatus,
    pub updated_at: String,
}

impl Listing {
    /// A relay room as the directory shows it. `None` when a stranger cannot
    /// join it from a listing: nobody is seated, or it needs a password.
    pub fn from_room(room: &RoomInfo, updated_at: String) -> Option<Listing> {
        let players = room.players.len() as u8;
        if players == 0 || room.password_protected {
            return None;
        }
        let status = match room.status {
            RoomStatus::Lobby if players < room.max_players => ListingStatus::Open,
            RoomStatus::Lobby => ListingStatus::Full,
            RoomStatus::InGame | RoomStatus::Finished => ListingStatus::Started,
        };
        Some(Listing {
            id: room.room_id.clone(),
            client: DirectoryClient::Manabrew,
            name: room.room_name.clone(),
            format: format!("{:?}", room.format),
            language: String::new(),
            capacity: room.max_players,
            players,
            available_slots: room.max_players.saturating_sub(players),
            connection: ListingConnection::Relay,
            version: room.protocol_version.to_string(),
            description: String::new(),
            status,
            updated_at,
        })
    }
}

/// Body of `POST` (publish) and of `PUT` or `PATCH` (update). A published
/// listing is always [`ListingConnection::Direct`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListingAnnouncement {
    pub client: DirectoryClient,
    pub name: String,
    pub format: String,
    pub language: String,
    pub capacity: u8,
    pub players: u8,
    pub address: String,
    pub port: u16,
    pub version: String,
    pub description: String,
    /// Required `true` on publish: the host agreed to show the address.
    #[serde(default)]
    pub public_address_accepted: bool,
    /// Required on update; publish always opens the listing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<ListingStatus>,
}

impl ListingAnnouncement {
    pub fn is_valid(&self) -> bool {
        self.client != DirectoryClient::Manabrew
            && text_fits(&self.name, MAX_NAME_CHARS)
            && text_fits(&self.format, MAX_FORMAT_CHARS)
            && !self.format.trim().is_empty()
            && text_fits(&self.language, MAX_LANGUAGE_CHARS)
            && text_fits(&self.version, MAX_VERSION_CHARS)
            && text_fits(&self.description, MAX_DESCRIPTION_CHARS)
            && text_fits(&self.address, MAX_ADDRESS_CHARS)
            && !self.address.is_empty()
            && !self
                .address
                .contains(|c: char| c.is_whitespace() || ADDRESS_FORBIDDEN_CHARS.contains(c))
            && (MIN_CAPACITY..=MAX_CAPACITY).contains(&self.capacity)
            && (1..=self.capacity).contains(&self.players)
            && self.port != 0
    }

    pub fn into_listing(self, id: String, status: ListingStatus, updated_at: String) -> Listing {
        Listing {
            id,
            client: self.client,
            name: self.name,
            format: self.format,
            language: self.language,
            capacity: self.capacity,
            players: self.players,
            available_slots: self.capacity - self.players,
            connection: ListingConnection::Direct {
                address: self.address,
                port: self.port,
            },
            version: self.version,
            description: self.description,
            status,
            updated_at,
        }
    }
}

pub(crate) fn text_fits(value: &str, max_chars: usize) -> bool {
    value.chars().count() <= max_chars && !value.chars().any(char::is_control)
}

/// Query of `GET`: whose listings to return.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListingsQuery {
    pub client: DirectoryClient,
}

/// Response of `GET`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "directory/index.ts")]
pub struct Listings {
    pub rooms: Vec<Listing>,
}

/// Query of update and close: the published listing they act on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublishedListingQuery {
    pub id: String,
}

/// Response of `POST`. `token` is the listing token: the publisher sends it
/// as `Authorization: Bearer` to update or close this listing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublishedListing {
    pub id: String,
    pub token: String,
}

/// Response of `PUT` and `PATCH`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListingSaved {
    pub saved: bool,
}

/// Response of `DELETE`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListingClosed {
    pub closed: bool,
}
