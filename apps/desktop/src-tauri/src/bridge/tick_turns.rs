//! The turn order of the tick reads: which open chart puts its read on the wire
//! next. MT5 serves one tick history request at a time and silently cancels the
//! one it was serving, so every open chart's reads queue behind that one slot.
//! The active chart takes every second turn while another chart waits, and the
//! background charts follow the one served last, in rotation, so no chart
//! starves.

use super::{chart_registry::ChartId, BridgeState};

/// Whether the last claim was the active chart's, and which background chart
/// was served last: together they fix the order of the next claim.
#[derive(Default)]
pub(crate) struct TickTurns {
    active_served: bool,
    last_background: Option<ChartId>,
}

impl TickTurns {
    /// The open charts in the order they may be served: the active chart first
    /// unless it took the last turn, and the background charts after the one
    /// served last, in rotation.
    pub(crate) fn order(&self, charts: Vec<BridgeState>) -> Vec<BridgeState> {
        let (active, background) = split_active(charts);
        let background = self.rotated(background);
        if self.active_served {
            background.into_iter().chain(active).collect()
        } else {
            active.into_iter().chain(background).collect()
        }
    }

    /// Records that `chart` took the wire's one tick request.
    pub(crate) fn served(&mut self, chart: &BridgeState) {
        self.active_served = chart.is_active_chart();
        if !self.active_served {
            self.last_background = Some(chart.chart_id.clone());
        }
    }

    /// The background charts in rotation, starting after the chart served last.
    fn rotated(&self, mut background: Vec<BridgeState>) -> Vec<BridgeState> {
        let Some(position) = self.last_background_position(&background) else {
            return background;
        };
        background.rotate_left(position + 1);
        background
    }

    /// Where the chart served last still sits among `background`, while it is
    /// open.
    fn last_background_position(&self, background: &[BridgeState]) -> Option<usize> {
        let last = self.last_background.as_ref()?;
        background.iter().position(|chart| &chart.chart_id == last)
    }
}

/// The active chart, and the other open charts in the order they are shown.
fn split_active(charts: Vec<BridgeState>) -> (Vec<BridgeState>, Vec<BridgeState>) {
    charts
        .into_iter()
        .partition(|chart| chart.is_active_chart())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECOND_CHART_ID: &str = "second-chart";
    const THIRD_CHART_ID: &str = "third-chart";

    fn chart_id(text: &str) -> ChartId {
        ChartId::parse(text).expect("chart id should be valid")
    }

    /// The id the registry gives the chart it starts with.
    fn main_id() -> String {
        ChartId::default().as_str().to_owned()
    }

    /// The state with the default chart and one background chart open.
    fn state_with_two_charts() -> BridgeState {
        let state = BridgeState::default();
        state
            .charts
            .lock()
            .expect("chart registry mutex poisoned")
            .show(
                vec![ChartId::default(), chart_id(SECOND_CHART_ID)],
                ChartId::default(),
            )
            .expect("showing two charts should succeed");
        state
    }

    /// The state with three open charts in the order they are shown and the
    /// first one active.
    fn state_with_three_charts() -> BridgeState {
        let state = BridgeState::default();
        state
            .charts
            .lock()
            .expect("chart registry mutex poisoned")
            .show(
                vec![
                    ChartId::default(),
                    chart_id(SECOND_CHART_ID),
                    chart_id(THIRD_CHART_ID),
                ],
                ChartId::default(),
            )
            .expect("showing three charts should succeed");
        state
    }

    /// The handle on the open chart `chart_id` names.
    fn chart_of(state: &BridgeState, chart_id: &str) -> BridgeState {
        state
            .for_chart(Some(chart_id))
            .expect("the chart should be open")
    }

    /// The ids of `charts`, in order.
    fn ids_of(charts: &[BridgeState]) -> Vec<String> {
        charts
            .iter()
            .map(|chart| chart.chart_id.as_str().to_owned())
            .collect()
    }

    #[test]
    fn the_active_chart_goes_first_until_it_took_the_last_turn() {
        let state = state_with_three_charts();
        let mut turns = TickTurns::default();

        assert_eq!(
            ids_of(&turns.order(state.open_charts())),
            vec![
                main_id(),
                SECOND_CHART_ID.to_owned(),
                THIRD_CHART_ID.to_owned(),
            ]
        );

        turns.served(&state.active_chart());

        assert_eq!(
            ids_of(&turns.order(state.open_charts())),
            vec![
                SECOND_CHART_ID.to_owned(),
                THIRD_CHART_ID.to_owned(),
                main_id(),
            ]
        );
    }

    #[test]
    fn the_active_chart_gets_every_second_turn_while_another_waits() {
        let state = state_with_two_charts();
        let mut turns = TickTurns::default();
        let mut served = Vec::new();
        for _ in 0..5 {
            let chart = turns
                .order(state.open_charts())
                .into_iter()
                .next()
                .expect("a state holds at least one chart");
            served.push(chart.chart_id.as_str().to_owned());
            turns.served(&chart);
        }

        assert_eq!(
            served,
            vec![
                main_id(),
                SECOND_CHART_ID.to_owned(),
                main_id(),
                SECOND_CHART_ID.to_owned(),
                main_id(),
            ]
        );
    }

    #[test]
    fn the_background_charts_rotate_after_the_one_served_last() {
        let state = state_with_three_charts();
        let mut turns = TickTurns::default();

        turns.served(&state.active_chart());
        turns.served(&chart_of(&state, SECOND_CHART_ID));

        assert_eq!(
            ids_of(&turns.order(state.open_charts())),
            vec![
                main_id(),
                THIRD_CHART_ID.to_owned(),
                SECOND_CHART_ID.to_owned(),
            ]
        );

        turns.served(&state.active_chart());
        turns.served(&chart_of(&state, THIRD_CHART_ID));

        assert_eq!(
            ids_of(&turns.order(state.open_charts())),
            vec![
                main_id(),
                SECOND_CHART_ID.to_owned(),
                THIRD_CHART_ID.to_owned(),
            ]
        );
    }

    #[test]
    fn one_chart_alone_always_goes() {
        let state = BridgeState::default();
        let mut turns = TickTurns::default();

        for _ in 0..3 {
            assert_eq!(ids_of(&turns.order(state.open_charts())), vec![main_id()]);
            turns.served(&state.active_chart());
        }
    }
}
