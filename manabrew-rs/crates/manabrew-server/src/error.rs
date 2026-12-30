use std::fmt;

#[derive(Debug)]
pub enum ServerError {
    AuthFailed(String),
    AuthTimeout,
    RoomNotFound(String),
    RoomFull(String),
    IncorrectPassword,
    InvalidSeatAssignment(String),
    NotInRoom,
    NotHost,
    PlayersNotReady,
    DeckNotSelected,
    AlreadyInRoom(String),
    GameAlreadyStarted,
    GameNotInProgress,
    FormatNotChosen,
    InvalidDraftConfig(String),
    InvalidResumeToken,
    DuplicateUsername(String),
    PlayerNotFound(String),
    PlayerInGame(String),
    InvalidChatMessage(String),
    ChatRateLimited,
    AccountRequired,
    InvalidQueue(String),
    EngineNotAllowed,
    TableClosed,
    WebSocket(Box<tokio_tungstenite::tungstenite::Error>),
    Serde(serde_json::Error),
}

impl fmt::Display for ServerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AuthFailed(msg) => write!(f, "Authentication failed: {msg}"),
            Self::AuthTimeout => write!(f, "Authentication timed out"),
            Self::RoomNotFound(id) => write!(f, "Room not found: {id}"),
            Self::RoomFull(id) => write!(f, "Room is full: {id}"),
            Self::IncorrectPassword => write!(f, "Incorrect room password"),
            Self::InvalidSeatAssignment(msg) => write!(f, "Invalid seat assignment: {msg}"),
            Self::NotInRoom => write!(f, "You are not in a room"),
            Self::NotHost => write!(f, "Only the host can do that"),
            Self::PlayersNotReady => write!(f, "Not all players are ready"),
            Self::DeckNotSelected => write!(f, "You must select a deck before getting ready"),
            Self::GameAlreadyStarted => write!(f, "Game has already started"),
            Self::GameNotInProgress => write!(f, "No game is in progress"),
            Self::FormatNotChosen => write!(f, "A format must be chosen before starting"),
            Self::InvalidDraftConfig(msg) => write!(f, "Invalid draft config: {msg}"),
            Self::InvalidResumeToken => write!(f, "Invalid resume token"),
            Self::AlreadyInRoom(id) => write!(f, "Already in room: {id}"),
            Self::DuplicateUsername(name) => write!(f, "Username already taken: {name}"),
            Self::PlayerNotFound(name) => write!(f, "Player not found: {name}"),
            Self::PlayerInGame(name) => write!(f, "Player is in a game: {name}"),
            Self::InvalidChatMessage(msg) => write!(f, "Invalid chat message: {msg}"),
            Self::ChatRateLimited => write!(f, "You are sending messages too quickly"),
            Self::AccountRequired => write!(f, "Sign in to chat in General"),
            Self::InvalidQueue(msg) => write!(f, "Cannot join the queue: {msg}"),
            Self::EngineNotAllowed => write!(f, "Bridged tables need a hosted, unofficial room"),
            Self::TableClosed => write!(f, "This table was closed"),
            Self::WebSocket(e) => write!(f, "WebSocket error: {e}"),
            Self::Serde(e) => write!(f, "Serialization error: {e}"),
        }
    }
}

impl std::error::Error for ServerError {}

impl ServerError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::AuthFailed(_) => "auth_failed",
            Self::AuthTimeout => "auth_timeout",
            Self::RoomNotFound(_) => "room_not_found",
            Self::RoomFull(_) => "room_full",
            Self::IncorrectPassword => "incorrect_password",
            Self::InvalidSeatAssignment(_) => "invalid_seat",
            Self::NotInRoom => "not_in_room",
            Self::NotHost => "not_host",
            Self::PlayersNotReady => "players_not_ready",
            Self::DeckNotSelected => "deck_not_selected",
            Self::GameAlreadyStarted => "game_already_started",
            Self::GameNotInProgress => "game_not_in_progress",
            Self::FormatNotChosen => "format_not_chosen",
            Self::InvalidDraftConfig(_) => "invalid_draft_config",
            Self::InvalidResumeToken => "invalid_resume_token",
            Self::AlreadyInRoom(_) => "already_in_room",
            Self::DuplicateUsername(_) => "duplicate_username",
            Self::PlayerNotFound(_) => "player_not_found",
            Self::PlayerInGame(_) => "player_in_game",
            Self::InvalidChatMessage(_) => "invalid_chat_message",
            Self::ChatRateLimited => "chat_rate_limited",
            Self::AccountRequired => "account_required",
            Self::InvalidQueue(_) => "invalid_queue",
            Self::EngineNotAllowed => "engine_not_allowed",
            Self::TableClosed => "table_closed",
            Self::WebSocket(_) => "websocket_error",
            Self::Serde(_) => "parse_error",
        }
    }
}

impl From<tokio_tungstenite::tungstenite::Error> for ServerError {
    fn from(e: tokio_tungstenite::tungstenite::Error) -> Self {
        Self::WebSocket(Box::new(e))
    }
}

impl From<serde_json::Error> for ServerError {
    fn from(e: serde_json::Error) -> Self {
        Self::Serde(e)
    }
}
