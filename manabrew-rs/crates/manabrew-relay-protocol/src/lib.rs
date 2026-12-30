//! Relay wire protocol: the session handshake, lobby management and game
//! transport envelopes exchanged between clients and `manabrew-server`.
//! Engine and UI DTOs live in `manabrew-protocol`.
pub mod directory;
pub mod identity_token;
pub mod state_delta;
pub mod tables;

pub use manabrew_protocol::deck_dto::Deck;
pub use manabrew_protocol::game::{EngineKind, GameFormat};
pub use manabrew_protocol::telemetry::EnginePlayStats;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

// The wire-compat number IS the crate major: a breaking wire change must ship
// as a breaking (major) release of this crate, never as a separate constant.
pub const PROTOCOL_VERSION: u32 = major_of(env!("CARGO_PKG_VERSION_MAJOR"));

const fn major_of(major: &str) -> u32 {
    let bytes = major.as_bytes();
    let mut value = 0u32;
    let mut i = 0;
    while i < bytes.len() {
        value = value * 10 + (bytes[i] - b'0') as u32;
        i += 1;
    }
    value
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub struct PlayerDeckInfo {
    pub username: String,
    pub deck_name: String,
    pub deck: Deck,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub published_deck_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub commander_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct IdentityProof {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "lobby/index.ts")]
pub enum ClientPlatform {
    Web,
    Pwa,
    Desktop,
    Mobile,
    #[default]
    Unknown,
}

/// Why the client is or is not running the engine in its own browser. The
/// relay never acts on it; it exists so the hosted-node population can be told
/// apart from the browsers that chose not to use it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "lobby/index.ts")]
pub enum EngineGate {
    InBrowser,
    Ios,
    Isolation,
    TrialTimeout,
    TrialFailed,
    Disabled,
    #[default]
    Unknown,
}

impl EngineGate {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::InBrowser => "in_browser",
            Self::Ios => "ios",
            Self::Isolation => "isolation",
            Self::TrialTimeout => "trial_timeout",
            Self::TrialFailed => "trial_failed",
            Self::Disabled => "disabled",
            Self::Unknown => "unknown",
        }
    }
}

impl ClientPlatform {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Web => "web",
            Self::Pwa => "pwa",
            Self::Desktop => "desktop",
            Self::Mobile => "mobile",
            Self::Unknown => "unknown",
        }
    }
}

/// A peer's addressing information for the direct data plane.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransportEndpoint {
    pub endpoint_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relay_url: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub direct_addrs: Vec<String>,
    /// Data planes this peer speaks, most preferred first. Seats follow the host's.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kinds: Vec<String>,
}

impl TransportEndpoint {
    /// Whether this peer advertises a plane.
    pub fn speaks(&self, kind: &str) -> bool {
        self.kinds.iter().any(|k| k == kind)
    }
}

/// An ICE server, shaped like the `RTCIceServer` dictionary.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IceServer {
    pub urls: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential: Option<String>,
}

/// How one seat's game traffic travelled, reported by the room's engine host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SeatTransportReport {
    pub username: String,
    /// One of the `TRANSPORT_*` constants.
    pub transport: String,
}

/// One end's account of one direct-plane attempt. Every field is a client claim.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PlaneQualityReport {
    /// The other end's relay-attested username.
    pub peer: String,
    /// One of [`PLANE_OUTCOMES`]; anything else is dropped.
    pub outcome: String,
    /// The plane attempted, a `TRANSPORT_*` constant.
    pub plane: String,
    /// [`PLANE_PHASE_SETTLED`] once per attempt, then [`PLANE_PHASE_MEASURED`].
    pub phase: String,
    /// First offer to open channel.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub connect_ms: Option<u32>,
    /// Median round trip measured on the channel itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rtt_ms: Option<u32>,
    /// The same session's relay round trip, sampled at the same time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relay_rtt_ms: Option<u32>,
    /// The winning ICE pair as `local/remote`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub candidate_pair: Option<String>,
}

