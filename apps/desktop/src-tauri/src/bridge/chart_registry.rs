//! Registry of the charts the bridge has open and which one is active.

use super::chart_slots::ChartSlots;

/// Most charts the bridge holds open at once.
pub(crate) const MAX_OPEN_CHARTS: usize = 8;

/// Longest chart id accepted, covering every id a saved chart can carry.
const MAX_CHART_ID_LEN: usize = 64;

/// Id the registry falls back to when no saved chart could be read.
const DEFAULT_CHART_ID: &str = "main";

const INVALID_CHART_ID: &str = "invalid chart id";
const CHART_COUNT_OUT_OF_RANGE: &str = "between 1 and 8 charts can be open";
const DUPLICATE_CHART_ID: &str = "a chart is listed twice";
const ACTIVE_CHART_NOT_OPEN: &str = "the active chart is not open";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ChartId(String);

impl ChartId {
    pub(crate) fn parse(text: &str) -> Result<Self, String> {
        let length_allowed = !text.is_empty() && text.len() <= MAX_CHART_ID_LEN;
        if length_allowed && text.chars().all(is_id_character) {
            Ok(Self(text.to_string()))
        } else {
            Err(INVALID_CHART_ID.to_string())
        }
    }

    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
}

impl Default for ChartId {
    /// The id used when no saved chart could be read.
    fn default() -> Self {
        Self(DEFAULT_CHART_ID.to_string())
    }
}

fn is_id_character(character: char) -> bool {
    character.is_ascii_alphanumeric() || character == '_' || character == '-'
}

struct OpenChart {
    id: ChartId,
    slots: ChartSlots,
}

pub(crate) struct ChartRegistry {
    /// Open charts in the order they are shown.
    charts: Vec<OpenChart>,
    active: ChartId,
}

impl Default for ChartRegistry {
    fn default() -> Self {
        Self::with_first_chart(ChartId::default())
    }
}

impl ChartRegistry {
    pub(crate) fn with_first_chart(id: ChartId) -> Self {
        let chart = OpenChart {
            id: id.clone(),
            slots: ChartSlots::default(),
        };
        Self {
            charts: vec![chart],
            active: id,
        }
    }

    pub(crate) fn active(&self) -> &ChartId {
        &self.active
    }

    /// The active chart and its slots; the registry always holds the active
    /// chart open.
    pub(crate) fn active_chart(&self) -> (ChartId, ChartSlots) {
        let active = self.active();
        let slots = self.slots_of(active).unwrap_or_default();
        (active.clone(), slots)
    }

    /// The chart's slots; clones of them share the same underlying slots.
    pub(crate) fn slots_of(&self, id: &ChartId) -> Option<ChartSlots> {
        let chart = self.charts.iter().find(|chart| &chart.id == id)?;
        Some(chart.slots.clone())
    }

    /// The open charts in the order they are shown, each with its slots.
    pub(crate) fn charts(&self) -> Vec<(ChartId, ChartSlots)> {
        self.charts
            .iter()
            .map(|chart| (chart.id.clone(), chart.slots.clone()))
            .collect()
    }

    /// Replaces the open charts and the active one. Every check runs before
    /// anything changes, so a refusal leaves the registry as it was.
    pub(crate) fn show(&mut self, ids: Vec<ChartId>, active: ChartId) -> Result<(), String> {
        if ids.is_empty() || ids.len() > MAX_OPEN_CHARTS {
            return Err(CHART_COUNT_OUT_OF_RANGE.to_string());
        }
        if has_duplicate(&ids) {
            return Err(DUPLICATE_CHART_ID.to_string());
        }
        if !ids.contains(&active) {
            return Err(ACTIVE_CHART_NOT_OPEN.to_string());
        }
        self.charts = self.charts_for(ids);
        self.active = active;
        Ok(())
    }

    /// The open charts to hold for `ids`: a chart that was already open keeps
    /// its slots, a new one starts with empty slots.
    fn charts_for(&self, ids: Vec<ChartId>) -> Vec<OpenChart> {
        ids.into_iter()
            .map(|id| {
                let slots = self.slots_of(&id).unwrap_or_default();
                OpenChart { id, slots }
            })
            .collect()
    }
}

