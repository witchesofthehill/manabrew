use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::{ConnectInfo, DefaultBodyLimit, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware;
use axum::response::Json;
use axum::routing::get;
use axum::Router;

use crate::analytics::GameEndReason;
use crate::cleanup::remove_lobby_room;
use crate::connection::{broadcast_to_room, forwarded_client_ip, publish_room_update};
use crate::directory::{allow_any_origin, new_bearer_token, presented_token_hash, token_hash};
use crate::error::ServerError;
use crate::protocol::tables::{
    ReservedTable, Table, TableChanges, TableQuery, TableRequest, TableStatus, TABLES_PATH,
};
use crate::protocol::{RoomStatus, ServerMessage};
use crate::state::ServerState;

const TABLE_TTL: Duration = Duration::from_secs(3600);
const MAX_TABLES: usize = 500;
const MAX_TABLES_PER_IP: usize = 20;
const MAX_BODY_BYTES: usize = 4096;

struct Reservation {
    settings: TableRequest,
    token_hash: [u8; 32],
    owner_ip: String,
    expires_at: Instant,
    started: bool,
}

/// Lock this before touching `ServerState::rooms`, never while holding a room.
#[derive(Default)]
pub struct Tables {
    reservations: HashMap<String, Reservation>,
}

impl Tables {
    fn remove_expired(&mut self, state: &ServerState) {
        let now = Instant::now();
        self.reservations
            .retain(|id, table| table.expires_at > now || state.rooms.contains_key(id));
    }

    fn owned(&mut self, id: &str, token_hash: [u8; 32]) -> Result<&mut Reservation, StatusCode> {
        self.reservations
            .get_mut(id)
            .filter(|table| table.token_hash == token_hash)
            .ok_or(StatusCode::NOT_FOUND)
    }

    /// The settings to host table `id` with, when nobody hosts it.
    pub fn claim(
        &mut self,
        state: &ServerState,
        id: &str,
        password: Option<&str>,
    ) -> Result<TableRequest, ServerError> {
        self.remove_expired(state);
        let table = self
            .reservations
            .get(id)
            .filter(|table| !table.started && !state.rooms.contains_key(id))
            .ok_or_else(|| ServerError::RoomNotFound(id.to_string()))?;
        if table.settings.password.is_some() && table.settings.password.as_deref() != password {
            return Err(ServerError::IncorrectPassword);
        }
        Ok(table.settings.clone())
    }

    pub fn mark_started(&mut self, id: &str) {
        if let Some(table) = self.reservations.get_mut(id) {
            table.started = true;
        }
    }
}

pub fn router(state: Arc<ServerState>) -> Router {
    Router::new()
        .route(
            TABLES_PATH,
            get(show_table)
                .post(reserve_table)
                .patch(update_table)
                .delete(close_table),
        )
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(middleware::from_fn(allow_any_origin))
        .with_state(state)
}

fn describe(state: &ServerState, id: &str, table: &Reservation) -> Table {
    if let Some(room) = state.rooms.get(id) {
        let info = room.to_room_info();
        let players = room.seated_count() as u8;
        return Table {
            id: id.to_string(),
            name: info.room_name,
            format: info.format,
            seats: info.max_players,
            players,
            password_protected: info.password_protected,
            status: match info.status {
                RoomStatus::Lobby if players < info.max_players => TableStatus::Open,
                RoomStatus::Lobby => TableStatus::Full,
                RoomStatus::InGame | RoomStatus::Finished => TableStatus::Started,
            },
        };
    }
    Table {
        id: id.to_string(),
        name: table.settings.name.clone(),
        format: table.settings.format.clone(),
        seats: table.settings.seats,
        players: 0,
        password_protected: table.settings.password.is_some(),
        status: if table.started {
            TableStatus::Closed
        } else {
            TableStatus::Waiting
        },
    }
}

async fn show_table(
    State(state): State<Arc<ServerState>>,
    Query(query): Query<TableQuery>,
) -> Result<Json<Table>, StatusCode> {
    let mut tables = state.tables.lock().unwrap();
    tables.remove_expired(&state);
    let table = tables
        .reservations
        .get(&query.id)
        .ok_or(StatusCode::NOT_FOUND)?;
    Ok(Json(describe(&state, &query.id, table)))
}

async fn reserve_table(
    State(state): State<Arc<ServerState>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(mut request): Json<TableRequest>,
) -> Result<(StatusCode, Json<ReservedTable>), StatusCode> {
    if !request.is_valid() {
        return Err(StatusCode::BAD_REQUEST);
    }
    request.password = request.password.filter(|password| !password.is_empty());
    let owner_ip = forwarded_client_ip(&headers).unwrap_or_else(|| peer.ip().to_string());
    let id = uuid::Uuid::new_v4().to_string();
    let token = new_bearer_token();

    let mut tables = state.tables.lock().unwrap();
    tables.remove_expired(&state);
    let from_ip = tables
        .reservations
        .values()
        .filter(|table| table.owner_ip == owner_ip)
        .count();
    if tables.reservations.len() >= MAX_TABLES || from_ip >= MAX_TABLES_PER_IP {
        return Err(StatusCode::TOO_MANY_REQUESTS);
    }
    tables.reservations.insert(
        id.clone(),
        Reservation {
            settings: request,
            token_hash: token_hash(&token),
            owner_ip,
            expires_at: Instant::now() + TABLE_TTL,
            started: false,
        },
    );
    Ok((
        StatusCode::CREATED,
        Json(ReservedTable {
            invite_path: format!("/play/shared?room={id}"),
            id,
            token,
            expires_in_s: TABLE_TTL.as_secs(),
        }),
    ))
}

async fn update_table(
    State(state): State<Arc<ServerState>>,
    Query(query): Query<TableQuery>,
    headers: HeaderMap,
    Json(changes): Json<TableChanges>,
) -> Result<Json<Table>, StatusCode> {
    let token_hash = presented_token_hash(&headers)?;
    if !changes.is_valid() {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut tables = state.tables.lock().unwrap();
    tables.remove_expired(&state);
    let table = tables.owned(&query.id, token_hash)?;
    if table.started {
        return Err(StatusCode::CONFLICT);
    }
    if let Some(mut room) = state.rooms.get_mut(&query.id) {
        if room.status != RoomStatus::Lobby {
            return Err(StatusCode::CONFLICT);
        }
        if let Some(name) = &changes.name {
            room.room_name = name.clone();
        }
        if let Some(format) = &changes.format {
            room.set_format(format.clone());
        }
        if let Some(seats) = changes.seats {
            room.set_max_players(seats);
        }
    }
    if let Some(name) = changes.name {
        table.settings.name = name;
    }
    if let Some(format) = changes.format {
        table.settings.format = format;
    }
    if let Some(seats) = changes.seats {
        table.settings.seats = seats;
    }
    table.expires_at = Instant::now() + TABLE_TTL;
    let described = describe(&state, &query.id, table);
    drop(tables);
    publish_room_update(&state, &query.id);
    Ok(Json(described))
}

async fn close_table(
    State(state): State<Arc<ServerState>>,
    Query(query): Query<TableQuery>,
    headers: HeaderMap,
) -> Result<StatusCode, StatusCode> {
    let token_hash = presented_token_hash(&headers)?;
    let mut tables = state.tables.lock().unwrap();
    tables.remove_expired(&state);
    if tables.owned(&query.id, token_hash)?.started {
        return Err(StatusCode::CONFLICT);
    }
    let in_lobby = state
        .rooms
        .get(&query.id)
        .map(|room| room.status == RoomStatus::Lobby);
    if in_lobby == Some(false) {
        return Err(StatusCode::CONFLICT);
    }
    if in_lobby.is_some() {
        // `not_in_room` is for clients that predate `table_closed`.
        for error in [ServerError::TableClosed, ServerError::NotInRoom] {
            broadcast_to_room(
                &state,
                &query.id,
                &ServerMessage::Error {
                    code: error.code().into(),
                    message: error.to_string(),
                },
            );
        }
        remove_lobby_room(&state, &query.id, GameEndReason::HostEnded);
    }
    tables.reservations.remove(&query.id);
    Ok(StatusCode::NO_CONTENT)
}