pub const PLANE_PHASE_SETTLED: &str = "settled";
pub const PLANE_PHASE_MEASURED: &str = "measured";

pub const PLANE_OUTCOME_CONNECTED: &str = "connected";
pub const PLANE_OUTCOME_FAILED: &str = "failed";
pub const PLANE_OUTCOME_TIMEOUT: &str = "timeout";

/// Outcomes the relay records; anything else is dropped.
pub const PLANE_OUTCOMES: &[&str] = &[
    PLANE_OUTCOME_CONNECTED,
    PLANE_OUTCOME_FAILED,
    PLANE_OUTCOME_TIMEOUT,
];

pub const ACQUISITION_SOURCES: &[&str] = &[
    "direct", "landing", "reddit", "discord", "search", "ai", "youtube", "social", "github",
    "invite", "other",
];

/// Longest `candidate_pair` the relay records.
pub const MAX_CANDIDATE_PAIR_BYTES: usize = 64;

/// Longest duration the relay records; ten minutes.
pub const MAX_PLANE_MS: u32 = 600_000;

/// A browser pair on an `RTCDataChannel`.
pub const TRANSPORT_WEBRTC: &str = "webrtc";

/// Names for [`TransportEndpoint::kinds`].
pub const TRANSPORT_KIND_WEBRTC: &str = "webrtc";

/// One room member's endpoint. `username` is relay-attested, never client supplied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransportMember {
    pub username: String,
    pub endpoint: TransportEndpoint,
    #[serde(default)]
    pub host: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
#[allow(clippy::large_enum_variant)]
pub enum ClientMessage {
    Authenticate {
        /// Legacy name field, read only when `identity` carries no token.
        /// The session name is the `handle` claim of `identity.token`
        /// ([`identity_token`]); remove this field in the next major.
        #[serde(default)]
        username: String,
        password: String,
        #[serde(default)]
        service: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        identity: Option<IdentityProof>,
        #[serde(default)]
        client_platform: ClientPlatform,
        /// The client's app version (`APP_VERSION`), when it sends one. Absent
        /// means a build older than the one that started reporting it, which is
        /// how the relay decides what wire features that seat can handle.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        client_version: Option<String>,
        #[serde(default)]
        engine_gate: EngineGate,
        // One of `ACQUISITION_SOURCES`; the relay records anything else as `other`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        acquisition_source: Option<String>,
    },

    Ping,

    ListRooms,

    ListPlayers,

    /// The session entered or left a game running on its own machine. `None`
    /// clears it. Such a game opens no room and sends no state, so the relay
    /// has no other way to know it is happening.
    SetLocalGame {
        #[serde(default)]
        kind: Option<LocalGameKind>,
    },

    CreateRoom {
        room_name: String,
        max_players: u8,
        format: GameFormat,
        #[serde(default)]
        protocol_version: u32,
        #[serde(default)]
        hosted: bool,
        #[serde(default)]
        engine: EngineKind,
        #[serde(default)]
        draft_config: Option<DraftConfig>,
        #[serde(default)]
        sealed_config: Option<SealedConfig>,
        #[serde(default)]
        official_key: Option<String>,
        #[serde(default)]
        password: Option<String>,
        #[serde(default)]
        reconnect_timeout_s: Option<u32>,
        #[serde(default)]
        table_style: Option<String>,
        #[serde(default)]
        hosted_by: Option<String>,
        /// Hosts the table reserved under this id at `tables::TABLES_PATH`.
        /// The reservation's name, format, seats and password win.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        table_id: Option<String>,
    },

    JoinRoom {
        room_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        seat_index: Option<u8>,
        #[serde(default)]
        observe: bool,
        #[serde(default)]
        as_bot: bool,
        #[serde(default)]
        password: Option<String>,
    },

    ResumeRoom(ResumeRoomRequest),

    LeaveRoom,

    SetReady {
        ready: bool,
    },

    SetDeckSelection {
        deck_name: String,
        deck: Deck,
        #[serde(default)]
        published_deck_id: Option<String>,
        commander_name: Option<String>,
        #[serde(default)]
        avatar_url: Option<String>,
    },

