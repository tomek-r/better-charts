//! What a watchlist accepts: an account key within its limit, a name and a section title that are
//! present and at most as long as a name may be, and symbols a list holds once.

use super::{error::WatchlistError, store::WatchlistEntry};
use crate::chart_database::limits::is_present_within;
use crate::chart_database::{MAX_ACCOUNT_KEY_BYTES, MAX_SYMBOL_BYTES};
use std::collections::BTreeSet;

/// Longest accepted watchlist name and section title in bytes.
pub(super) const MAX_NAME_BYTES: usize = 128;

/// Refuses an account key that is absent or longer than an account key may be.
pub(super) fn check_account_key(account_key: &str) -> Result<(), WatchlistError> {
    if !is_present_within(account_key, MAX_ACCOUNT_KEY_BYTES) {
        let refusal = format!("The account key is 1 to {MAX_ACCOUNT_KEY_BYTES} bytes");
        return Err(WatchlistError::Invalid(refusal));
    }
    Ok(())
}

/// A list name as it is stored: trimmed, present and within [`MAX_NAME_BYTES`].
pub(super) fn clean_name(name: &str) -> Result<String, WatchlistError> {
    clean_label(name, "name")
}

/// The entries as they are stored, in the order the list shows them.
pub(super) fn clean_entries(
    entries: &[WatchlistEntry],
) -> Result<Vec<WatchlistEntry>, WatchlistError> {
    let cleaned = entries
        .iter()
        .map(clean_entry)
        .collect::<Result<Vec<_>, _>>()?;
    check_symbols_once(&cleaned)?;
    Ok(cleaned)
}

fn clean_entry(entry: &WatchlistEntry) -> Result<WatchlistEntry, WatchlistError> {
    match entry {
        WatchlistEntry::Symbol { symbol } => {
            check_symbol(symbol)?;
            Ok(WatchlistEntry::Symbol {
                symbol: symbol.clone(),
            })
        }
        WatchlistEntry::Section {
            title,
            is_collapsed,
        } => Ok(WatchlistEntry::Section {
            title: clean_label(title, "section title")?,
            is_collapsed: *is_collapsed,
        }),
    }
}

/// A list holds a symbol once, so a second entry naming the same symbol is refused.
fn check_symbols_once(entries: &[WatchlistEntry]) -> Result<(), WatchlistError> {
    let mut seen = BTreeSet::new();
    for entry in entries {
        if let WatchlistEntry::Symbol { symbol } = entry {
            if !seen.insert(symbol.as_str()) {
                let refusal = format!("{symbol} is already in this watchlist");
                return Err(WatchlistError::Invalid(refusal));
            }
        }
    }
    Ok(())
}

/// `label` trimmed, as it is stored; `subject` names it in the sentence the user reads.
fn clean_label(label: &str, subject: &str) -> Result<String, WatchlistError> {
    let trimmed = label.trim();
    if trimmed.is_empty() {
        let refusal = format!("A watchlist {subject} cannot be blank");
        return Err(WatchlistError::Invalid(refusal));
    }
    if trimmed.len() > MAX_NAME_BYTES {
        let refusal = format!("A watchlist {subject} is at most {MAX_NAME_BYTES} bytes");
        return Err(WatchlistError::Invalid(refusal));
    }
    Ok(trimmed.to_owned())
}

fn check_symbol(symbol: &str) -> Result<(), WatchlistError> {
    if symbol.trim().is_empty() {
        let refusal = "A watchlist symbol cannot be blank".to_owned();
        return Err(WatchlistError::Invalid(refusal));
    }
    if symbol.len() > MAX_SYMBOL_BYTES {
        let refusal = format!("A watchlist symbol is at most {MAX_SYMBOL_BYTES} bytes");
        return Err(WatchlistError::Invalid(refusal));
    }
    Ok(())
}