fn has_duplicate(ids: &[ChartId]) -> bool {
    ids.iter()
        .enumerate()
        .any(|(index, id)| ids.iter().skip(index + 1).any(|other| other == id))
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEX_ID: &str = "0123456789abcdef0123456789abcdef";

    fn chart_id(text: &str) -> ChartId {
        ChartId::parse(text).expect("chart id should be valid")
    }

    fn open_slots(registry: &ChartRegistry, id: &ChartId) -> ChartSlots {
        registry.slots_of(id).expect("chart should be open")
    }

    fn open_ids(registry: &ChartRegistry) -> Vec<String> {
        registry
            .charts()
            .into_iter()
            .map(|(id, _)| id.as_str().to_string())
            .collect()
    }

    fn symbol_of(slots: &ChartSlots) -> Option<String> {
        let market = slots.market.lock().expect("market slot lock");
        market.symbol.clone()
    }

    fn write_symbol(slots: &ChartSlots, symbol: &str) {
        let mut market = slots.market.lock().expect("market slot lock");
        market.symbol = Some(symbol.to_string());
    }

    #[test]
    fn parse_accepts_a_32_character_hex_id() {
        let id = ChartId::parse(HEX_ID).expect("hex id should be accepted");

        assert_eq!(id.as_str(), HEX_ID);
    }

    #[test]
    fn parse_refuses_an_empty_text() {
        assert_eq!(ChartId::parse(""), Err("invalid chart id".to_string()));
    }

    #[test]
    fn parse_refuses_65_characters() {
        let too_long = "a".repeat(65);

        assert_eq!(
            ChartId::parse(&too_long),
            Err("invalid chart id".to_string())
        );
    }

    #[test]
    fn parse_refuses_a_space() {
        assert_eq!(
            ChartId::parse("main chart"),
            Err("invalid chart id".to_string())
        );
    }

    #[test]
    fn default_registry_has_one_active_chart() {
        let registry = ChartRegistry::default();

        assert_eq!(open_ids(&registry), vec!["main".to_string()]);
        assert_eq!(registry.active(), &ChartId::default());
    }

    #[test]
    fn a_registry_built_for_a_saved_chart_opens_that_chart_alone() {
        let saved = chart_id(HEX_ID);

        let registry = ChartRegistry::with_first_chart(saved.clone());

        assert_eq!(open_ids(&registry), vec![HEX_ID.to_string()]);
        assert_eq!(registry.active(), &saved);
        assert!(registry.slots_of(&ChartId::default()).is_none());
    }

    #[test]
    fn show_keeps_the_slots_of_a_chart_that_stays() {
        let mut registry = ChartRegistry::default();
        let stays = ChartId::default();
        let before = open_slots(&registry, &stays);
        write_symbol(&before, "BTCUSDT");

        let added = chart_id("second");
        registry
            .show(vec![stays.clone(), added], stays.clone())
            .expect("showing two charts should succeed");

        let after = open_slots(&registry, &stays);
        assert_eq!(symbol_of(&after), Some("BTCUSDT".to_string()));
    }

    #[test]
    fn show_starts_a_new_chart_empty() {
        let mut registry = ChartRegistry::default();
        let added = chart_id("second");

        registry
            .show(vec![ChartId::default(), added.clone()], ChartId::default())
            .expect("showing two charts should succeed");

        let slots = open_slots(&registry, &added);
        assert_eq!(symbol_of(&slots), None);
    }

    #[test]
    fn show_drops_a_chart_no_longer_named() {
        let mut registry = ChartRegistry::default();
        let dropped = chart_id("dropped");
        registry
            .show(vec![ChartId::default(), dropped.clone()], dropped.clone())
            .expect("showing two charts should succeed");

        registry
            .show(vec![ChartId::default()], ChartId::default())
            .expect("showing one chart should succeed");

        assert!(registry.slots_of(&dropped).is_none());
        assert_eq!(open_ids(&registry), vec!["main".to_string()]);
    }

    #[test]
    fn two_charts_do_not_share_slots() {
        let mut registry = ChartRegistry::default();
        let first = ChartId::default();
        let second = chart_id("second");
        registry
            .show(vec![first.clone(), second.clone()], first.clone())
            .expect("showing two charts should succeed");

        write_symbol(&open_slots(&registry, &first), "BTCUSDT");

        let second_slots = open_slots(&registry, &second);
        assert_eq!(symbol_of(&second_slots), None);
    }

    #[test]
    fn show_refuses_an_empty_list_and_leaves_the_registry_unchanged() {
        let mut registry = ChartRegistry::default();
        let first = ChartId::default();
        write_symbol(&open_slots(&registry, &first), "BTCUSDT");

        let result = registry.show(Vec::new(), first.clone());

        assert_eq!(
            result,
            Err("between 1 and 8 charts can be open".to_string())
        );
        assert_eq!(open_ids(&registry), vec!["main".to_string()]);
        assert_eq!(registry.active(), &first);
        let after = open_slots(&registry, &first);
        assert_eq!(symbol_of(&after), Some("BTCUSDT".to_string()));
    }

    #[test]
    fn show_refuses_a_duplicate_and_leaves_the_registry_unchanged() {
        let mut registry = ChartRegistry::default();
        let first = ChartId::default();
        write_symbol(&open_slots(&registry, &first), "BTCUSDT");

        let repeated = vec![first.clone(), first.clone()];

        let result = registry.show(repeated, first.clone());

        assert_eq!(result, Err("a chart is listed twice".to_string()));
        assert_eq!(open_ids(&registry), vec!["main".to_string()]);
        assert_eq!(registry.active(), &first);
        let after = open_slots(&registry, &first);
        assert_eq!(symbol_of(&after), Some("BTCUSDT".to_string()));
    }

    #[test]
    fn show_refuses_an_active_chart_that_is_not_open_and_leaves_the_registry_unchanged() {
        let mut registry = ChartRegistry::default();
        let first = ChartId::default();
        write_symbol(&open_slots(&registry, &first), "BTCUSDT");

        let result = registry.show(vec![first.clone()], chart_id("closed"));

        assert_eq!(result, Err("the active chart is not open".to_string()));
        assert_eq!(open_ids(&registry), vec!["main".to_string()]);
        assert_eq!(registry.active(), &first);
        let after = open_slots(&registry, &first);
        assert_eq!(symbol_of(&after), Some("BTCUSDT".to_string()));
    }

    #[test]
    fn show_accepts_exactly_eight_charts() {
        let ids: Vec<ChartId> = (0..MAX_OPEN_CHARTS)
            .map(|index| chart_id(&format!("chart-{index}")))
            .collect();
        let mut registry = ChartRegistry::default();

        registry
            .show(ids.clone(), ids[0].clone())
            .expect("eight charts should be accepted");

        assert_eq!(registry.charts().len(), MAX_OPEN_CHARTS);
        assert_eq!(registry.active(), &ids[0]);
    }

    #[test]
    fn show_refuses_nine_charts() {
        let ids: Vec<ChartId> = (0..=MAX_OPEN_CHARTS)
            .map(|index| chart_id(&format!("chart-{index}")))
            .collect();
        let mut registry = ChartRegistry::default();

        let result = registry.show(ids, ChartId::default());

        assert_eq!(
            result,
            Err("between 1 and 8 charts can be open".to_string())
        );
    }
}