    SetFormat {
        format: GameFormat,
    },

    SetAllowSpectators {
        allow: bool,
    },

    SetMaxPlayers {
        max_players: u8,
    },

    SetAutoStart {
        enabled: bool,
    },

    StartGame {
        #[serde(default)]
        format: Option<GameFormat>,
    },

    EndGame {
        game_id: String,
    },

    FinishGame {
        game_id: String,
    },

    SetRematchIntent {
        game_id: String,
        intent: RematchIntent,
    },

    ReturnToLobby {
        game_id: String,
    },

    ReportEngineStats {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        game_id: Option<String>,
        stats: EnginePlayStats,
    },

    /// How the game ended, from the seat that ran the engine. The relay
    /// stopped reading it out of the state stream, which need not pass
    /// through it any more.
    ReportGameOutcome {
        game_id: String,
        outcome: GameOutcomeReport,
    },

    RequestResync,

    BroadcastState {
        state: serde_json::Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        /// A null value will broadcast to the whole room
        target_player: Option<String>,
    },

    TurnChange {
        new_active_player: String,
        turn_number: u32,
    },
    /// Which transport each seat's traffic took for this game. Analytics only.
    ReportTransport {
        game_id: String,
        seats: Vec<SeatTransportReport>,
    },

    /// Publishes, or with `None` withdraws, this session's data-plane endpoint.
    AnnounceTransport {
        #[serde(default)]
        endpoint: Option<TransportEndpoint>,
    },

    /// An opaque signalling blob for a room member, named by username.
    SignalPeer {
        to: String,
        payload: serde_json::Value,
    },

    /// How one direct-plane attempt turned out, sent by the seat. Analytics only.
    ReportPlaneQuality {
        report: PlaneQualityReport,
    },

    /// Replaces the seats held by players the relay has no session for. Only
    /// the host of a hosted, unofficial room in Lobby may send it.
    SetExternalSeats {
        seats: Vec<ExternalSeat>,
    },

    SendChat {
        scope: ChatScope,
        text: String,
    },

    InviteToRoom {
        username: String,
    },

    EnterQueue {
        format: GameFormat,
        pod_sizes: Vec<u8>,
        decks: Vec<QueuedDeck>,
        #[serde(default)]
        can_host: bool,
    },

    AcceptQueueStep {
        bracket: u8,
    },

    /// Replaces every bracket searched beyond the queued decks' own.
    SetQueueSteps {
        steps: Vec<u8>,
    },

    AcceptBotFill,

    AcceptMatch {
        #[serde(default)]
        deck_index: Option<usize>,
    },

    DeclineMatch,

    AnnounceTable {
        bracket: Option<u8>,
    },

    AnswerTableCall {
        room_id: String,
        join: bool,
        #[serde(default)]
        deck_index: Option<usize>,
    },

