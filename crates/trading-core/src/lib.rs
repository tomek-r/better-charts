//! Domain logic shared by application clients.
//!
//! Includes protocol validation, risk calculations, volume analysis, chart
//! types, and the domain foundation for recording execution commands.

pub mod chart_types;
pub mod daily_change;
pub mod execution;
pub mod footprint;
pub mod margin_projection;
pub mod partial_close;
pub mod position_sizing;
pub mod protocol;
pub mod quote_sessions;
pub mod symbol_cache;
#[cfg(test)]
mod test_clock;
pub mod tick_bars;
pub mod volume_profile;