    LeaveQueue,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub struct QueuedDeck {
    pub deck_name: String,
    pub deck: Deck,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub published_deck_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub commander_name: Option<String>,
    pub bracket: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub struct QueueBracketCount {
    pub bracket: u8,
    pub players: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum ServerMessage {
    Pong,

    AuthResult {
        success: bool,
        player_id: Option<String>,
        reconnected: Option<bool>,
        error: Option<String>,
        /// Wire features this relay understands, so a newer client can stay
        /// quiet instead of sending a message an older one would reject with
        /// a parse error. Absent from relays built before the list existed.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        features: Vec<String>,
        /// Where this relay serves card art, when it serves any. A self-hosted
        /// box holding the images is the reason to run one, and the client
        /// cannot guess the port. Absent means fall back to the CDN.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        art_base_url: Option<String>,
    },

    SessionTakenOver,

    RoomList {
        rooms: Vec<RoomInfo>,
    },

    PlayerList {
        players: Vec<PlayerInfo>,
    },

    RoomCreated {
        room_id: String,
        room_name: String,
        room: RoomInfo,
        #[serde(default)]
        resume_token: Option<String>,
    },

    RoomResumed {
        room: RoomInfo,
    },

    PlayerJoined {
        room_id: String,
        username: String,
    },

    PlayerLeft {
        room_id: String,
        username: String,
    },

    PlayerConnected {
        username: String,
    },

    PlayerDisconnected {
        username: String,
    },

    ReadyStateChanged {
        username: String,
        ready: bool,
    },

    RoomUpdate {
        room: RoomInfo,
    },

    GameStarted {
        room_id: String,
        game_id: String,
        player_order: Vec<String>,
        player_decks: Vec<PlayerDeckInfo>,
        starting_life: i32,
    },

    StateUpdate {
        from_player: String,
        state: serde_json::Value,
    },

    TurnChanged {
        from_player: String,
        new_active_player: String,
        turn_number: u32,
    },

    GameAborted {
        room_id: String,
    },

    Error {
        code: String,
        message: String,
    },

    ServerShuttingDown {
        reconnect_in_s: u32,
    },
    /// The room's data-plane roster. Sent only to room members.
    RoomTransport {
        room_id: String,
        /// STUN, and TURN where configured, for the WebRTC plane.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        ice_servers: Vec<IceServer>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        host: Option<TransportMember>,
        members: Vec<TransportMember>,
    },

    /// A signalling blob from a room member. `from` is relay-attested.
    PeerSignal {
        from: String,
        payload: serde_json::Value,
    },

    ChatMessage(ChatMessage),

    ChatHistory {
        scope: ChatScope,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        room_id: Option<String>,
        messages: Vec<ChatMessage>,
    },

    RoomInvite {
        from: String,
        room: RoomInfo,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        password: Option<String>,
    },

    QueueStatus {
        queued: bool,
        brackets: Vec<u8>,
        waiting: Vec<QueueBracketCount>,
    },

    /// No full pod formed at the queued brackets yet. The client asks the
    /// player whether to take an adjacent one; `AcceptQueueStep` or
    /// `SetQueueSteps` widens it.
    QueueStepOffer {
        down: Option<u8>,
        up: Option<u8>,
        waiting: Vec<QueueBracketCount>,
    },

    /// Players share a bracket but the pod is not full. The client asks
    /// whether to start with Manabot in the empty seats; `AcceptBotFill`
    /// opts in. A partial pod forms only when every member opted in.
    QueueBotFillOffer {
        players: u32,
    },

    /// A pod formed. The relay seats it once every member sent `AcceptMatch`
    /// and left any local game; `busy` members were in one when it formed.
    MatchProposal {
        bracket: u8,
        pod_size: u8,
        players: u32,
        expires_s: u32,
        #[serde(default)]
        busy: u32,
    },

    /// How many members of the pending `MatchProposal` have accepted. Sent to
    /// every member after each accept.
    MatchProposalAccepts {
        accepted: u32,
    },

    /// An open table at one of the player's queued brackets needs players.
    /// The first `AnswerTableCall` joins take the seats; extra joins open a
    /// new table that is called the same way.
    TableCall {
        room_id: String,
        host: String,
        bracket: u8,
        seats: u8,
        pod_size: u8,
        expires_s: u32,
    },

    MatchFound {
        room: RoomInfo,
        host: String,
        bracket: u8,
        deck_name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        resume_token: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ChatScope {
    Lobby,
    Room,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub scope: ChatScope,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_id: Option<String>,
    pub from: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub qualification: Option<String>,
    pub text: String,
    pub sent_at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seal: Option<String>,
}

pub const CHAT_MESSAGE_MAX_CHARS: usize = 500;
pub const HOSTED_BY_MAX_CHARS: usize = 64;
pub const CHAT_HISTORY_MAX_MESSAGES: usize = 100;
pub const CHAT_HISTORY_MAX_AGE_MS: u64 = 24 * 60 * 60 * 1000;
pub const CHAT_MIN_INTERVAL_MS: u64 = 400;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub struct ResumeRoomRequest {
    pub room_id: String,
    pub resume_token: String,
    pub room_name: String,
    pub max_players: u8,
    pub format: GameFormat,
    #[serde(default)]
    pub hosted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub allow_spectators: Option<bool>,
    #[serde(default)]
    pub engine: EngineKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub official_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub hosted_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub password: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reconnect_timeout_s: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub table_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub draft_config: Option<DraftConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sealed_config: Option<SealedConfig>,
    pub player_order: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub seat_indices: Option<Vec<u8>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub external_seats: Option<Vec<ExternalSeat>>,
    pub player_decks: Vec<PlayerDeckInfo>,
    pub starting_life: i32,
    #[serde(default)]
    pub bot_players: Vec<String>,
    pub game_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomInfo {
    pub room_id: String,
    pub room_name: String,
    pub host: String,
    #[serde(default)]
    pub protocol_version: u32,
    #[serde(default)]
    pub hosted: bool,
    #[serde(default)]
    pub official: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hosted_by: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub external_seats: Vec<ExternalSeat>,
    #[serde(default)]
    pub password_protected: bool,
    #[serde(default)]
    pub allow_spectators: bool,
    #[serde(default)]
    pub can_spectate: bool,
    #[serde(default)]
    pub spectator_count: usize,
    pub players: Vec<RoomPlayerInfo>,
    pub max_players: u8,
    pub format: GameFormat,
    pub status: RoomStatus,
    #[serde(default)]
    pub engine: EngineKind,
    #[serde(default = "default_reconnect_timeout_s")]
    pub reconnect_timeout_s: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub draft_config: Option<DraftConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sealed_config: Option<SealedConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matchmade_bracket: Option<u8>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub matchmade_bot_fill: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_bracket: Option<u8>,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rematch: Option<RematchInfo>,
}

pub const DEFAULT_RECONNECT_TIMEOUT_S: u32 = 60;

/// A seat held by someone playing through the host's own server, not through
/// this relay. The name is the host's word and is never a relay username.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub struct ExternalSeat {
    pub seat_index: u8,
    pub name: String,
}

pub const EXTERNAL_SEAT_NAME_MAX_CHARS: usize = 32;

fn default_reconnect_timeout_s() -> u32 {
    DEFAULT_RECONNECT_TIMEOUT_S
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub struct SealedConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub set_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cube_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cube_name: Option<String>,
    #[serde(default)]
    pub singleton: bool,
    pub num_boosters: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub base_seed: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub struct DraftConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub set_code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cube_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub cube_name: Option<String>,
    pub rounds: u8,
    pub picks_per_pass: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pick_seconds: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "number")]
    pub seed: Option<u64>,
    pub fill_with_bots: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomPlayerInfo {
    pub username: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seat_index: Option<u8>,
    pub ready: bool,
    pub connected: bool,
    #[serde(default)]
    pub is_bot: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selected_deck_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerInfo {
    pub username: String,
    pub player_id: String,
    pub connected: bool,
    #[serde(default)]
    pub verified: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub qualification: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub room_id: Option<String>,
    /// In a game on their own machine rather than in a relay room. Never set
    /// at the same time as `room_id`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local_game: Option<LocalGameKind>,
    /// Brackets this player is searching for a match at; empty when not searching.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub searching_brackets: Vec<u8>,
    /// Opaque to clients: the session's IP sealed together with its handle,
    /// which only the hub can open. Carried verbatim into chat reports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seal: Option<String>,
}

/// Names [`ClientMessage::SetLocalGame`] in `AuthResult::features`.
pub const FEATURE_LOCAL_GAME: &str = "local_game";
/// Names [`ClientMessage::SendChat`] in `AuthResult::features`.
pub const FEATURE_CHAT: &str = "chat";
/// Names [`ClientMessage::InviteToRoom`] in `AuthResult::features`.
pub const FEATURE_ROOM_INVITES: &str = "room_invites";
/// Names [`ClientMessage::ReportGameOutcome`] in `AuthResult::features`.
pub const FEATURE_GAME_OUTCOME: &str = "game_outcome";
pub const FEATURE_LIMITED_SESSIONS: &str = "limited_sessions";
pub const FEATURE_LIMITED_DRAFT_CLOCKS: &str = "limited_draft_clocks";
pub const FEATURE_LIMITED_SESSION_RECOVERY: &str = "limited_session_recovery";
pub const FEATURE_GAME_REMATCH: &str = "game_rematch";
pub const FEATURE_ROOM_SEATS: &str = "room_seats";

/// Names [`ClientMessage::AnnounceTransport`] in `AuthResult::features`.
pub const FEATURE_ROOM_TRANSPORT: &str = "room_transport";

/// Names [`ClientMessage::SignalPeer`] in `AuthResult::features`.
pub const FEATURE_PEER_SIGNAL: &str = "peer_signal";

/// Names [`ClientMessage::ReportPlaneQuality`] in `AuthResult::features`.
pub const FEATURE_PLANE_QUALITY: &str = "plane_quality";

pub const FEATURE_CARD_COSMETICS: &str = "card_cosmetics";
pub const FEATURE_CARD_COSMETICS_V2: &str = "card_cosmetics_v2";
pub const FEATURE_CARD_COSMETICS_V3: &str = "card_cosmetics_v3";

/// Names [`ClientMessage::EnterQueue`] in `AuthResult::features`.
pub const FEATURE_MATCHMAKING: &str = "matchmaking";

/// Names [`ClientMessage::SetQueueSteps`] in `AuthResult::features`.
pub const FEATURE_QUEUE_STEPS: &str = "queue_steps";

pub const FEATURE_SPECTATORS: &str = "spectators";

/// Names [`ClientMessage::SetExternalSeats`] in `AuthResult::features`.
pub const FEATURE_EXTERNAL_SEATS: &str = "external_seats";

pub const FEATURES: &[&str] = &[
    FEATURE_EXTERNAL_SEATS,
    FEATURE_SPECTATORS,
    FEATURE_LOCAL_GAME,
    FEATURE_MATCHMAKING,
    FEATURE_QUEUE_STEPS,
    FEATURE_ROOM_TRANSPORT,
    FEATURE_PEER_SIGNAL,
    FEATURE_PLANE_QUALITY,
    FEATURE_CHAT,
    FEATURE_ROOM_INVITES,
    FEATURE_GAME_OUTCOME,
    FEATURE_GAME_REMATCH,
    FEATURE_ROOM_SEATS,
    FEATURE_CARD_COSMETICS,
    FEATURE_CARD_COSMETICS_V2,
    FEATURE_CARD_COSMETICS_V3,
    FEATURE_LIMITED_SESSIONS,
    FEATURE_LIMITED_DRAFT_CLOCKS,
    FEATURE_LIMITED_SESSION_RECOVERY,
];

/// Largest signalling blob the relay forwards.
pub const MAX_SIGNAL_BYTES: usize = 16 * 1024;

/// Longest `fatal_message` the relay keeps.
pub const MAX_FATAL_MESSAGE_CHARS: usize = 500;

/// Engine slots (`player-N`), never usernames: the relay holds the seat map
/// and does not take a name from a client.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameOutcomeReport {
    pub game_over: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub winner_slot: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conceded_slots: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fatal_message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turns: Option<u32>,
}

/// A game running on the player's own machine, which the relay never sees.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum LocalGameKind {
    /// Play vs AI.
    Singleplayer,
}

impl LocalGameKind {
    /// So the exporter can publish a zero for an unplayed kind rather than
    /// leaving its series stale at the last value it had.
    pub const ALL: &'static [Self] = &[Self::Singleplayer];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Singleplayer => "singleplayer",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum RoomStatus {
    Lobby,
    InGame,
    Finished,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub enum RematchIntent {
    Deciding,
    ChoosingDeck,
    Ready,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub struct RematchPlayerInfo {
    pub username: String,
    pub intent: RematchIntent,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "lobby/index.ts")]
pub struct RematchInfo {
    pub game_id: String,
    pub players: Vec<RematchPlayerInfo>,
    pub cancelled: bool,
}
